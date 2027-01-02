/* ───────────────────────────────────────────────
   TouchLock – Options Page Script
   (PIN setup + WebAuthn + Security Questions)
   ─────────────────────────────────────────────── */

// ── EmailJS Configuration ────────────────────
// Sign up at https://www.emailjs.com (free tier: 200 emails/month)
// 1. Create a service (e.g., Gmail) → copy Service ID
// 2. Create a template with variables: {{from_email}}, {{category}}, {{message}}, {{timestamp}}, {{version}}
// 3. Copy your Public Key from Account > API Keys
const EMAILJS_SERVICE_ID  = 'service_em2o2a6';   // ← Replace with your EmailJS service ID
const EMAILJS_TEMPLATE_ID = 'template_6595ut4';  // ← Replace with your EmailJS template ID
const EMAILJS_PUBLIC_KEY  = 'R2Yro3gG1FbXS9fJm';   // ← Replace with your EmailJS public key
const FEEDBACK_URL = 'https://mailrio.vercel.app/api/feedback';

document.addEventListener('DOMContentLoaded', init);

async function init() {
  const { isLocked, setupComplete } = await chrome.storage.local.get(['isLocked', 'setupComplete']);
  if (isLocked === true) {
    window.location.replace(chrome.runtime.getURL('src/pages/lock.html'));
    return;
  }
  if (!setupComplete) {
    window.location.replace(chrome.runtime.getURL('src/pages/setup.html'));
    return;
  }

  const pin1          = document.getElementById('pin1');
  const pin2          = document.getElementById('pin2');
  const btnSavePin    = document.getElementById('btn-save-pin');
  const pinMsg        = document.getElementById('pin-msg');
  const pinStatus     = document.getElementById('pin-status');
  const pinStrFill    = document.getElementById('pin-strength-fill');
  const pinStrLabel   = document.getElementById('pin-strength-label');

  const btnRegBio     = document.getElementById('btn-register-bio');
  const btnRemoveBio  = document.getElementById('btn-remove-bio');
  const bioMsg        = document.getElementById('bio-msg');
  const bioStatus     = document.getElementById('bio-status');
  const pinIntervalField  = document.getElementById('pin-interval-field');
  const pinIntervalSelect = document.getElementById('pin-interval');
  const pinIntervalHint   = document.getElementById('pin-interval-hint');
  const authGraceField    = document.getElementById('auth-grace-field');
  const autoUnlockField   = document.getElementById('auto-unlock-field');
  const toggleAutoUnlock  = document.getElementById('toggle-auto-unlock');
  const authGraceSelect   = document.getElementById('auth-grace');

  const sqSelects     = [1, 2, 3].map(i => document.getElementById(`sq-select-${i}`));
  const sqAnswers     = [1, 2, 3].map(i => document.getElementById(`sq-answer-${i}`));
  const btnSaveSQ     = document.getElementById('btn-save-sq');
  const sqMsg         = document.getElementById('sq-msg');
  const sqStatus      = document.getElementById('sq-status');

  const toggleStartup    = document.getElementById('toggle-startup');
  const toggleIdle       = document.getElementById('toggle-idle');
  const idleField        = document.getElementById('idle-timeout-field');
  const idleTimeout      = document.getElementById('idle-timeout');
  const idleTimeoutCustom = document.getElementById('idle-timeout-custom');
  const idlePicker = initIdleTimeoutPicker(idleTimeout, idleTimeoutCustom, saveLockSettings);
  const lockSummary      = document.getElementById('lock-summary');
  const lockMsg          = document.getElementById('lock-msg');
  const lockStatus       = document.getElementById('lock-status');

  const frEmail       = document.getElementById('fr-email');
  const frCategory    = document.getElementById('fr-category');
  const frMessage     = document.getElementById('fr-message');
  const btnSendFR     = document.getElementById('btn-send-fr');
  const frMsg         = document.getElementById('fr-msg');

  const btnReset      = document.getElementById('btn-reset');

  const btnWhatsNew   = document.getElementById('btn-whats-new');
  const whatsNewDot   = document.getElementById('whats-new-dot');

  fillQuestionSelects(sqSelects);
  await loadLockSettings();
  await loadSitesSummary();
  await loadWhatsNew();
  const hasUpdate = await loadUpdateBanner();
  if (!hasUpdate) await loadRateBanner();
  await refreshStatus();
  await initTelemetrySettings();
  await promptSecurityQuestions(false);

  // ── Privacy link (the switch lives on privacy.html) ─

  async function initTelemetrySettings() {
    // Nothing to manage until a Sentry DSN or PostHog key is configured.
    if (!telemetryAvailable()) document.getElementById('nav-privacy').classList.add('hidden');
  }

  // ── PIN strength indicator ──────────────────

  pin1.addEventListener('input', () => {
    const len = pin1.value.replace(/\D/g, '').length;
    const { level, label } = getPinStrength(len);
    if (len === 0) {
      pinStrFill.style.width = '0';
      pinStrFill.removeAttribute('data-level');
      pinStrLabel.textContent = '';
      pinStrLabel.removeAttribute('data-level');
    } else {
      pinStrFill.setAttribute('data-level', level);
      pinStrLabel.setAttribute('data-level', level);
      pinStrLabel.textContent = label;
    }
  });

  // ── Save PIN ─────────────────────────────────

  btnSavePin.addEventListener('click', async () => {
    const p1 = pin1.value.trim();
    const p2 = pin2.value.trim();

    const invalid = pinError(p1, p2);
    if (invalid) {
      showMsg(pinMsg, invalid, 'error');
      return;
    }

    if (!(await requireAuth('Changing your PIN', { critical: true }))) return;

    const { duressConfig } = await chrome.storage.local.get('duressConfig');
    const duress = getDuressConfig(duressConfig);
    if (duress.enabled && (await hashValue(p1, duress.pinSalt)) === duress.pinHash) {
      showMsg(pinMsg, 'That PIN is your duress PIN. Choose a different one.', 'error');
      return;
    }
    // Both PINs must stay the same length, or the lock screen would give the duress PIN away.
    const turnOffDuress = duress.enabled && duress.pinLength !== p1.length;

    await storePin(p1);
    if (turnOffDuress) {
      await chrome.storage.local.set({ duressConfig: { enabled: false, mode: duress.mode, sites: duress.sites } });
      chrome.permissions.remove({ permissions: DURESS_ALL_PERMISSIONS }, () => void chrome.runtime.lastError);
    }

    pin1.value = '';
    pin2.value = '';
    pinStrFill.style.width = '0';
    pinStrFill.removeAttribute('data-level');
    pinStrLabel.textContent = '';
    pinStrLabel.removeAttribute('data-level');
    showMsg(pinMsg, turnOffDuress
      ? 'PIN saved. Your duress PIN was turned off because it no longer has the same number of digits. Set it up again in Duress PIN.'
      : 'PIN saved successfully.', 'success');
    await refreshStatus();
    await promptSecurityQuestions(true);
  });

  // Without recovery questions a forgotten PIN can only be fixed by removing TouchLock.
  async function promptSecurityQuestions(scroll) {
    const { pinHash, webauthnRegistered, securityQuestionsConfigured } =
      await chrome.storage.local.get(['pinHash', 'webauthnRegistered', 'securityQuestionsConfigured']);
    if (!(pinHash || webauthnRegistered) || securityQuestionsConfigured) return;
    const section = document.getElementById('section-sq');
    section.querySelector('.collapsible-body').classList.add('expanded');
    section.querySelector('.collapsible-header .chevron').classList.add('open');
    showMsg(sqMsg, 'Next: set up your security questions. If you forget your PIN, they are the only way to unlock TouchLock without removing it.', 'info');
    if (scroll) {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      flashSetting(section);
    }
  }

  // ── Save Security Questions ────────────────

  btnSaveSQ.addEventListener('click', async () => {
    const selectedIds = sqSelects.map(s => s.value);
    const answers     = sqAnswers.map(a => a.value.trim());

    const invalid = securityQuestionsError(selectedIds, answers);
    if (invalid) {
      showMsg(sqMsg, invalid, 'error');
      return;
    }

    if (!(await requireAuth('Changing your security questions', { critical: true }))) return;

    await storeSecurityQuestions(selectedIds, answers);

    sqAnswers.forEach(a => a.value = '');
    showMsg(sqMsg, 'Security questions saved successfully.', 'success');
    await refreshStatus();
  });

  // ── Register Biometrics ──────────────────────

  const bioUnavailable = webauthnUnavailableReason();
  if (bioUnavailable) {
    btnRegBio.disabled = true;
    showMsg(bioMsg, bioUnavailable, 'error');
  } else {
    showNoBiometricsHelp();
  }

  // Devices without a fingerprint reader or Windows Hello learn up front that the PIN is enough.
  async function showNoBiometricsHelp() {
    const { webauthnRegistered } = await chrome.storage.local.get('webauthnRegistered');
    if (webauthnRegistered) return;
    const available = window.PublicKeyCredential &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
    if (!available) showMsg(bioMsg, noBiometricsHelp(), 'info');
  }

  btnRegBio.addEventListener('click', async () => {
    const blocker = await biometricBlocker();
    if (blocker) {
      showMsg(bioMsg, blocker, 'error');
      return;
    }

    if (!(await requireAuth('Registering a biometric credential', { critical: true }))) return;
    // A second click while the prompt is open would fail with "A request is already pending."
    if (btnRegBio.disabled) return;
    btnRegBio.disabled = true;

    try {
      showMsg(bioMsg, 'Waiting for biometric verification…' + WEBAUTHN_PROMPT_HINT, 'success');
      await registerBiometric();
      showMsg(bioMsg, 'Biometric credential registered successfully!', 'success');
      await refreshStatus();
      await promptSecurityQuestions(true);
    } catch (err) {
      showMsg(bioMsg, registrationErrorMessage(err), 'error');
    } finally {
      btnRegBio.disabled = false;
    }
  });

  // ── Remove Biometric ─────────────────────────

  btnRemoveBio.addEventListener('click', async () => {
    if (!(await requireAuth('Removing your biometric credential', { critical: true }))) return;
    await chrome.storage.local.remove(['webauthnCredentialId', 'webauthnRegistered']);
    showMsg(bioMsg, 'Biometric credential removed.', 'success');
    await refreshStatus();
  });

  // ── Unlock as soon as the PIN is complete ────

  toggleAutoUnlock.addEventListener('change', async () => {
    await chrome.storage.local.set({ autoSubmitPin: toggleAutoUnlock.checked });
    showMsg(pinMsg, toggleAutoUnlock.checked
      ? 'TouchLock unlocks as soon as you finish typing your PIN.'
      : 'Press Enter or click Unlock after typing your PIN.', 'success');
    telemetryTrack('auto_unlock_changed', { on: toggleAutoUnlock.checked });
  });

  // ── Don't ask again for… ─────────────────────

  authGraceSelect.addEventListener('change', async () => {
    const seconds = getAuthGrace(authGraceSelect.value);
    if (!(await requireAuth('Changing when TouchLock asks for your PIN', { critical: true }))) {
      await refreshStatus();
      return;
    }
    await chrome.storage.local.set({ authGraceSeconds: seconds });
    showMsg(pinMsg, seconds
      ? `Everyday changes won't ask again for ${seconds < 60 ? `${seconds} seconds` : seconds === 60 ? '1 minute' : `${seconds / 60} minutes`} after you enter your PIN.`
      : 'TouchLock will ask for your PIN every time.', 'success');
    telemetryTrack('auth_grace_changed', { seconds: String(seconds) });
    await refreshStatus();
  });

  // ── Require PIN every… ───────────────────────

  pinIntervalSelect.addEventListener('change', async () => {
    const hours = getPinInterval(pinIntervalSelect.value);
    if (!(await requireAuth('Changing when your PIN is required', { critical: true }))) {
      await refreshStatus();
      return;
    }
    const { pinRequiredEvery } = await chrome.storage.local.get('pinRequiredEvery');
    const update = { pinRequiredEvery: hours };
    if (hours && !getPinInterval(pinRequiredEvery)) update.lastPinUnlockAt = Date.now();
    await chrome.storage.local.set(update);
    showMsg(bioMsg, hours
      ? `Your PIN will be required every ${formatPinInterval(hours)}.`
      : 'Your fingerprint now works without a periodic PIN.', 'success');
    await refreshStatus();
  });

  function describePinWindow(data) {
    const hours = getPinInterval(data.pinRequiredEvery);
    if (!hours) return 'After the chosen time, your fingerprint stops working until you unlock once with your PIN. Entering it regularly also helps you remember your PIN.';
    const until = biometricsAllowedUntil(data);
    if (!until) return `Your PIN is required at the next unlock. After that, your fingerprint works for another ${formatPinInterval(hours)}.`;
    const when = new Date(until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return `Fingerprint works until ${when}. After that, unlock once with your PIN.`;
  }

  // ── Lock Behavior (basics; the rest is on lock-behavior.html) ──

  async function saveLockSettings() {
    await chrome.storage.local.set({
      lockOnStartup: toggleStartup.checked,
      idleLockEnabled: toggleIdle.checked,
      idleLockTimeout: idlePicker.get()
    });
    chrome.runtime.sendMessage({ action: 'updateIdleSettings' }).catch(() => {});
    showMsg(lockMsg, 'Lock settings saved.', 'success');
    await loadLockSummary();
    await refreshStatus();
  }

  toggleStartup.addEventListener('change', saveLockSettings);
  toggleIdle.addEventListener('change', () => {
    idleField.style.display = toggleIdle.checked ? 'block' : 'none';
    saveLockSettings();
  });

  async function loadLockSettings() {
    const data = await chrome.storage.local.get(['lockOnStartup', 'idleLockEnabled', 'idleLockTimeout']);
    toggleStartup.checked = data.lockOnStartup !== false;
    toggleIdle.checked = data.idleLockEnabled === true;
    idleField.style.display = toggleIdle.checked ? 'block' : 'none';
    idlePicker.set(data.idleLockTimeout);
    await loadLockSummary();
  }

  async function loadLockSummary() {
    const data = await chrome.storage.local.get(['idleLockEnabled', 'idleMediaSettings', 'fullscreenLock', 'lockShortcut']);
    const parts = [`Shortcut ${formatShortcut(data.lockShortcut || DEFAULT_SHORTCUT)}`];
    parts.push(data.fullscreenLock === true ? 'Fullscreen on' : 'Fullscreen off');
    if (data.idleLockEnabled && getIdleMediaSettings(data.idleMediaSettings).enabled) parts.push('Waits for videos');
    lockSummary.textContent = parts.join(' · ');
  }

  // ── Lock Specific Sites (summary; managed on sites.html) ──

  async function loadSitesSummary() {
    const { lockedSites, setupComplete } = await chrome.storage.local.get(['lockedSites', 'setupComplete']);
    const sites = Array.isArray(lockedSites) ? lockedSites : [];
    const statusEl = document.getElementById('sites-status');
    const chips = document.getElementById('sites-chips');

    if (!sites.length) setStatus(statusEl, 'No sites', 'gray');
    else if (setupComplete !== true) setStatus(statusEl, 'Paused until setup', 'gray');
    else setStatus(statusEl, `${sites.length} site${sites.length === 1 ? '' : 's'} locked`, 'green');

    chips.textContent = '';
    for (const site of sites.slice(0, 4)) {
      const chip = document.createElement('span');
      chip.className = 'site-chip';
      chip.textContent = site.host;
      chips.appendChild(chip);
    }
    if (sites.length > 4) {
      const more = document.createElement('span');
      more.className = 'site-chip site-chip--more';
      more.textContent = `+${sites.length - 4} more`;
      chips.appendChild(more);
    }
    document.getElementById('sites-empty-hint').classList.toggle('hidden', sites.length > 0);
    document.getElementById('sites-btn-label').textContent = sites.length ? 'Manage locked sites' : 'Lock a site';
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.lockedSites || changes.setupComplete) loadSitesSummary();
    if (changes.lockShortcut || changes.fullscreenLock || changes.idleMediaSettings) loadLockSummary();
  });

  // ── What's New ─────────────────────────────────

  async function loadWhatsNew() {
    const { showWhatsNew } = await chrome.storage.local.get('showWhatsNew');
    if (showWhatsNew) {
      whatsNewDot.classList.remove('hidden');
    }
  }

  btnWhatsNew.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/whats-new.html') }).catch(() => {});
    whatsNewDot.classList.add('hidden');
    chrome.storage.local.set({ showWhatsNew: false });
  });

  // ── Update Banner ──────────────────────────────

  async function loadUpdateBanner() {
    const { updateAvailable, latestVersion, latestNote } =
      await chrome.storage.local.get(['updateAvailable', 'latestVersion', 'latestNote']);
    if (!updateAvailable || !latestVersion) return false;

    const banner = document.getElementById('update-banner');
    const btnUpdate = document.getElementById('opt-update-btn');

    document.getElementById('update-version').textContent = latestVersion;
    if (latestNote) {
      const noteEl = document.getElementById('update-note');
      noteEl.textContent = latestNote;
      noteEl.classList.remove('hidden');
    }
    btnUpdate.href = getStoreUrl();
    banner.classList.remove('hidden');
    return true;
  }

  // ── Rate Banner + Rate Button ──────────────────

  async function loadRateBanner() {
    const data = await chrome.storage.local.get(['rated', 'remindRateAfter', 'unlockCount']);
    const reviewUrl = getReviewUrl();

    const rateBtn = document.getElementById('btn-rate-ext');
    const rateStrip = document.getElementById('btn-rate-strip');
    if (data.rated) {
      rateBtn.classList.add('hidden');
      if (rateStrip) rateStrip.classList.add('hidden');
    } else {
      rateBtn.href = reviewUrl;
      if (rateStrip) rateStrip.href = reviewUrl;
      rateBtn.addEventListener('click', async () => {
        await chrome.storage.local.set({ rated: true });
      });
      if (rateStrip) {
        rateStrip.addEventListener('click', async () => {
          await chrome.storage.local.set({ rated: true });
        });
      }
    }

    if (data.rated) return;

    const count = data.unlockCount || 0;
    if (count < 20) return;

    if (data.remindRateAfter && Date.now() < data.remindRateAfter) return;

    const banner     = document.getElementById('rate-banner');
    const btnRate    = document.getElementById('opt-rate-now');
    const btnLater   = document.getElementById('opt-rate-later');

    banner.classList.remove('hidden');
    btnRate.href = reviewUrl;

    btnRate.addEventListener('click', async () => {
      await chrome.storage.local.set({ rated: true });
      banner.classList.add('hidden');
      rateBtn.classList.add('hidden');
    });

    btnLater.addEventListener('click', async () => {
      const remindAt = Date.now() + (2 * 24 * 60 * 60 * 1000);
      await chrome.storage.local.set({ remindRateAfter: remindAt });
      banner.classList.add('hidden');
    });
  }

  // ── Feature Request (collapsible + EmailJS) ─

  const frToggle  = document.getElementById('fr-toggle');
  const frBody    = document.getElementById('fr-body');
  const frChevron = document.getElementById('fr-chevron');

  frToggle.addEventListener('click', () => {
    const isOpen = frBody.classList.toggle('expanded');
    frChevron.classList.toggle('open', isOpen);
  });

  const sqToggle  = document.getElementById('sq-toggle');
  const sqBody    = document.getElementById('sq-body');
  const sqChevron = document.getElementById('sq-chevron');

  sqToggle.addEventListener('click', () => {
    const isOpen = sqBody.classList.toggle('expanded');
    sqChevron.classList.toggle('open', isOpen);
  });

  const roadmapToggle  = document.getElementById('roadmap-toggle');
  const roadmapBody    = document.getElementById('roadmap-body');
  const roadmapChevron = document.getElementById('roadmap-chevron');

  roadmapToggle.addEventListener('click', () => {
    const isOpen = roadmapBody.classList.toggle('expanded');
    roadmapChevron.classList.toggle('open', isOpen);
  });

  btnSendFR.addEventListener('click', async () => {
    const message = frMessage.value.trim();

    if (message.length < 10) {
      showMsg(frMsg, 'Please enter at least 10 characters describing your request.', 'error');
      return;
    }

    btnSendFR.disabled = true;
    btnSendFR.textContent = 'Sending…';

    try {
      const payload = {
        service_id:  EMAILJS_SERVICE_ID,
        template_id: EMAILJS_TEMPLATE_ID,
        user_id:     EMAILJS_PUBLIC_KEY,
        template_params: {
          from_email: frEmail.value.trim() || 'Not provided',
          category:   frCategory.value,
          message:    message,
          timestamp:  new Date().toISOString(),
          version:    chrome.runtime.getManifest().version
        }
      };

      // Mailr runs alongside EmailJS during the transition; its failures only log.
      fetch(FEEDBACK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: 'touchlock-extension',
          type: frCategory.value,
          message: `[${frCategory.value}]\n${message}\n\nVersion: ${chrome.runtime.getManifest().version}`,
          email: frEmail.value.trim(),
          website: ''
        })
      }).catch((e) => console.warn('Mailr relay failed', e));
      const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        showMsg(frMsg, frEmail.value.trim()
          ? 'Thank you! Your request has been sent. We\'ll email you when it\'s done.'
          : 'Thank you! Your request has been sent. Follow its progress on the feedback tracker.', 'success');
        frEmail.value = '';
        frMessage.value = '';
        frCategory.value = 'feature';
      } else {
        throw new Error(`Status ${res.status}`);
      }
    } catch (err) {
      showMsg(frMsg, 'Failed to send. Please try again later.', 'error');
    }

    btnSendFR.disabled = false;
    btnSendFR.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="22" y1="2" x2="11" y2="13"/>
        <polygon points="22 2 15 22 11 13 2 9 22 2"/>
      </svg>
      Send Request`;
  });

  // ── Reset All ────────────────────────────────

  btnReset.addEventListener('click', async () => {
    if (!confirm('This will erase your PIN, biometric credentials, security questions, locked sites, and duress PIN. Continue?')) return;
    if (!(await requireAuth('Resetting all data', { critical: true }))) return;

    await chrome.storage.local.clear();
    chrome.permissions.remove({ permissions: DURESS_ALL_PERMISSIONS }, () => void chrome.runtime.lastError);
    showMsg(pinMsg, '', '');
    showMsg(bioMsg, '', '');
    showMsg(sqMsg, '', '');
    showMsg(lockMsg, '', '');
    pin1.value = '';
    pin2.value = '';
    sqAnswers.forEach(a => a.value = '');
    sqSelects.forEach(s => s.value = '');
    await loadLockSettings();
    await refreshStatus();
    showMsg(pinMsg, 'All data has been reset.', 'success');
  });

  // ── Helpers ──────────────────────────────────

  async function refreshStatus() {
    const data = await chrome.storage.local.get([
      'pinHash', 'webauthnRegistered', 'securityQuestionsConfigured', 'setupComplete',
      'lockOnStartup', 'idleLockEnabled', 'idleLockTimeout', 'pinRequiredEvery', 'lastPinUnlockAt',
      'duressConfig', 'authGraceSeconds', 'autoSubmitPin'
    ]);

    autoUnlockField.classList.toggle('hidden', !data.pinHash);
    toggleAutoUnlock.checked = data.autoSubmitPin === true;

    authGraceField.classList.toggle('hidden', !data.pinHash);
    authGraceSelect.value = String(getAuthGrace(data.authGraceSeconds));

    const duress = getDuressConfig(data.duressConfig);
    const DURESS_LABELS = { 'history': 'erases site history', 'history-data': 'erases site history & data', 'everything': 'erases all data' };
    setStatus(document.getElementById('duress-status'),
      duress.enabled ? `On · ${DURESS_LABELS[duress.mode]}` : 'Off', duress.enabled ? 'green' : 'gray');
    document.getElementById('duress-btn-label').textContent = duress.enabled ? 'Manage duress PIN' : 'Set up duress PIN';

    pinIntervalField.classList.toggle('hidden', !(data.pinHash && data.webauthnRegistered));
    pinIntervalSelect.value = String(getPinInterval(data.pinRequiredEvery));
    pinIntervalHint.textContent = describePinWindow(data);

    if (data.pinHash) {
      setStatus(pinStatus, 'PIN configured', 'green');
    } else {
      setStatus(pinStatus, 'Not configured', 'gray');
    }

    if (data.webauthnRegistered) {
      setStatus(bioStatus, 'Biometric registered', 'green');
      btnRemoveBio.classList.remove('hidden');
    } else {
      setStatus(bioStatus, 'Not registered', 'gray');
      btnRemoveBio.classList.add('hidden');
    }

    if (data.securityQuestionsConfigured) {
      setStatus(sqStatus, '3 questions configured', 'green');
    } else {
      setStatus(sqStatus, 'Not configured', 'gray');
    }

    const parts = [];
    if (data.lockOnStartup !== false) parts.push('Startup lock ON');
    else parts.push('Startup lock OFF');
    if (data.idleLockEnabled) {
      parts.push(`Idle lock: ${formatIdleTimeout(data.idleLockTimeout)}`);
    }
    setStatus(lockStatus, parts.join(' · '), data.lockOnStartup !== false || data.idleLockEnabled ? 'green' : 'gray');
  }
}

const REVIEW_URLS = {
  chrome:  'https://chromewebstore.google.com/detail/jajgeiifpgdfnphjklcogipefkfdacdl/reviews',
  edge:    'https://microsoftedge.microsoft.com/addons/detail/aibbojojoeamjgikgailflpbhdpcjgln',
  firefox: 'https://addons.mozilla.org/en-US/firefox/addon/touchlock-fingerprint-lock/reviews/'
};

const STORE_URLS = {
  chrome:  'https://chromewebstore.google.com/detail/jajgeiifpgdfnphjklcogipefkfdacdl',
  edge:    'https://microsoftedge.microsoft.com/addons/detail/aibbojojoeamjgikgailflpbhdpcjgln',
  firefox: 'https://addons.mozilla.org/en-US/firefox/addon/touchlock-fingerprint-lock/'
};

function getReviewUrl() {
  return REVIEW_URLS[TOUCHLOCK_STORE] || 'https://touchlock.vercel.app/rate.html';
}

function getStoreUrl() {
  return STORE_URLS[TOUCHLOCK_STORE] || 'https://touchlock.vercel.app/#install';
}

// ── View toggle (grid / list) ─────────────────

(function initViewToggle() {
  const wrap     = document.getElementById('sections-wrap');
  const btnList  = document.getElementById('btn-view-list');
  const btnGrid  = document.getElementById('btn-view-grid');
  if (!wrap || !btnList || !btnGrid) return;

  chrome.storage.local.get('settingsView', ({ settingsView }) => {
    if (settingsView === 'list') applyView('list');
  });

  btnList.addEventListener('click', () => applyView('list'));
  btnGrid.addEventListener('click', () => applyView('grid'));

  function applyView(mode) {
    if (mode === 'grid') {
      wrap.classList.add('view-grid');
      btnGrid.classList.add('active');
      btnList.classList.remove('active');
    } else {
      wrap.classList.remove('view-grid');
      btnList.classList.add('active');
      btnGrid.classList.remove('active');
    }
    chrome.storage.local.set({ settingsView: mode });
  }
})();

// ── Sidebar navigation & scrollspy ────────────

(function initSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const menuBtn = document.getElementById('mobile-menu-btn');
  const navLinks = document.querySelectorAll('.nav-link[data-section]');
  const sections = document.querySelectorAll('.section[id]');

  function openSidebar()  {
    sidebar.classList.add('open');
    overlay.classList.remove('hidden');
    overlay.classList.add('visible');
  }
  function closeSidebar() {
    sidebar.classList.remove('open');
    overlay.classList.add('hidden');
    overlay.classList.remove('visible');
  }

  if (menuBtn) menuBtn.addEventListener('click', openSidebar);
  if (overlay) overlay.addEventListener('click', closeSidebar);

  navLinks.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const target = document.getElementById(link.dataset.section);
      if (target) {
        const body = target.querySelector('.collapsible-body');
        if (body) {
          body.classList.add('expanded');
          target.querySelector('.collapsible-header .chevron').classList.add('open');
        }
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        flashSetting(target);
      }
      closeSidebar();
    });
  });

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        navLinks.forEach(l => l.classList.remove('active'));
        const match = document.querySelector(`.nav-link[data-section="${entry.target.id}"]`);
        if (match) match.classList.add('active');
      }
    });
  }, { rootMargin: '-20% 0px -60% 0px', threshold: 0 });

  sections.forEach(s => observer.observe(s));
})();

// ── Setup progress bar ────────────────────────

async function updateProgress() {
  const data = await chrome.storage.local.get([
    'pinHash', 'webauthnRegistered', 'securityQuestionsConfigured',
    'lockOnStartup', 'idleLockEnabled', 'lockedSites', 'duressConfig'
  ]);

  const map = {
    'progress-pin':  !!data.pinHash,
    'progress-bio':  !!data.webauthnRegistered,
    'progress-sq':   !!data.securityQuestionsConfigured,
    'progress-lock': data.lockOnStartup !== false || data.idleLockEnabled === true
  };

  const navDotMap = {
    'nav-dot-pin':  !!data.pinHash,
    'nav-dot-bio':  !!data.webauthnRegistered,
    'nav-dot-sq':   !!data.securityQuestionsConfigured,
    'nav-dot-lock': data.lockOnStartup !== false || data.idleLockEnabled === true,
    'nav-dot-sites': Array.isArray(data.lockedSites) && data.lockedSites.length > 0,
    'nav-dot-duress': getDuressConfig(data.duressConfig).enabled
  };

  const steps = document.querySelectorAll('.progress-step');
  const connectors = document.querySelectorAll('.progress-connector');

  Object.entries(map).forEach(([id, done]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('done', done);
  });

  Object.entries(navDotMap).forEach(([id, done]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('configured', done);
  });

  let allDone = true;
  steps.forEach((step, i) => {
    if (!step.classList.contains('done')) allDone = false;
    if (connectors[i]) {
      connectors[i].classList.toggle('done', step.classList.contains('done'));
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  setTimeout(updateProgress, 300);
});

const _origRefreshStatus = (function() {
  const origSetStatus = setStatus;
  const origFn = setStatus;
  return null;
})();

const origSetStatus = setStatus;
setStatus = function(el, text, color) {
  origSetStatus(el, text, color);
  updateProgress();
};

// ── Guided Tour ────────────────────────────────

(function initGuidedTour() {

  const TOUR_STEPS = [
    {
      target: '.setup-progress',
      title: '📊 Setup Progress',
      desc: 'This bar tracks your security setup at a glance. Each circle turns green as you complete a step — PIN, Biometrics, Recovery, and Lock Behavior. Complete all four to fully protect your browser profile.'
    },
    {
      target: '#section-pin, #section-bio, #section-sq',
      title: '🔐 Your PIN, Fingerprint & Recovery',
      desc: 'Your PIN, fingerprint and security questions live here. Come back anytime to change your PIN, add or remove your fingerprint, choose how often your PIN is required, or update your security questions.'
    },
    {
      target: '#section-lock',
      title: '⏱️ Lock Behavior & Shortcut',
      desc: 'Choose whether your browser locks on startup and after you\'ve been away. Open "All lock settings" for fullscreen lock, video options, and your quick-lock shortcut (Alt+L by default).'
    },
    {
      target: '#section-sites',
      title: '🌐 Lock Specific Sites',
      desc: 'Keep sensitive sites like banking or email locked even after you unlock the browser. Open "Manage locked sites" to add one (or use "Add to locked sites" in the toolbar popup), and choose when an unlocked site locks again.'
    },
    {
      target: '#section-duress',
      title: '🛡️ Duress PIN',
      desc: 'Optional: a secret second PIN for when someone forces you to unlock. It opens the browser as normal, but first erases the browsing data you choose. Nothing is erased until you set it up.'
    },
    {
      target: '#section-feedback',
      title: '💡 Feature Request & Bug Report',
      desc: 'Got an idea or found a bug? Expand this section to send a feature request, improvement suggestion, or bug report directly to the developer. Your feedback shapes what gets built next!'
    },
    {
      target: '#sidebar',
      title: '🧭 Sidebar Navigation',
      desc: 'Jump between sections instantly using the sidebar. Green dots next to each item show which steps you\'ve completed. You\'ll also find links to rate TouchLock, see what\'s new, and replay this tour anytime.',
      desktopOnly: true
    }
  ];

  const overlay  = document.getElementById('tour-overlay');
  const tooltip  = document.getElementById('tour-tooltip');
  const titleEl  = document.getElementById('tour-title');
  const descEl   = document.getElementById('tour-desc');
  const badge    = document.getElementById('tour-step-badge');
  const btnBack  = document.getElementById('tour-back');
  const btnNext  = document.getElementById('tour-next');
  const btnSkip  = document.getElementById('tour-skip');
  const btnReplay = document.getElementById('btn-replay-tour');

  if (!overlay || !tooltip) return;

  let currentStep = 0;
  let activeSteps = [];
  let scrollListener = null;

  function getActiveSteps() {
    const isMobile = window.innerWidth <= 860;
    return TOUR_STEPS.filter(s => !(s.desktopOnly && isMobile));
  }

  function buildProgressDots() {
    let existing = tooltip.querySelector('.tour-progress');
    if (existing) existing.remove();

    const wrap = document.createElement('div');
    wrap.className = 'tour-progress';
    activeSteps.forEach((_, i) => {
      const dot = document.createElement('span');
      dot.className = 'tour-dot';
      if (i < currentStep) dot.classList.add('done');
      if (i === currentStep) dot.classList.add('active');
      wrap.appendChild(dot);
    });
    tooltip.appendChild(wrap);
  }

  function showStep(index) {
    document.querySelectorAll('.tour-highlight').forEach(
      el => el.classList.remove('tour-highlight')
    );

    const step = activeSteps[index];
    const targets = [...document.querySelectorAll(step.target)];
    if (!targets.length) { endTour(); return; }

    if (step.target !== '#sidebar') {
      targets[0].scrollIntoView({ behavior: 'smooth', block: targets.length > 1 ? 'start' : 'center' });
    }

    targets.forEach(el => el.classList.add('tour-highlight'));

    titleEl.textContent = step.title;
    descEl.textContent  = step.desc;
    badge.textContent   = `${index + 1} / ${activeSteps.length}`;

    btnBack.style.display = index === 0 ? 'none' : '';
    btnNext.innerHTML = index === activeSteps.length - 1 ? '✓ Got it!' : 'Next →';

    buildProgressDots();

    tooltip.style.animation = 'none';
    tooltip.offsetHeight;
    tooltip.style.animation = '';

    setTimeout(() => positionTooltip(targets, step), 380);
  }

  // A step can highlight several sections; the tooltip sits beside all of them.
  function positionTooltip(targets, step) {
    const rects    = targets.map(el => el.getBoundingClientRect());
    const rect     = {
      top:    Math.min(...rects.map(r => r.top)),
      bottom: Math.max(...rects.map(r => r.bottom)),
      left:   Math.min(...rects.map(r => r.left)),
      right:  Math.max(...rects.map(r => r.right))
    };
    rect.height = rect.bottom - rect.top;
    rect.width  = rect.right - rect.left;
    const tW       = Math.min(360, window.innerWidth - 32);
    const pad      = 16;

    tooltip.style.width = `${tW}px`;
    tooltip.style.display = 'block';
    const tH = tooltip.offsetHeight;

    let top, left;

    if (step.target === '#sidebar') {
      left = rect.right + pad;
      top  = rect.top + (rect.height / 2) - (tH / 2);
    } else {
      top  = rect.bottom + pad;
      left = rect.left + (rect.width / 2) - (tW / 2);
    }

    left = Math.max(pad, Math.min(left, window.innerWidth - tW - pad));

    if (top + tH > window.innerHeight - pad) {
      top = rect.top - tH - pad;
    }
    top = Math.max(pad, top);

    tooltip.style.top  = `${top}px`;
    tooltip.style.left = `${left}px`;
  }

  function repositionCurrent() {
    const step = activeSteps[currentStep];
    if (!step) return;
    const targets = [...document.querySelectorAll(step.target)];
    if (targets.length) positionTooltip(targets, step);
  }

  function startTour() {
    activeSteps = getActiveSteps();
    currentStep = 0;
    overlay.classList.remove('hidden');
    tooltip.classList.remove('hidden');
    showStep(0);

    scrollListener = () => {
      clearTimeout(scrollListener._timer);
      scrollListener._timer = setTimeout(repositionCurrent, 60);
    };
    window.addEventListener('scroll', scrollListener, true);
  }

  function endTour() {
    overlay.classList.add('hidden');
    tooltip.classList.add('hidden');
    document.querySelectorAll('.tour-highlight').forEach(
      el => el.classList.remove('tour-highlight')
    );
    chrome.storage.local.set({ tourCompleted: true });
    if (scrollListener) {
      window.removeEventListener('scroll', scrollListener, true);
      scrollListener = null;
    }
  }

  btnNext.addEventListener('click', () => {
    if (currentStep < activeSteps.length - 1) {
      currentStep++;
      showStep(currentStep);
    } else {
      endTour();
    }
  });

  btnBack.addEventListener('click', () => {
    if (currentStep > 0) {
      currentStep--;
      showStep(currentStep);
    }
  });

  btnSkip.addEventListener('click', endTour);

  document.addEventListener('keydown', (e) => {
    if (!activeSteps.length || overlay.classList.contains('hidden')) return;
    if (e.key === 'Escape') endTour();
    if (e.key === 'ArrowRight' || e.key === 'Enter') btnNext.click();
    if (e.key === 'ArrowLeft') btnBack.click();
  });

  if (btnReplay) {
    btnReplay.addEventListener('click', startTour);
  }

  chrome.storage.local.get('tourCompleted', ({ tourCompleted }) => {
    if (!tourCompleted) {
      setTimeout(startTour, 1200);
    }
  });
})();
