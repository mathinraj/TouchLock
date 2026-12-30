/* ───────────────────────────────────────────────
   TouchLock – Biometric Auth Page
   Runs inside a popup window under the extension
   origin so WebAuthn RP ID matches registration.
   Only used when no lock tab is open; otherwise the
   lock tab asks for the fingerprint itself.
   ─────────────────────────────────────────────── */

const statusEl  = document.getElementById('status');
const retryBtn  = document.getElementById('retry-btn');

// If the prompt hasn't come back by then it probably never appeared (it can attach to
// another window while this one is still opening), so offer to ask again.
const STUCK_AFTER_MS = 15000;

let pending = null;   // { abort: AbortController, stuckTimer }

retryBtn.addEventListener('click', authenticate);

whenFocused(authenticate);

// The fingerprint prompt attaches to the focused window; asking before this one has
// focus can leave the request waiting on a prompt the user never sees.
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

async function authenticate() {
  if (pending) {
    // Asking again cancels the request that never showed a prompt.
    pending.abort.abort();
    return;
  }

  retryBtn.style.display = 'none';
  statusEl.innerHTML = '<div class="spinner"></div> Waiting for biometric verification…';
  statusEl.className = '';

  const abort = new AbortController();
  const stuckTimer = setTimeout(() => {
    retryBtn.textContent = 'Ask again';
    retryBtn.style.display = 'block';
  }, STUCK_AFTER_MS);
  pending = { abort, stuckTimer };

  try {
    const { webauthnCredentialId, webauthnRegistered } =
      await chrome.storage.local.get(['webauthnCredentialId', 'webauthnRegistered']);

    if (!webauthnRegistered || !webauthnCredentialId) {
      fail('No biometric credential registered. Please register in Settings first.');
      return;
    }

    if (!(await biometricAllowedNow())) {
      statusEl.textContent = `For your security, enter your PIN on the lock screen this time. ${PIN_INTERVAL_CHANGE_HINT}`;
      statusEl.className = 'error';
      return;
    }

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
      signal: abort.signal
    });

    if (assertion) {
      retryBtn.style.display = 'none';
      statusEl.innerHTML = '&#10003; Authenticated successfully!';
      statusEl.className = 'success';

      chrome.runtime.sendMessage({ action: 'biometricUnlock' }, (res) => {
        if (!chrome.runtime.lastError && res && res.success) {
          setTimeout(() => window.close(), 600);
        } else {
          statusEl.textContent = 'Your PIN is required this time. Enter it on the lock screen.';
          statusEl.className = 'error';
        }
      });
    }
  } catch (err) {
    if (abort.signal.aborted) {
      // "Ask again": start a fresh request once the old one has let go.
      clearPending(abort);
      authenticate();
      return;
    }
    telemetryBiometricFailure(err, 'auth_window');
    if (isWebAuthnBusy(err)) {
      fail(WEBAUTHN_BUSY_MESSAGE);
    } else if (err.name === 'NotAllowedError') {
      fail('Verification cancelled or timed out.');
    } else {
      fail(`Authentication failed: ${err.message}`);
    }
  } finally {
    clearPending(abort);
  }
}

function clearPending(abort) {
  if (!pending || pending.abort !== abort) return;
  clearTimeout(pending.stuckTimer);
  pending = null;
}

function fail(msg) {
  statusEl.textContent = msg;
  statusEl.className = 'error';
  retryBtn.textContent = 'Try Again';
  retryBtn.style.display = 'block';
}

function base64ToBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
