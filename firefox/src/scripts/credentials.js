/* ───────────────────────────────────────────────
   TouchLock – PIN, biometric and security question
   setup, shared by Settings and the setup wizard.
   ─────────────────────────────────────────────── */

const SECURITY_QUESTIONS = [
  { id: 1,  text: 'What is the name of your first pet?' },
  { id: 2,  text: 'What was the name of your first school?' },
  { id: 3,  text: 'In what city were you born?' },
  { id: 4,  text: 'What was your childhood nickname?' },
  { id: 6,  text: 'What is the name of your favorite childhood friend?' },
  { id: 9,  text: 'What was the name of your first animal or toy?' },
  { id: 10, text: 'What is your favorite sports team?' },
  { id: 13, text: 'What was the name of your first employer?' },
  { id: 14, text: 'In what city did you have your first job?' },
  { id: 15, text: "What is your mother's maiden name?" },
  { id: 16, text: "What is your father's middle name?" },
  { id: 17, text: "What is your oldest sibling's first name?" },
  { id: 18, text: 'What street did you grow up on?' },
  { id: 19, text: 'What was the make of your first car?' },
  { id: 20, text: 'What was the name of your favorite teacher?' },
  { id: 21, text: 'In what city did you meet your spouse or partner?' },
  { id: 22, text: 'What is your favorite movie?' }
];

const MIN_PIN = 4;
const MAX_PIN = 10;

// ── PIN ──────────────────────────────────────

function pinError(p1, p2) {
  if (!/^\d+$/.test(p1) || p1.length < MIN_PIN || p1.length > MAX_PIN) return `PIN must be ${MIN_PIN}–${MAX_PIN} digits.`;
  if (p1 !== p2) return 'PINs do not match.';
  return null;
}

async function storePin(pin, setupMode) {
  const salt = crypto.randomUUID();
  await chrome.storage.local.set({
    pinHash: await hashValue(pin, salt),
    pinSalt: salt,
    pinLength: pin.length,
    lastPinUnlockAt: Date.now(),
    ...(setupMode ? { setupMode } : {})
  });
}

function getPinStrength(length) {
  if (length <= 4)  return { level: 'weak',   label: 'Weak' };
  if (length <= 5)  return { level: 'fair',   label: 'Fair' };
  if (length <= 7)  return { level: 'good',   label: 'Good' };
  return                    { level: 'strong', label: 'Strong' };
}

// ── Biometrics ───────────────────────────────

function platformAuthName() {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return 'Windows Hello';
  if (/Mac OS X|Macintosh/.test(ua)) return 'Touch ID';
  return 'fingerprint unlock';
}

function noBiometricsHelp() {
  const ua = navigator.userAgent;
  const pinNote = 'Until then, your TouchLock PIN locks and unlocks the browser just as well.';
  if (/Windows/.test(ua)) {
    return `Windows Hello isn't set up on this PC. It works without a fingerprint reader too: set up a Windows PIN or face sign-in in Windows Settings › Accounts › Sign-in options, then reload this page. ${pinNote}`;
  }
  if (/Mac OS X|Macintosh/.test(ua)) {
    return `Touch ID isn't available. If this Mac has Touch ID, add a fingerprint in System Settings › Touch ID & Password, then reload this page. ${pinNote}`;
  }
  if (/CrOS/.test(ua)) {
    return `No fingerprint unlock found. Set it up in ChromeOS Settings › Security and privacy › Lock screen, then reload this page. ${pinNote}`;
  }
  return 'This device has no fingerprint reader your browser can use. Your TouchLock PIN locks and unlocks the browser just as well.';
}

// Resolves to null when biometrics can be registered, or a message saying why not.
async function biometricBlocker() {
  const reason = webauthnUnavailableReason();
  if (reason) return reason;
  if (!window.PublicKeyCredential) return 'WebAuthn is not supported in this browser.';
  const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
  if (!available) {
    telemetryTrack('biometric_unavailable');
    return noBiometricsHelp();
  }
  return null;
}

async function registerBiometric() {
  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  const userId = new Uint8Array(16);
  crypto.getRandomValues(userId);

  try {
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'TouchLock Extension', id: WEBAUTHN_RP_ID },
        user: { id: userId, name: 'touchlock-user', displayName: 'TouchLock User' },
        pubKeyCredParams: [
          { alg: -7,   type: 'public-key' },
          { alg: -257, type: 'public-key' }
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred'
        },
        timeout: 60000,
        attestation: 'none'
      }
    });
    await chrome.storage.local.set({
      webauthnCredentialId: bufferToBase64(credential.rawId),
      webauthnRegistered: true
    });
    telemetryTrack('biometric_registered');
  } catch (err) {
    telemetryBiometricFailure(err, 'register');
    throw err;
  }
}

function registrationErrorMessage(err) {
  const pinNote = 'You can keep using your PIN in the meantime.';
  if (isWebAuthnBusy(err)) return WEBAUTHN_BUSY_MESSAGE;
  switch (err && err.name) {
    case 'NotAllowedError':
      return `Registration was cancelled or timed out. If no fingerprint prompt appeared, check that ${platformAuthName()} is set up in your system settings, then try again.`;
    case 'InvalidStateError':
      return `This device already has a TouchLock credential. Remove old TouchLock passkeys from your system settings, then try again. ${pinNote}`;
    case 'NotSupportedError':
      return `This device's fingerprint reader doesn't support what TouchLock needs. ${pinNote}`;
    case 'AbortError':
      return 'Registration was interrupted. Try again.';
    case 'SecurityError':
      return WEBAUTHN_NEEDS_HOST_ACCESS
        ? 'Registration was blocked. Allow TouchLock to access websites (Add-ons → TouchLock → Permissions), then try again.'
        : `Your browser blocked fingerprint registration for extensions. Update your browser and try again. ${pinNote}`;
    default:
      return `Registration failed (${(err && err.message) || 'unknown error'}). ${pinNote}`;
  }
}

// ── Security questions ───────────────────────

// Fills the 3 selects and keeps a question picked in one out of the others.
function fillQuestionSelects(selects) {
  const sync = () => {
    const picked = selects.map(s => s.value);
    selects.forEach((sel, idx) => {
      sel.querySelectorAll('option').forEach(opt => {
        if (opt.value) opt.disabled = picked.some((v, i) => i !== idx && v === opt.value);
      });
    });
  };
  selects.forEach(sel => {
    SECURITY_QUESTIONS.forEach(q => {
      const opt = document.createElement('option');
      opt.value = q.id;
      opt.textContent = q.text;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', sync);
  });
}

function securityQuestionsError(ids, answers) {
  if (ids.some(id => !id)) return 'Please select all 3 questions.';
  if (new Set(ids).size < 3) return 'Each question must be different.';
  if (answers.some(a => a.length < 2)) return 'Each answer must be at least 2 characters.';
  return null;
}

async function storeSecurityQuestions(ids, answers) {
  const stored = [];
  for (let i = 0; i < 3; i++) {
    const q = SECURITY_QUESTIONS.find(q => String(q.id) === ids[i]);
    const salt = crypto.randomUUID();
    stored.push({
      questionId: q.id,
      questionText: q.text,
      answerHash: await hashValue(answers[i].toLowerCase(), salt),
      answerSalt: salt
    });
  }
  await chrome.storage.local.set({ securityQuestions: stored, securityQuestionsConfigured: true });
}

// ── Encoding ─────────────────────────────────

async function hashValue(value, salt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + value));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function bufferToBase64(buffer) {
  let binary = '';
  new Uint8Array(buffer).forEach(b => binary += String.fromCharCode(b));
  return btoa(binary);
}
