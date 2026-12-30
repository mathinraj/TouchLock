/* ───────────────────────────────────────────────
   TouchLock – Optional, anonymous error reports
   (Sentry) and feature usage (PostHog), both EU.

   On by default; the user can turn it off from the
   Privacy item in the Settings sidebar. Reports carry error details,
   fixed event names, fixed labels and bucketed
   counts only: never PINs, site names, URLs, page
   content, settings values or anything identifying.
   ─────────────────────────────────────────────── */

const TELEMETRY_CONFIG = {
  // Leave empty to turn a service off. The Privacy switch only appears once one is set.
  sentryDsn: 'https://b5b89a3865bcbdc4ae3b8d502614750a@o4512521314041856.ingest.de.sentry.io/4512555908005968',                    // https://<publicKey>@o<org>.ingest.de.sentry.io/<projectId>
  posthogKey: 'phc_CxLGsx64CS3A99fQhbxmnoPG7wB23c86YKzGQKGegRGt',                   // phc_…
  posthogHost: 'https://eu.i.posthog.com'
};

const TELEMETRY_KEY = 'telemetry';                // { consent: 'denied' | 'granted' | undefined, id }
const TELEMETRY_QUEUE_KEY = 'telemetryQueue';
const TELEMETRY_ERRORS_KEY = 'telemetryErrors';   // { day, count, seen }
const TELEMETRY_MAX_QUEUE = 200;
const TELEMETRY_MAX_BATCH = 50;
const TELEMETRY_MAX_ERRORS_PER_DAY = 30;
const FIREFOX_DATA_COLLECTION = ['technicalAndInteraction'];

const TELEMETRY_CONTEXT = (typeof document === 'undefined' || /background/.test(location.pathname))
  ? 'background'
  : (location.pathname.split('/').pop() || 'page').replace(/\.html$/, '');

function telemetryAvailable() {
  return !!(TELEMETRY_CONFIG.sentryDsn || TELEMETRY_CONFIG.posthogKey);
}

function firefoxPermissions() {
  return typeof browser !== 'undefined' && browser.permissions ? browser.permissions : null;
}

async function telemetryState() {
  const { [TELEMETRY_KEY]: state } = await chrome.storage.local.get(TELEMETRY_KEY);
  return state && typeof state === 'object' ? state : {};
}

// Sharing is on unless the user turned it off.
async function telemetryChoice() {
  const { consent } = await telemetryState();
  return consent === 'denied' ? 'denied' : 'granted';
}

// Firefox 140+ also keeps its own data-collection consent, which the user can revoke in
// the add-ons manager; older versions reject the key, so our stored choice decides.
async function telemetryAllowed() {
  if (!telemetryAvailable() || (await telemetryChoice()) !== 'granted') return false;
  const ff = firefoxPermissions();
  if (!ff) return true;
  try {
    return await ff.contains({ data_collection: FIREFOX_DATA_COLLECTION });
  } catch (_) {
    return true;
  }
}

// Call straight from a click: Firefox shows its consent prompt only during user input.
// Turning off sends one last "turned off" event, then stops and clears everything.
function setTelemetryConsent(granted) {
  const ff = firefoxPermissions();
  const prompt = granted && ff
    ? ff.request({ data_collection: FIREFOX_DATA_COLLECTION }).catch(() => true)
    : Promise.resolve(true);

  return prompt.then(async (ok) => {
    if (granted && !ok) return false;
    const state = await telemetryState();

    if (granted) {
      await chrome.storage.local.set({ [TELEMETRY_KEY]: { consent: 'granted', id: state.id || crypto.randomUUID() } });
      return true;
    }

    await telemetryTrack('telemetry_turned_off');
    await telemetryFlush();
    await chrome.storage.local.set({ [TELEMETRY_KEY]: { consent: 'denied' } });
    await chrome.storage.local.remove([TELEMETRY_QUEUE_KEY, TELEMETRY_ERRORS_KEY]);
    if (ff) ff.remove({ data_collection: FIREFOX_DATA_COLLECTION }).catch(() => {});
    return false;
  });
}

// The anonymous install ID, created the first time something is recorded.
async function telemetryId() {
  const state = await telemetryState();
  if (state.id) return state.id;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [TELEMETRY_KEY]: { ...state, id } });
  return id;
}

// ── Environment (no identifying data) ─────────

function telemetryEnvironment() {
  const ua = navigator.userAgent;
  let browserName = 'chrome';
  if (ua.includes('Firefox/')) browserName = 'firefox';
  else if (ua.includes('Edg/')) browserName = 'edge';
  const token = { edge: 'Edg', firefox: 'Firefox', chrome: 'Chrome' }[browserName];
  const major = (ua.match(new RegExp(`${token}/(\\d+)`)) || [])[1] || '';

  let os = 'other';
  if (/Mac OS X|Macintosh/.test(ua)) os = 'mac';
  else if (/Windows/.test(ua)) os = 'windows';
  else if (/CrOS/.test(ua)) os = 'chromeos';
  else if (/Linux/.test(ua)) os = 'linux';

  return {
    version: chrome.runtime.getManifest().version,
    store: typeof TOUCHLOCK_STORE !== 'undefined' ? TOUCHLOCK_STORE : browserName,
    browser: browserName,
    browserMajor: major,
    os
  };
}

