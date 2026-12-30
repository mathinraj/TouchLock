/* ───────────────────────────────────────────────
   TouchLock – First-run setup: choose what to lock,
   then PIN → biometrics → security questions
   (→ lock options for the whole browser).
   ─────────────────────────────────────────────── */

(async function () {
  if (await redirectIfLocked()) return;
  // First run only: replacing an existing PIN goes through Settings, which asks for it first.
  const { pinHash } = await chrome.storage.local.get('pinHash');
  if (pinHash) {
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

  document.querySelectorAll('.mode-choice').forEach((btn) => {
    btn.addEventListener('click', async () => {
      mode = btn.dataset.mode;
      steps = mode === 'sites' ? ['pin', 'bio', 'sq'] : ['pin', 'bio', 'sq', 'lock'];
      // Applied now, so quitting halfway never leaves a "sites only" user with a startup lock.
      await chrome.storage.local.set(mode === 'sites'
        ? { lockOnStartup: false, idleLockEnabled: false }
        : { lockOnStartup: true });
      telemetryTrack('setup_mode', { mode });
      wizard.classList.remove('hidden');
      show('pin');
    });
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
    await storePin(p1);
    $('pin1').value = $('pin2').value = '';
    next();
  });

  // ── Biometrics (optional) ──────────────────

  $('bio-name').textContent = platformAuthName();

  async function prepareBiometrics() {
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
    showMsg($('bio-msg'), 'Waiting for biometric verification…' + WEBAUTHN_PROMPT_HINT, 'info');
    try {
      await registerBiometric();
      next();
    } catch (err) {
      showMsg($('bio-msg'), registrationErrorMessage(err), 'error');
    } finally {
      btn.disabled = false;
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
    await chrome.storage.local.set({
      lockOnStartup: $('toggle-startup').checked,
      idleLockEnabled: $('toggle-idle').checked,
      idleLockTimeout: parseInt($('idle-timeout').value, 10)
    });
    finish();
  });

  const shortcutKey = $('shortcut-key');
  if (/Mac/i.test(navigator.platform)) shortcutKey.textContent = 'Control + L';
  if (chrome.commands) chrome.commands.getAll((cmds) => {
    if (chrome.runtime.lastError) return;
    const lockCmd = cmds.find(c => c.name === 'lock-browser');
    if (lockCmd && lockCmd.shortcut) shortcutKey.textContent = lockCmd.shortcut.replace('MacCtrl', 'Control').split('+').join(' + ');
  });

  // ── Done ───────────────────────────────────

  async function finish() {
    chrome.runtime.sendMessage({ action: 'updateIdleSettings' }).catch(() => {});
    telemetryTrack('setup_finished', { mode });
    location.replace(chrome.runtime.getURL(mode === 'sites'
      ? `src/pages/sites.html#find=${encodeURIComponent('#site-input')}`
      : 'src/pages/options.html'));
  }
})();
