/* ───────────────────────────────────────────────
   TouchLock – "Require PIN every…" policy
   After the chosen number of hours since the last
   successful PIN entry, biometrics stop working until
   the PIN is entered again. Shared by the background
   and every page that offers biometric unlock.
   ─────────────────────────────────────────────── */

const PIN_INTERVAL_HOURS = [24, 48, 120];
const LEGACY_PIN_INTERVALS = [1, 4, 6, 12];
const DEFAULT_PIN_INTERVAL_HOURS = 0;
const HOUR_MS = 60 * 60 * 1000;

function getPinInterval(raw) {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_PIN_INTERVAL_HOURS;
  const hours = Number(raw);
  if (hours === 0) return 0;
  return PIN_INTERVAL_HOURS.includes(hours) || LEGACY_PIN_INTERVALS.includes(hours) ? hours : DEFAULT_PIN_INTERVAL_HOURS;
}

function fillPinIntervals(select, raw) {
  const current = getPinInterval(raw);
  select.length = 1; // Keep “Never” when Settings refreshes.
  for (const hours of PIN_INTERVAL_HOURS) select.add(new Option(formatPinInterval(hours), hours));
  if (LEGACY_PIN_INTERVALS.includes(current)) {
    select.add(new Option(`${formatPinInterval(current)} (current)`, current, false, true));
    select.lastElementChild.hidden = true;
  }
  select.value = String(current);
}

function formatPinInterval(hours) {
  if (hours >= 48 && hours % 24 === 0) return `${hours / 24} days`;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

const PIN_INTERVAL_CHANGE_HINT = 'You can change how often in Settings → Biometric Authentication → Require PIN every.';

// When biometrics stop working: Infinity if the policy is off, 0 if a PIN is needed now.
function biometricsAllowedUntil({ pinHash, pinRequiredEvery, lastPinUnlockAt }) {
  const hours = getPinInterval(pinRequiredEvery);
  if (!hours || !pinHash) return Infinity;
  const now = Date.now();
  // A clock set back before the last PIN entry also requires the PIN.
  if (!lastPinUnlockAt || lastPinUnlockAt > now) return 0;
  const until = lastPinUnlockAt + hours * HOUR_MS;
  return until > now ? until : 0;
}

async function getBiometricWindow() {
  const data = await chrome.storage.local.get(['pinHash', 'pinRequiredEvery', 'lastPinUnlockAt']);
  return biometricsAllowedUntil(data);
}

async function biometricAllowedNow() {
  return (await getBiometricWindow()) > 0;
}

// ── "Don't ask again for…" ───────────────────────
// For a short time after the PIN or fingerprint was entered (unlocking, or
// confirming a change), everyday changes like removing a locked site don't
// ask again. Changes to the PIN, biometrics, recovery, duress PIN and this
// setting always ask. The time of the last entry lives in session storage,
// so a browser restart forgets it.

const AUTH_GRACE_SECONDS = [0, 30, 60, 300];

function getAuthGrace(raw) {
  const seconds = Number(raw);
  return AUTH_GRACE_SECONDS.includes(seconds) ? seconds : 0;
}

async function markAuthenticated() {
  if (chrome.storage.session) await chrome.storage.session.set({ lastAuthAt: Date.now() });
}

async function recentAuthCovers() {
  if (!chrome.storage.session) return false;
  const seconds = getAuthGrace((await chrome.storage.local.get('authGraceSeconds')).authGraceSeconds);
  if (!seconds) return false;
  const { lastAuthAt } = await chrome.storage.session.get('lastAuthAt');
  const elapsed = Date.now() - (lastAuthAt || 0);
  return !!lastAuthAt && elapsed >= 0 && elapsed < seconds * 1000;
}
