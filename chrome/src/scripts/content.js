/* ───────────────────────────────────────────────
   TouchLock – Content Script (lock overlay)
   ─────────────────────────────────────────────── */
(function () {
  if (window.__touchlockLoaded) return;
  window.__touchlockLoaded = true;

  const OVERLAY_ID = 'touchlock-overlay';
  let overlay = null;
  let blockHandler = null;

  let currentPinLength = 6;
  let autoSubmitPin = false;

  // ── "Every time I open or reload it": a reloaded locked site asks again ─
  // site-lock-shared.js loads before this script from the manifest, but not when
  // the background injects this script into tabs opened before install.

  if (window === window.top && typeof findLockedSite === 'function') relockIfReloaded();

  function relockIfReloaded() {
    const nav = performance.getEntriesByType('navigation')[0];
    if (!nav || nav.type !== 'reload') return;
    try {
      chrome.storage.local.get(['lockedSites', 'siteLockSettings', 'setupComplete'], (data) => {
        if (chrome.runtime.lastError || data.setupComplete !== true) return;
        const settings = getSiteLockSettings(data.siteLockSettings);
        if (settings.relockMode !== 'each-visit' ||
            !findLockedSite(data.lockedSites || [], location.href, settings.includeSubdomains)) return;
        // Keep the page hidden until the background sends the tab to the lock page.
        const root = document.documentElement;
        root.style.setProperty('visibility', 'hidden', 'important');
        chrome.runtime.sendMessage({ action: 'siteReloaded' }, (res) => {
          if (chrome.runtime.lastError || !res || !res.locked) root.style.removeProperty('visibility');
        });
      });
    } catch (_) { /* extension context invalidated */ }
  }

  // ── Follow the real lock state ───────────────
  // Messages can arrive late: browsers that put background tabs to sleep hold them
  // until the tab is opened, so a "lock" sent before an unlock can land after it.
  // The overlay therefore always checks the stored state, and reads the PIN length
  // before drawing the dots.

  function isOrphaned() {
    try { return !chrome.runtime || !chrome.runtime.id; } catch (_) { return true; }
  }

  function syncWithLockState() {
    if (isOrphaned()) { hideOverlay(); return; }
    try {
      chrome.storage.local.get(['isLocked', 'pinLength', 'autoSubmitPin'], (data) => {
        if (chrome.runtime.lastError) return;
        if (data.isLocked === true) {
          currentPinLength = data.pinLength || 6;
          autoSubmitPin = data.autoSubmitPin === true;
          showOverlay();
        } else {
          hideOverlay();
        }
      });
    } catch (_) { hideOverlay(); }
  }

  syncWithLockState();

  // ── Keyboard shortcut listener (reactive) ───

  let activeShortcut = null;
  let browserShortcut = null;

  function shortcutHandler(e) {
    if (!activeShortcut) return;
    const sc = activeShortcut;
    const code = sc.code || ('Key' + sc.key.toUpperCase());
    if (e.altKey === !!sc.altKey && e.ctrlKey === !!sc.ctrlKey &&
        e.shiftKey === !!sc.shiftKey && e.metaKey === !!sc.metaKey &&
        e.code === code) {
      if (browserShortcut && shortcutsMatch(sc, browserShortcut)) return;
      e.preventDefault();
      try {
        chrome.runtime.sendMessage({ action: 'lockFromShortcut' }).catch(() => {});
      } catch (_) {}
    }
  }

  function shortcutsMatch(a, b) {
    return !!a.altKey === !!b.altKey && !!a.ctrlKey === !!b.ctrlKey &&
           !!a.shiftKey === !!b.shiftKey && !!a.metaKey === !!b.metaKey &&
           (a.code || 'Key' + a.key) === (b.code || 'Key' + b.key);
  }

  document.addEventListener('keydown', shortcutHandler);

  try {
    chrome.storage.local.get(['lockShortcut', 'browserShortcutInfo'], (data) => {
      if (chrome.runtime.lastError) return;
      activeShortcut = data.lockShortcut || null;
    });

    if (chrome.commands) chrome.commands.getAll((cmds) => {
      if (chrome.runtime.lastError) return;
      const lockCmd = cmds.find(c => c.name === 'lock-browser');
      if (lockCmd && lockCmd.shortcut) {
        browserShortcut = parseShortcutString(lockCmd.shortcut);
      }
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.lockShortcut) return;
      activeShortcut = changes.lockShortcut.newValue || null;
    });
  } catch (_) {}

  function parseShortcutString(str) {
    if (!str) return null;
    const parts = str.split('+').map(s => s.trim());
    const sc = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, key: '', code: '' };
    for (const p of parts) {
      const up = p.toUpperCase();
      if (up === 'CTRL' || up === 'MACCTRL') sc.ctrlKey = true;
      else if (up === 'ALT') sc.altKey = true;
      else if (up === 'SHIFT') sc.shiftKey = true;
      else if (up === 'COMMAND' || up === 'META') sc.metaKey = true;
      else { sc.key = p.toUpperCase(); sc.code = 'Key' + p.toUpperCase(); }
    }
    return sc;
  }

  // ── Listen for lock / unlock from background ─

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === 'lock') {
      syncWithLockState();
      sendResponse({ ok: true });
    } else if (msg.action === 'unlock') {
      hideOverlay();
      sendResponse({ ok: true });
    }
  });

  // ── React to storage changes (catches unlock even if tab missed the message) ─

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.isLocked) return;
      if (changes.isLocked.newValue === false) hideOverlay();
      else syncWithLockState();
    });
  } catch (_) {}

  // ── Re-check lock state whenever the tab is opened again ─

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncWithLockState();
  });
  window.addEventListener('pageshow', syncWithLockState);

  // ── Build overlay ────────────────────────────

  function showOverlay() {
    if (overlay || document.querySelector(`#${OVERLAY_ID}:not(.tl-fade-out)`)) return;

    const el = document.createElement('div');
    overlay = el;
    overlay.id = OVERLAY_ID;

    overlay.innerHTML = `
      <div class="tl-card">
        <div class="tl-icon">
          <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            <circle cx="12" cy="16" r="1"/>
          </svg>
        </div>
        <h1 class="tl-title">Browser Locked</h1>
        <p class="tl-subtitle">Enter your PIN or use biometrics to unlock</p>

        <div class="tl-pin-wrap">
          <div class="tl-pin-dots" id="tl-pin-dots">
            ${'<span></span>'.repeat(currentPinLength)}
          </div>
          <input type="password" id="tl-pin-input" class="tl-pin-input"
                 maxlength="${currentPinLength}" inputmode="numeric" pattern="[0-9]*"
                 placeholder="${'•'.repeat(currentPinLength)}" autocomplete="off" />
        </div>

        <div class="tl-error" id="tl-error"></div>

        <button id="tl-pin-btn" class="tl-btn tl-btn-primary">Unlock with PIN</button>

        <div class="tl-divider"><span>or</span></div>

        <button id="tl-bio-btn" class="tl-btn tl-btn-secondary">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2 12C2 6.5 6.5 2 12 2a10 10 0 0 1 8 4"/>
            <path d="M5 19.5C5.5 18 6 15 6 12c0-3.5 2.5-6 6-6 2 0 3.7 1 4.8 2.5"/>
            <path d="M10 12c0 4-1 8-3 10"/>
            <path d="M14 12c0 2.5-.5 5-1.5 7"/>
            <path d="M18 12c0 1-.5 3-1 4.5"/>
            <path d="M22 12a10 10 0 0 1-2 6"/>
            <path d="M10 12a2 2 0 1 1 4 0"/>
          </svg>
          Unlock with Biometrics
        </button>

        <a id="tl-forgot-link" class="tl-forgot-link" href="#">Forgot PIN?</a>

        <p class="tl-footer">TouchLock – Fingerprint Browser Lock</p>
      </div>
    `;

    const ensureInsert = () => {
      if (overlay !== el) return; // unlocked before the page was ready
      const root = document.documentElement || document.body;
      if (root) root.appendChild(el);
    };

    if (document.documentElement) {
      ensureInsert();
    } else {
      document.addEventListener('DOMContentLoaded', ensureInsert);
    }

    // Hide "Forgot PIN?" if SQ not configured, and biometrics if none are registered
    try {
      chrome.storage.local.get(['securityQuestionsConfigured', 'webauthnRegistered'], (data) => {
        if (chrome.runtime.lastError) return;
        const link = el.querySelector('#tl-forgot-link');
        if (!data.securityQuestionsConfigured && link) {
          link.style.display = 'none';
        }
        if (!data.webauthnRegistered) {
          el.querySelector('#tl-bio-btn').style.display = 'none';
          el.querySelector('.tl-divider').style.display = 'none';
          el.querySelector('.tl-subtitle').textContent = 'Enter your PIN to unlock';
        }
      });
    } catch (_) {}

    blockInteraction();
    bindEvents();
  }

  function hideOverlay() {
    document.querySelectorAll(`#${OVERLAY_ID}:not(.tl-fade-out)`).forEach((el) => {
      el.classList.add('tl-fade-out');
      setTimeout(() => el.remove(), 300);
    });
    overlay = null;
    unblockInteraction();
  }

  // ── Event bindings ───────────────────────────

  function bindEvents() {
    const pinInput = overlay.querySelector('#tl-pin-input');
    const pinBtn   = overlay.querySelector('#tl-pin-btn');
    const bioBtn   = overlay.querySelector('#tl-bio-btn');
    const dots     = overlay.querySelector('#tl-pin-dots');
    const errorEl  = overlay.querySelector('#tl-error');

    pinInput.addEventListener('input', () => {
      const len = pinInput.value.length;
      const spans = dots.querySelectorAll('span');
      spans.forEach((s, i) => s.classList.toggle('filled', i < len));
      errorEl.textContent = '';
      if (autoSubmitPin && len === currentPinLength && /^\d+$/.test(pinInput.value)) submitPin();
    });

    pinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitPin();
    });

    const forgotLink = overlay.querySelector('#tl-forgot-link');

    pinBtn.addEventListener('click', submitPin);
    bioBtn.addEventListener('click', requestBiometric);
    forgotLink.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.runtime.sendMessage({ action: 'openRecovery' }).catch(() => {});
    });

    setTimeout(() => pinInput.focus(), 100);

    function submitPin() {
      if (pinBtn.disabled) return;
      const pin = pinInput.value.trim();
      if (pin.length < 4 || pin.length > 10 || !/^\d+$/.test(pin)) {
        showError('Please enter your PIN.');
        return;
      }
      pinBtn.disabled = true;
      pinBtn.textContent = 'Verifying…';
      chrome.runtime.sendMessage({ action: 'verifyPin', pin }, (res) => {
        pinBtn.disabled = false;
        pinBtn.textContent = 'Unlock with PIN';
        if (chrome.runtime.lastError || !res) {
          showError('Communication error. Try again.');
          return;
        }
        if (res.success) {
          hideOverlay();
        } else {
          showError(res.error || 'Incorrect PIN.');
          pinInput.value = '';
          const spans = dots.querySelectorAll('span');
          spans.forEach(s => s.classList.remove('filled'));
          pinInput.focus();
        }
      });
    }

    function requestBiometric() {
      chrome.runtime.sendMessage({ action: 'openBiometricAuth' }).catch(() => {});
    }

    function showError(text) {
      errorEl.textContent = text;
      errorEl.classList.add('visible');
      setTimeout(() => errorEl.classList.remove('visible'), 3000);
    }
  }

  // ── Block all interaction behind the overlay ─

  function blockInteraction() {
    if (blockHandler) return;
    blockHandler = (e) => {
      // A copy left behind by an extension update can't hear the unlock, so it lets go.
      if (isOrphaned()) { hideOverlay(); return; }
      if (overlay && !overlay.contains(e.target)) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    const opts = { capture: true, passive: false };
    ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'click',
     'contextmenu', 'touchstart', 'touchend', 'wheel', 'focus']
      .forEach(evt => document.addEventListener(evt, blockHandler, opts));
  }

  function unblockInteraction() {
    if (!blockHandler) return;
    const opts = { capture: true, passive: false };
    ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'click',
     'contextmenu', 'touchstart', 'touchend', 'wheel', 'focus']
      .forEach(evt => document.removeEventListener(evt, blockHandler, opts));
    blockHandler = null;
  }
})();
