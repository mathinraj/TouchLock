/* ───────────────────────────────────────────────
   TouchLock – Full-Page Lock Screen
   Runs as an extension page → same origin as
   registration, so WebAuthn works directly here.
   ─────────────────────────────────────────────── */

const STORE_URLS = {
  chrome:  'https://chromewebstore.google.com/detail/jajgeiifpgdfnphjklcogipefkfdacdl',
  edge:    'https://microsoftedge.microsoft.com/addons/detail/aibbojojoeamjgikgailflpbhdpcjgln',
  firefox: 'https://addons.mozilla.org/en-US/firefox/addon/touchlock-fingerprint-lock/'
};

let pendingUpdateRedirect = false;

// site-lock.html reuses this script to unlock a single locked site.
const SITE_MODE = document.body.dataset.mode === 'site';

(async function init() {
  // Lock pages are web-accessible (redirect target), so never run inside a frame.
  if (window.top !== window.self) {
    document.body.innerHTML = '';
    return;
  }

  let site = null;
  let returnUrl = null;
  let unlockScope = '';
  let noun = 'site';

  if (SITE_MODE) {
    const ctx = await resolveSiteContext();
    if (!ctx) return;
    ({ site, returnUrl } = ctx);
    if (site.id === BROWSER_PAGES_ID) noun = 'page';
    if (site.id === TAB_LOCK_ID) noun = 'tab';
    unlockScope = site.id === TAB_LOCK_ID ? 'This tab stays unlocked until you lock it again.' : `${describeUnlockScope(ctx.settings)}.`;
  }

  const { updateAvailable, latestVersion, latestNote } =
    await chrome.storage.local.get(['updateAvailable', 'latestVersion', 'latestNote']);
  if (!SITE_MODE && updateAvailable && latestVersion) {
    const corner = document.getElementById('update-corner');
    document.getElementById('update-corner-text').textContent = latestNote
      ? `v${latestVersion}: ${latestNote} — Update now`
      : `v${latestVersion} available — Update now`;
    if (latestNote) corner.title = latestNote;
    corner.classList.remove('hidden');

    corner.addEventListener('click', async () => {
      pendingUpdateRedirect = true;
      const store = typeof TOUCHLOCK_STORE !== 'undefined' ? TOUCHLOCK_STORE : 'chrome';
      const url = STORE_URLS[store] || 'https://touchlock.vercel.app/#install';
      await chrome.storage.local.set({ pendingUpdateUrl: url });
      const card = document.querySelector('.card');
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
      document.getElementById('pin-input').focus();
    });
  }

  const pinInput      = document.getElementById('pin-input');
  const pinBtn        = document.getElementById('btn-pin');
  const bioBtn        = document.getElementById('btn-bio');
  const dots          = document.getElementById('pin-dots');
  const errorEl       = document.getElementById('error');
  const bioAutoStatus = document.getElementById('bio-auto-status');
  const subtitleEl    = document.getElementById('subtitle');
  const pinSection    = document.getElementById('pin-section');

  const forgotLink    = document.getElementById('forgot-link');

  const { webauthnRegistered, webauthnCredentialId, securityQuestionsConfigured, pinLength, autoSubmitPin, pinRequiredEvery } =
    await chrome.storage.local.get(['webauthnRegistered', 'webauthnCredentialId', 'securityQuestionsConfigured',
      'pinLength', 'autoSubmitPin', 'pinRequiredEvery']);

  const currentPinLength = pinLength || 6;
  const bioRegistered = !!(webauthnRegistered && webauthnCredentialId);
  const pinRequiredNow = bioRegistered && !(await biometricAllowedNow());
  const hasBiometrics = bioRegistered && !pinRequiredNow;

  pinInput.maxLength = currentPinLength;
  pinInput.placeholder = '•'.repeat(currentPinLength);

  dots.innerHTML = '';
  for (let i = 0; i < currentPinLength; i++) {
    dots.appendChild(document.createElement('span'));
  }

  const idleSubtitle = SITE_MODE
    ? `Enter your PIN or use biometrics to open this ${noun}`
    : 'Enter your PIN or use biometrics to unlock';
  if (SITE_MODE) subtitleEl.textContent = idleSubtitle;

  if (!hasBiometrics) {
    bioBtn.style.display = 'none';
    bioBtn.previousElementSibling.style.display = 'none';
    subtitleEl.textContent = pinRequiredNow
      ? `For your security, enter your PIN this time. Your fingerprint then works for another ${formatPinInterval(getPinInterval(pinRequiredEvery))}.`
      : SITE_MODE
        ? `Enter your ${currentPinLength}-digit PIN to open this ${noun}`
        : `Enter your ${currentPinLength}-digit PIN to unlock`;
  }

  if (SITE_MODE) {
    document.getElementById('close-tab').addEventListener('click', () => {
      chrome.tabs.getCurrent((tab) => {
        if (tab) chrome.tabs.remove(tab.id).catch(() => {});
        else window.close();
      });
    });
  }

  if (pinRequiredNow) {
    const hint = document.createElement('p');
    hint.className = 'pin-policy-hint';
    hint.textContent = PIN_INTERVAL_CHANGE_HINT;
    subtitleEl.after(hint);
  }

  if (!securityQuestionsConfigured) {
    forgotLink.style.display = 'none';
  }

  // ── PIN dot animation ──────────────────────

  pinInput.addEventListener('input', () => {
    const spans = dots.querySelectorAll('span');
    spans.forEach((s, i) => s.classList.toggle('filled', i < pinInput.value.length));
    errorEl.textContent = '';
    errorEl.classList.remove('visible');
    // "Unlock as soon as I finish typing my PIN" (Settings → PIN Lock)
    if (autoSubmitPin === true && pinInput.value.length === currentPinLength && /^\d+$/.test(pinInput.value)) {
      submitPin();
    }
  });

  pinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitPin();
  });

  pinBtn.addEventListener('click', submitPin);
  bioBtn.addEventListener('click', () => triggerBiometrics(false, MAX_AUTO_RETRIES));

  // ── Fullscreen lock mode ─────────────────────

  // The background records which windows it made fullscreen and restores them on unlock.
  if (!SITE_MODE) chrome.runtime.sendMessage({ action: 'lockFullscreen' }).catch(() => {});

  // ── Auto-trigger biometrics if registered ──

  // The fingerprint prompt attaches to the focused window. Asking while this window is
  // still coming to the front (opening, or entering full screen) can leave the request
  // waiting on a prompt that never appears.
  function whenFocused(fn, maxWaitMs = 1500) {
    if (document.hasFocus()) { fn(); return; }
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      window.removeEventListener('focus', go);
      fn();
    };
    window.addEventListener('focus', go);
    setTimeout(go, maxWaitMs);
  }

  function autoTriggerBiometrics() {
    bioAutoStatus.style.display = 'flex';
    subtitleEl.textContent = 'Verifying your identity…';
    setTimeout(() => whenFocused(() => triggerBiometrics(true, 0)), SITE_MODE ? 300 : 1000);
  }

  // "Unlock with Biometrics" on a page's lock overlay brings this tab forward and asks here.
  if (!SITE_MODE) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.action !== 'startBiometricUnlock' || !hasBiometrics) return;
      currentTabId().then((tabId) => {
        if (tabId === msg.tabId) whenFocused(() => triggerBiometrics(false, MAX_AUTO_RETRIES));
      });
    });
  }

  if (hasBiometrics && document.visibilityState !== 'visible') {
    // Background tabs can't show the biometric prompt; wait until the user opens this tab.
    setTimeout(() => pinInput.focus(), 100);
    document.addEventListener('visibilitychange', function onVisible() {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onVisible);
      autoTriggerBiometrics();
    });
  } else if (hasBiometrics) {
    autoTriggerBiometrics();
  } else {
    setTimeout(() => pinInput.focus(), 100);
  }

  // ── PIN submission ─────────────────────────

  function submitPin() {
    if (pinBtn.disabled) return;
    const pin = pinInput.value.trim();
    if (pin.length < 4 || pin.length > 10 || !/^\d+$/.test(pin)) {
      showError(`Please enter your ${currentPinLength}-digit PIN.`);
      return;
    }
    pinBtn.disabled = true;
    pinBtn.textContent = 'Verifying…';

    const message = SITE_MODE
      ? { action: 'unlockSite', siteId: site.id, pin }
      : { action: 'verifyPin', pin };

    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError || !res) {
        pinBtn.disabled = false;
        pinBtn.textContent = 'Unlock with PIN';
        showError('Communication error. Try again.');
        return;
      }
      if (res.success) {
        showSuccess();
      } else {
        pinBtn.disabled = false;
        pinBtn.textContent = 'Unlock with PIN';
        showError(res.error || 'Incorrect PIN.');
        pinInput.value = '';
        dots.querySelectorAll('span').forEach(s => s.classList.remove('filled'));
        pinInput.focus();
      }
    });
  }

  // ── Biometric authentication ───────────────

  const MAX_AUTO_RETRIES = 2;
  // One prompt at a time: a second request while one is open fails with "A request is
  // already pending." The automatic prompt never interrupts a running one, but tapping
  // the button cancels it and starts fresh, so a prompt that never showed can't trap the user.
  let bioRun = null;
  let bioAbort = null;
  let bioRestartQueued = false;

  function triggerBiometrics(isAutoTrigger, retryCount) {
    if (bioRun) {
      if (isAutoTrigger || bioRestartQueued) return;
      bioRestartQueued = true;
      bioAbort.abort();
      bioRun.then(() => {
        bioRestartQueued = false;
        triggerBiometrics(false, retryCount);
      });
      return;
    }
    bioAbort = new AbortController();
    bioRun = runBiometrics(isAutoTrigger, retryCount, bioAbort.signal)
      .finally(() => { bioRun = null; bioAbort = null; });
  }

  async function runBiometrics(isAutoTrigger, retryCount, signal) {
    bioAutoStatus.style.display = 'flex';
    bioAutoStatus.querySelector('span').textContent = 'Waiting for biometric verification…';

    try {
      const challenge = new Uint8Array(32);
      crypto.getRandomValues(challenge);

      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge,
          rpId: WEBAUTHN_RP_ID,
          allowCredentials: [{
            id: base64ToBuffer(webauthnCredentialId),
            type: 'public-key',
            transports: ['internal']
          }],
          userVerification: 'required',
          timeout: 60000
        },
        mediation: 'optional',
        signal
      });

      if (assertion && SITE_MODE) {
        chrome.runtime.sendMessage({ action: 'unlockSiteBiometric', siteId: site.id }, (res) => {
          if (!chrome.runtime.lastError && res && res.success) showSuccess();
          else showError(res && res.pinRequired ? 'Your PIN is required this time.' : `Could not unlock this ${noun}. Try again.`);
        });
      } else if (assertion) {
        chrome.runtime.sendMessage({ action: 'biometricUnlock' }, (res) => {
          if (!chrome.runtime.lastError && res && res.success) showSuccess();
          else showError(res && res.pinRequired ? 'Your PIN is required this time.' : 'Could not unlock. Try again.');
        });
      }
    } catch (err) {
      // Cancelled by a tap on the button, which starts a new prompt right away.
      if (signal.aborted) return;
      const userCancelled = err.name === 'NotAllowedError';
      const busy = isWebAuthnBusy(err);

      // Retrying while another prompt is open only fails again.
      if (isAutoTrigger && !userCancelled && !busy && retryCount < MAX_AUTO_RETRIES) {
        setTimeout(() => triggerBiometrics(true, retryCount + 1), 800);
        return;
      }
      telemetryBiometricFailure(err, SITE_MODE ? 'site_lock' : 'lock_screen');

      bioAutoStatus.style.display = 'none';
      subtitleEl.textContent = idleSubtitle;

      if (isAutoTrigger) {
        pinInput.focus();
      } else {
        showError(
          busy ? WEBAUTHN_BUSY_MESSAGE
            : userCancelled ? 'Verification cancelled or timed out.'
            : `Authentication failed: ${err.message}`
        );
      }
    }
  }

  // ── Helpers ────────────────────────────────

  function showError(text) {
    errorEl.textContent = text;
    errorEl.classList.add('visible');
    setTimeout(() => errorEl.classList.remove('visible'), 3000);
  }

  // A short pop-and-tick (~450 ms). The background waits that long before closing this tab.
  function showSuccess() {
    const card = document.querySelector('.card');
    card.classList.add('card--unlocked');
    card.innerHTML = `
      <div class="icon unlock-check">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#fff"
             stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <polyline class="unlock-check-path" points="4 12 9 17 20 6"/>
        </svg>
      </div>
      <h1 class="title unlock-title">Unlocked</h1>
      <p class="subtitle unlock-title">${SITE_MODE ? `Opening the ${noun}…` : 'Welcome back!'}</p>
    `;
    if (!SITE_MODE) document.querySelector('.lock-screen').classList.add('lock-screen--leaving');
    if (SITE_MODE && unlockScope) {
      const scope = document.createElement('p');
      scope.className = 'unlock-scope';
      scope.textContent = unlockScope;
      document.querySelector('.card').appendChild(scope);
    }

    if (SITE_MODE) setTimeout(() => openReturnUrl(returnUrl), unlockScope ? 1200 : 400);
  }
})();