/** Counts are only ever sent as ranges. */
function telemetryBucket(n) {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n === 1) return '1';
  if (n <= 5) return '2-5';
  if (n <= 10) return '6-10';
  if (n <= 50) return '11-50';
  return '50+';
}

// ── Error reports (Sentry envelope API, no SDK) ─

// Error messages can quote what failed; drop anything that could point at a person or a site.
function telemetryScrub(text) {
  return String(text || '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>)]+/gi, '<url>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
    .replace(/\d{4,}/g, '<n>')
    .slice(0, 500);
}

// Parses V8 ("at fn (file:1:2)") and Firefox ("fn@file:1:2") stack lines, oldest first.
function telemetryFrames(stack) {
  const frames = [];
  for (const line of String(stack || '').split('\n')) {
    let m = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/);
    if (!m) {
      const f = line.match(/^(.*?)@(.+?):(\d+):(\d+)\s*$/);
      if (f) m = [line, f[1], f[2], f[3], f[4]];
    }
    if (!m) continue;
    const [, fn, file, lineno, colno] = m;
    const inApp = /^(chrome|moz)-extension:\/\//.test(file);
    frames.push({
      function: (fn || '').trim().slice(0, 100) || '?',
      filename: inApp ? file.replace(/^(chrome|moz)-extension:\/\/[^/]+/, 'app://') : '<external>',
      lineno: Number(lineno),
      colno: Number(colno),
      in_app: inApp
    });
  }
  return frames.reverse().slice(-40);
}

function telemetryParseDsn(dsn) {
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace(/^\/+/, '');
    if (!url.username || !projectId) return null;
    return { key: url.username, origin: `${url.protocol}//${url.host}`, projectId };
  } catch (_) {
    return null;
  }
}

// Same error at most once a day, and a daily cap, so a loop can't flood the project.
async function telemetryErrorBudget(fingerprint) {
  const day = new Date().toISOString().slice(0, 10);
  const { [TELEMETRY_ERRORS_KEY]: stored } = await chrome.storage.local.get(TELEMETRY_ERRORS_KEY);
  const budget = stored && stored.day === day ? stored : { day, count: 0, seen: [] };
  if (budget.count >= TELEMETRY_MAX_ERRORS_PER_DAY || budget.seen.includes(fingerprint)) return false;
  budget.count++;
  budget.seen = [...budget.seen, fingerprint].slice(-100);
  await chrome.storage.local.set({ [TELEMETRY_ERRORS_KEY]: budget });
  return true;
}

/**
 * Reports an error. `area` groups it ('biometric', 'site-rules', 'duress', 'unhandled', …).
 * Safe to call anywhere: it never throws and does nothing without consent.
 */
async function telemetryCaptureError(error, { area = 'unhandled', level = 'error' } = {}) {
  try {
    if (!TELEMETRY_CONFIG.sentryDsn || !(await telemetryAllowed())) return;
    const dsn = telemetryParseDsn(TELEMETRY_CONFIG.sentryDsn);
    if (!dsn) return;

    // Duck-typed: errors from another window or frame fail `instanceof Error`.
    const errorLike = error && typeof error === 'object' && typeof error.message === 'string';
    const type = String((errorLike && error.name) || 'Error').slice(0, 80);
    const value = telemetryScrub(errorLike ? error.message : typeof error === 'string' ? error : 'Non-error rejection');
    if (/^Script error\.?$/.test(value)) return;
    // The browser couldn't open its own storage files (another process holds the profile's
    // LOCK file, often antivirus or sync software). Nothing TouchLock can fix, so not reported.
    if (/\bLockFile\b|IO error: .*\/LOCK\b/.test(value)) return;
    const frames = telemetryFrames(errorLike ? error.stack : '');
    const top = frames[frames.length - 1];
    const fingerprint = [area, type, value, top && top.filename, top && top.lineno].join('|');
    if (!(await telemetryErrorBudget(fingerprint))) return;

    const env = telemetryEnvironment();
    const eventId = crypto.randomUUID().replace(/-/g, '');
    const event = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: 'javascript',
      level,
      logger: 'touchlock',
      release: `touchlock@${env.version}`,
      environment: env.store,
      exception: {
        values: [{
          type,
          value,
          stacktrace: frames.length ? { frames } : undefined,
          mechanism: { type: area === 'unhandled' ? 'onerror' : 'generic', handled: area !== 'unhandled' }
        }]
      },
      tags: { context: TELEMETRY_CONTEXT, area, browser: env.browser, browser_major: env.browserMajor, os: env.os },
      contexts: {
        browser: { name: env.browser, version: env.browserMajor },
        os: { name: env.os }
      }
    };

    const body = [
      JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
      JSON.stringify({ type: 'event' }),
      JSON.stringify(event)
    ].join('\n');

    await fetch(
      `${dsn.origin}/api/${dsn.projectId}/envelope/?sentry_key=${dsn.key}&sentry_version=7&sentry_client=touchlock-js%2F1.0`,
      { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, keepalive: true }
    );
  } catch (_) {}
}

