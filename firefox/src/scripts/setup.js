/* ───────────────────────────────────────────────
   TouchLock – First-run setup: choose what to lock,
   then PIN → biometrics → security questions
   (→ lock options for the whole browser).
   ─────────────────────────────────────────────── */

(async function () {
  if (await redirectIfLocked()) return;
  // First run only: replacing an existing PIN goes through Settings, which asks for it first.
  const saved = await chrome.storage.local.get([
    'pinHash', 'setupComplete', 'setupMode', 'webauthnRegistered', 'securityQuestionsConfigured', 'pinRequiredEvery'
  ]);
  if (saved.setupComplete) {
    location.replace(chrome.runtime.getURL('src/pages/options.html'));
    return;
  }

  const $ = (id) => document.getElementById(id);
  const wizard = $('wizard');
  const panels = [...document.querySelectorAll('.setup-step')];
  let mode = null;
  let steps = [];
  let current = null;

  function show(step) {
    current = step;
    panels.forEach(p => p.classList.toggle('hidden', p.dataset.step !== step));
    $('wizard-progress').textContent = `Step ${steps.indexOf(step) + 1} of ${steps.length}`;
    const first = wizard.querySelector(`[data-step="${step}"] input, [data-step="${step}"] select`);
    if (first) setTimeout(() => first.focus(), 50);
    if (step === 'bio') prepareBiometrics();
  }

  function next() {
    const i = steps.indexOf(current) + 1;
    if (i < steps.length) show(steps[i]);
    else finish();
  }

  // ── Step 0: what to lock ───────────────────

  async function start(choice) {
    if (saved.pinHash && !(await requireAuth('Resume TouchLock setup', { critical: true }))) return;
    mode = choice;
    steps = mode === 'sites' ? ['pin', 'bio', 'sq'] : ['pin', 'bio', 'sq', 'lock'];
    telemetryTrack('setup_mode', { mode });
    wizard.classList.remove('hidden');
    if (!saved.pinHash) show('pin');
    else if (saved.securityQuestionsConfigured) {
      if (mode === 'sites') await finish();
      else show('lock');
    } else show('bio');
  }

  document.querySelectorAll('.mode-choice').forEach((btn) => {
    btn.addEventListener('click', () => start(btn.dataset.mode));
  });

  // ── PIN ────────────────────────────────────

  $('pin-back').addEventListener('click', () => wizard.classList.add('hidden'));
  $('pin2').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('pin-save').click(); });

  $('pin-save').addEventListener('click', async () => {
    const p1 = $('pin1').value.trim();
    const p2 = $('pin2').value.trim();
    const invalid = pinError(p1, p2);
    if (invalid) return showMsg($('pin-msg'), invalid, 'error');
    $('pin-save').disabled = true;
    if ((await chrome.storage.local.get('pinHash')).pinHash) return location.reload();
    await storePin(p1, mode);
    $('pin1').value = $('pin2').value = '';
    next();
  });

  // ── Biometrics (optional) ──────────────────

  $('bio-name').textContent = platformAuthName();
  const interval = $('pin-interval');
  fillPinIntervals(interval, saved.pinRequiredEvery);

  function showPinInterval() {
    showMsg($('bio-msg'), 'Biometrics registered.', 'success');
    $('bio-register').classList.add('hidden');
    $('bio-skip').classList.add('hidden');
    $('interval-field').classList.remove('hidden');
    interval.focus();
  }

  $('bio-continue').addEventListener('click', async () => {
    const button = $('bio-continue');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await chrome.storage.local.set({ pinRequiredEvery: getPinInterval(interval.value) });
      next();
    } catch (_) {
      showMsg($('bio-msg'), 'Could not save your PIN preference. Try again.', 'error');
      button.disabled = false;
    }
  });

  async function prepareBiometrics() {
    if (saved.webauthnRegistered) return showPinInterval();
    const blocker = await biometricBlocker();
    if (!blocker) return;
    showMsg($('bio-msg'), blocker, 'info');
    $('bio-register').classList.add('hidden');
    $('bio-skip').textContent = 'Continue';
  }

  $('bio-skip').addEventListener('click', next);

  $('bio-register').addEventListener('click', async () => {
    const btn = $('bio-register');
    // A second click while the prompt is open would fail with "A request is already pending."
    if (btn.disabled) return;
    btn.disabled = true;
    $('bio-skip').disabled = true;
    showMsg($('bio-msg'), 'Waiting for biometric verification…' + WEBAUTHN_PROMPT_HINT, 'info');
    try {
      await registerBiometric();
      showPinInterval();
    } catch (err) {
      showMsg($('bio-msg'), registrationErrorMessage(err), 'error');
    } finally {
      btn.disabled = false;
      $('bio-skip').disabled = false;
    }
  });

  // ── Security questions (required) ──────────

  const sqSelects = [1, 2, 3].map(i => $(`sq-select-${i}`));
  const sqAnswers = [1, 2, 3].map(i => $(`sq-answer-${i}`));
  fillQuestionSelects(sqSelects);

  $('sq-save').addEventListener('click', async () => {
    const ids = sqSelects.map(s => s.value);
    const answers = sqAnswers.map(a => a.value.trim());
    const invalid = securityQuestionsError(ids, answers);
    if (invalid) return showMsg($('sq-msg'), invalid, 'error');
    $('sq-save').disabled = true;
    await storeSecurityQuestions(ids, answers);
    next();
  });

  // ── Lock options (whole browser only) ──────

  $('toggle-idle').addEventListener('change', () => {
    $('idle-field').classList.toggle('hidden', !$('toggle-idle').checked);
  });

  $('lock-finish').addEventListener('click', async () => {
    await finish({
      lockOnStartup: $('toggle-startup').checked,
      idleLockEnabled: $('toggle-idle').checked,
      idleLockTimeout: parseInt($('idle-timeout').value, 10)
    });
  });

  const shortcutKey = $('shortcut-key');
  if (/Mac/i.test(navigator.platform)) shortcutKey.textContent = 'Control + L';
  if (chrome.commands) chrome.commands.getAll((cmds) => {
    if (chrome.runtime.lastError) return;
    const lockCmd = cmds.find(c => c.name === 'lock-browser');
    if (lockCmd && lockCmd.shortcut) shortcutKey.textContent = lockCmd.shortcut.replace('MacCtrl', 'Control').split('+').join(' + ');
  });

  // ── Done ───────────────────────────────────

  async function finish(settings = { lockOnStartup: false, idleLockEnabled: false }) {
    await chrome.storage.local.set({ ...settings, setupComplete: true, setupMode: null });
    chrome.runtime.sendMessage({ action: 'updateIdleSettings' }).catch(() => {});
    telemetryTrack('setup_finished', { mode });
    location.replace(chrome.runtime.getURL(mode === 'sites'
      ? `src/pages/sites.html#find=${encodeURIComponent('#site-input')}`
      : 'src/pages/options.html'));
  }

  if (saved.pinHash) await start(saved.setupMode === 'sites' ? 'sites' : 'browser');
})();