// Extension pages can't navigate to browser pages themselves, so the tab is
// sent there instead. Firefox doesn't allow its about: pages even that way.
function openReturnUrl(url) {
  if (toHttpUrl(url)) {
    location.replace(url);
    return;
  }
  chrome.tabs.getCurrent((tab) => {
    if (!tab) return showReopenHint(url);
    try {
      chrome.tabs.update(tab.id, { url }, () => {
        if (chrome.runtime.lastError) showReopenHint(url);
      });
    } catch (_) {
      showReopenHint(url);
    }
  });
}

function showReopenHint(url) {
  chrome.runtime.sendMessage({ action: 'allowBrowserPagesBriefly' }, () => void chrome.runtime.lastError);
  const pinSection = document.getElementById('pin-section');
  if (pinSection) pinSection.style.display = 'none';
  const subtitle = document.querySelector('.subtitle');
  if (subtitle) subtitle.textContent = `Unlocked. Your browser doesn't let TouchLock reopen ${url}, so open it again from the browser menu within a minute.`;
}

function currentTabId() {
  return new Promise((resolve) => {
    chrome.tabs.getCurrent((tab) => resolve(tab ? tab.id : undefined));
  });
}

// Returns { site, returnUrl }, or null when the page has already handled itself.
async function resolveSiteContext() {
  if (window.top !== window.self) {
    document.body.innerHTML = '';
    return null;
  }

  const titleEl = document.getElementById('title');
  const subtitleEl = document.getElementById('subtitle');
  const returnUrl = toLockableUrl(decodeHashUrl(location.hash.slice(1)));

  if (!returnUrl) {
    titleEl.textContent = 'Nothing to unlock';
    subtitleEl.textContent = 'This lock page was opened without a valid site address.';
    document.getElementById('pin-section').style.display = 'none';
    document.getElementById('forgot-link').style.display = 'none';
    return null;
  }

  const { lockedSites, siteLockSettings, setupComplete } =
    await chrome.storage.local.get(['lockedSites', 'siteLockSettings', 'setupComplete']);
  const settings = getSiteLockSettings(siteLockSettings);

  const tabLock = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: 'getTabLock' }, (res) => {
      resolve(!chrome.runtime.lastError && res && res.locked);
    });
  });
  if (tabLock) {
    const host = normalizeSiteHost(toHttpUrl(returnUrl) || '') || returnUrl;
    titleEl.textContent = 'Tab Locked';
    document.getElementById('site-host').textContent = host;
    document.title = 'Tab locked – TouchLock';
    return { site: { id: TAB_LOCK_ID, host }, returnUrl, settings };
  }

  const site = findLockEntry(lockedSites || [], returnUrl, settings);

  const tabId = await currentTabId();
  const grants = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: 'getSiteGrants', tabId }, (res) => {
      resolve((!chrome.runtime.lastError && res && res.grants) || {});
    });
  });

  if (setupComplete !== true || !site || grants[site.id]) {
    openReturnUrl(returnUrl);
    return null;
  }

  if (site.id === BROWSER_PAGES_ID) titleEl.textContent = 'Page Locked';
  document.getElementById('site-host').textContent = site.host;
  document.title = `${site.host} is locked – TouchLock`;
  return { site, returnUrl, settings };
}

function base64ToBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