// Only one fingerprint prompt can be open at a time in the whole browser, for example
// when two windows each show the lock screen. A second request then fails with this.
function isWebAuthnBusy(err) {
  return !!err && /request is already pending/i.test(String(err.message || ''));
}

const WEBAUTHN_BUSY_MESSAGE = 'Another fingerprint prompt is already open. Finish or cancel it, then try again.';

// WebAuthn reports NotAllowedError for a cancel or timeout, and a busy error while another
// prompt is open, so only other errors are real failures.
function telemetryBiometricFailure(err, flow) {
  const name = (err && err.name) || 'Error';
  if (name === 'NotAllowedError') {
    telemetryTrack('biometric_cancelled', { flow });
    return;
  }
  if (isWebAuthnBusy(err)) {
    telemetryTrack('biometric_busy', { flow });
    return;
  }
  telemetryTrack('biometric_failed', { flow, error: name });
  // The browser refuses WebAuthn for this extension page (an environment limit); the user already sees a message.
  if (name === 'SecurityError') return;
  telemetryCaptureError(err, { area: 'biometric' });
}

// ── Feature usage (PostHog batch API, no SDK) ──

// Queue writes are read-modify-write; chaining them keeps events from overwriting each other.
let telemetryQueueChain = Promise.resolve();

/** Records an event. `props` must only hold fixed labels, booleans and bucketed counts. */
function telemetryTrack(event, props = {}) {
  telemetryQueueChain = telemetryQueueChain.then(() => telemetryEnqueue(event, props));
  return telemetryQueueChain;
}

async function telemetryEnqueue(event, props) {
  try {
    if (!TELEMETRY_CONFIG.posthogKey || !(await telemetryAllowed())) return;
    const id = await telemetryId();
    const env = telemetryEnvironment();
    const entry = {
      event,
      timestamp: new Date().toISOString(),
      properties: {
        ...props,
        distinct_id: id,
        $process_person_profile: false,
        $lib: 'touchlock',
        app_version: env.version,
        store: env.store,
        browser: env.browser,
        browser_major: env.browserMajor,
        os: env.os,
        context: TELEMETRY_CONTEXT
      }
    };
    const { [TELEMETRY_QUEUE_KEY]: queue } = await chrome.storage.local.get(TELEMETRY_QUEUE_KEY);
    const next = [...(Array.isArray(queue) ? queue : []), entry].slice(-TELEMETRY_MAX_QUEUE);
    await chrome.storage.local.set({ [TELEMETRY_QUEUE_KEY]: next });
  } catch (_) {}
}

let telemetryFlushing = false;

/** Sends queued events. Called by the background on a timer and when the queue grows. */
async function telemetryFlush() {
  if (telemetryFlushing || !TELEMETRY_CONFIG.posthogKey) return;
  telemetryFlushing = true;
  try {
    if (!(await telemetryAllowed())) return;
    const { [TELEMETRY_QUEUE_KEY]: queue } = await chrome.storage.local.get(TELEMETRY_QUEUE_KEY);
    if (!Array.isArray(queue) || !queue.length) return;
    const batch = queue.slice(0, TELEMETRY_MAX_BATCH);

    const res = await fetch(`${TELEMETRY_CONFIG.posthogHost}/batch/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: TELEMETRY_CONFIG.posthogKey,
        batch: batch.map(e => ({ ...e, distinct_id: e.properties.distinct_id }))
      })
    });
    // Rate limits and server errors are retried later; other client errors never succeed.
    const retry = res.status === 429 || res.status >= 500;
    if (res.ok || !retry) {
      telemetryQueueChain = telemetryQueueChain.then(async () => {
        const { [TELEMETRY_QUEUE_KEY]: latest } = await chrome.storage.local.get(TELEMETRY_QUEUE_KEY);
        await chrome.storage.local.set({ [TELEMETRY_QUEUE_KEY]: (latest || []).slice(batch.length) });
      }).catch(() => {});
      await telemetryQueueChain;
    }
  } catch (_) {
    // Offline: the queue is kept and sent later.
  } finally {
    telemetryFlushing = false;
  }
}

// ── Global handlers ────────────────────────────

(function installTelemetryHandlers() {
  const target = typeof self !== 'undefined' ? self : window;
  target.addEventListener('error', (e) => {
    telemetryCaptureError(e.error || e.message || 'Unknown error', { area: 'unhandled' });
  });
  target.addEventListener('unhandledrejection', (e) => {
    telemetryCaptureError(e.reason, { area: 'unhandled' });
  });
})();
