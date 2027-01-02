/* ───────────────────────────────────────────────
   TouchLock – Background Service Worker (MV3)
   ─────────────────────────────────────────────── */

// Firefox loads these through manifest background.scripts instead.
if (typeof importScripts === 'function') {
  importScripts('telemetry.js', 'site-lock-shared.js', 'bio-policy.js', 'site-lock-bg.js');
}

const LOCK_URL     = chrome.runtime.getURL('src/pages/lock.html');
const RECOVERY_URL = chrome.runtime.getURL('src/pages/recovery.html');
const OPTIONS_URL  = chrome.runtime.getURL('src/pages/options.html');
const WELCOME_URL  = chrome.runtime.getURL('src/pages/welcome.html');
const AUTH_URL     = chrome.runtime.getURL('src/pages/auth.html');

// ── Helpers ──────────────────────────────────────

function isLockUrl(url) {
  return url && url.startsWith(LOCK_URL);
}

function isAllowedWhileLocked(url) {
  return url && (
    url.startsWith(LOCK_URL) ||
    url.startsWith(RECOVERY_URL)
  );
}

// Pages that may load in a tab while locked; anything else is held behind the lock screen.
function mayLoadWhileLocked(url) {
  return isAllowedWhileLocked(url) || url.startsWith(AUTH_URL) || url.startsWith(SITE_LOCK_URL);
}

// The address a held lock tab returns to on unlock, or null for a plain lock tab.
function heldReturnUrl(tabUrl) {
  const i = tabUrl ? tabUrl.indexOf('#') : -1;
  if (i === -1) return null;
  try {
    const url = new URL(decodeHashUrl(tabUrl.slice(i + 1)));
    return ['javascript:', 'data:', 'blob:'].includes(url.protocol) ? null : url.href;
  } catch (_) {
    return null;
  }
}

async function holdTab(tabId, url) {
  try {
    await editTab(async () => {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url !== url || !(await getIsLocked())) return;
      await chrome.tabs.update(tabId, { url: `${LOCK_URL}#${url}` });
    });
  } catch (_) {
    if (!(await getIsLocked())) return;
    injectOverlay(tabId);
    try {
      const tab = await chrome.tabs.get(tabId);
      await focusGuard(tab.windowId);
    } catch (_) { /* tab or window closed */ }
  }
}

// Sends held tabs back to their pages; closes plain lock tabs unless keepPlain.
async function releaseLockTabs({ keepPlain }) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!isLockUrl(tab.url)) continue;
    const target = heldReturnUrl(tab.url);
    try {
      await editTab(async () => {
        const current = await chrome.tabs.get(tab.id);
        if (current.url !== tab.url || current.pendingUrl || await getIsLocked()) return;
        if (target) await chrome.tabs.update(tab.id, { url: target });
        else if (!keepPlain && tab.url === LOCK_URL) await chrome.tabs.remove(tab.id);
      });
    } catch (_) { /* Keep the return address intact if the browser rejects navigation. */ }
  }
}

async function getIsLocked() {
  const { isLocked } = await chrome.storage.local.get('isLocked');
  return isLocked === true;
}

async function isSetupComplete() {
  const { setupComplete } = await chrome.storage.local.get('setupComplete');
  return setupComplete === true;
}

async function hashPin(pin, salt) {
  const encoder = new TextEncoder();
  const data = encoder.encode(salt + pin);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

// ── Lock / Unlock ────────────────────────────────

// reason: 'manual' | 'shortcut' | 'idle' | 'os_lock' | 'startup' (usage reports only)
async function lockBrowser(reason = 'manual') {
  telemetryTrack('browser_locked', { reason });
  await chrome.storage.local.set({ isLocked: true });
  await setBrowserLockRule(true);
  await onBrowserLocking();

  const windows = await chrome.windows.getAll({ populate: true });

  for (const win of windows) {
    if (win.type !== 'normal') continue;

    const hasLockTab = win.tabs.some(t => isLockUrl(t.url) || isLockUrl(t.pendingUrl));
    if (!hasLockTab) {
      try {
        await editTab(() => chrome.tabs.create({ windowId: win.id, url: LOCK_URL, active: true }));
      } catch (_) {}
    }
  }

  // Inject content overlay on all non-lock tabs (visual safety net)
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!isLockUrl(tab.url)) {
      injectOverlay(tab.id);
    }
  }
}

// The lock screen plays a short "Unlocked" animation; its tab closes after this long.
const UNLOCK_ANIMATION_MS = 450;

// Unlocks right away and returns, so the lock screen hears "success" in time to animate.
// Closing the lock tabs and the rest of the cleanup follow once the animation is done.
async function unlockBrowser() {
  await chrome.storage.local.set({ isLocked: false });
  await setBrowserLockRule(false);

  await countUnlock('unlockCount');

  setTimeout(() => {
    finishUnlock().catch(err => telemetryCaptureError(err, { area: 'unlock' }));
  }, UNLOCK_ANIMATION_MS);
}

async function finishUnlock() {
  // Locked again during the animation: the new lock tabs must stay.
  if (await getIsLocked()) return;

  await restoreLockFullscreen();

  await releaseLockTabs({ keepPlain: false });

  // Remove content overlays from remaining tabs. Not awaited: a sleeping tab holds the
  // message until it's opened, which would stall the rest of the unlock.
  const remaining = await chrome.tabs.query({});
  for (const tab of remaining) {
    if (tab.id >= 0) chrome.tabs.sendMessage(tab.id, { action: 'unlock' }).catch(() => {});
  }

  await onBrowserUnlocked();

  // Handle pending update redirect from lock screen
  const { pendingUpdateUrl } = await chrome.storage.local.get('pendingUpdateUrl');
  if (pendingUpdateUrl) {
    await chrome.storage.local.remove('pendingUpdateUrl');
    await openTab(pendingUpdateUrl);
  }
}

// tabs.create without a windowId fails with "No current window" when the last focused
// window isn't a normal browser window (a popup, DevTools) or none is open.
async function openTab(url, windowId) {
  try {
    // chrome.windows is missing on Firefox for Android; the browser picks the window then.
    if (windowId === undefined && chrome.windows) {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
      if (!win) return await chrome.windows.create({ url, type: 'normal', focused: true });
      windowId = win.id;
    }
    return await editTab(() => chrome.tabs.create({ windowId, url, active: true }));
  } catch (err) {
    telemetryCaptureError(err, { area: 'open-tab' });
  }
}

// ── Lock-screen fullscreen ───────────────────────
// lockFullscreenWindows maps windowId → state to restore on unlock. Only windows
// TouchLock itself put into fullscreen are listed, so a user's own fullscreen
// (F11) is left alone.
// Fullscreen is only applied to the window the user is looking at, so a lock
// that fires while they work in another app never pulls the browser in front.

let fullscreenChain = Promise.resolve();

function enterLockFullscreen(windowId) {
  fullscreenChain = fullscreenChain.then(async () => {
    const { fullscreenLock, lockFullscreenWindows } =
      await chrome.storage.local.get(['fullscreenLock', 'lockFullscreenWindows']);
    if (fullscreenLock !== true || !(await getIsLocked())) return;

    const win = await chrome.windows.get(windowId);
    if (win.state === 'fullscreen' || !win.focused || win.type !== 'normal') return;

    const map = lockFullscreenWindows || {};
    if (!(windowId in map)) {
      map[windowId] = win.state === 'minimized' ? 'normal' : win.state;
      await chrome.storage.local.set({ lockFullscreenWindows: map });
    }
    await chrome.windows.update(windowId, { state: 'fullscreen' });
  }).catch(() => {});
  return fullscreenChain;
}

if (chrome.windows) chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE || !(await getIsLocked())) return;
  const { fullscreenLock } = await chrome.storage.local.get('fullscreenLock');
  if (fullscreenLock !== true) return;
  try {
    const tabs = await chrome.tabs.query({ windowId });
    if (tabs.some(t => isLockUrl(t.url))) enterLockFullscreen(windowId);
  } catch (_) {}
});

function restoreLockFullscreen() {
  fullscreenChain = fullscreenChain.then(async () => {
    const { lockFullscreenWindows } = await chrome.storage.local.get('lockFullscreenWindows');
    await chrome.storage.local.remove(['lockFullscreenWindows', 'savedWindowStates']);
    for (const [id, prevState] of Object.entries(lockFullscreenWindows || {})) {
      try {
        const win = await chrome.windows.get(Number(id));
        if (win.state === 'fullscreen') {
          await chrome.windows.update(win.id, { state: prevState || 'maximized' });
        }
      } catch (_) {}
    }
  }).catch(() => {});
  return fullscreenChain;
}

// Esc exits extension-initiated fullscreen; while locked, put the window back.
// A window that isn't focused is left alone so other apps stay usable.
if (chrome.windows && chrome.windows.onBoundsChanged) {
  chrome.windows.onBoundsChanged.addListener(async (win) => {
    if (win.state === 'fullscreen' || !win.focused || !(await getIsLocked())) return;
    const { fullscreenLock, lockFullscreenWindows } =
      await chrome.storage.local.get(['fullscreenLock', 'lockFullscreenWindows']);
    if (fullscreenLock !== true || !lockFullscreenWindows || !(win.id in lockFullscreenWindows)) return;
    try { await chrome.windows.update(win.id, { state: 'fullscreen' }); } catch (_) {}
  });
}

// Window IDs change across restarts. If the previous session ended while locked
// in fullscreen (savedWindowStates is the pre-1.4.1 marker for that), the browser
// reopens those windows fullscreen; claim them so unlock brings them back out.
async function adoptRestoredFullscreen() {
  const { lockFullscreenWindows, savedWindowStates } =
    await chrome.storage.local.get(['lockFullscreenWindows', 'savedWindowStates']);
  if (!lockFullscreenWindows && !savedWindowStates) return;

  const adopted = {};
  for (const win of await chrome.windows.getAll()) {
    if (win.type === 'normal' && win.state === 'fullscreen') adopted[win.id] = 'maximized';
  }
  await chrome.storage.local.remove('savedWindowStates');
  await chrome.storage.local.set({ lockFullscreenWindows: adopted });
}

async function injectOverlay(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: 'lock' });
  } catch (_) {
    if (!(await getIsLocked())) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ['src/scripts/content.js']
      });
      await chrome.scripting.insertCSS({
        target: { tabId, allFrames: true },
        files: ['src/styles/content.css']
      });
      await chrome.tabs.sendMessage(tabId, { action: 'lock' });
    } catch (_e) { /* restricted page */ }
  }
}

// ── PIN verification ─────────────────────────────

async function checkPin(pin) {
  const { pinHash, pinSalt, pinLength } = await chrome.storage.local.get(['pinHash', 'pinSalt', 'pinLength']);
  if (!pinHash || !pinSalt) return { success: false, error: 'PIN not configured.' };

  const expectedLen = pinLength || 6;
  if (typeof pin !== 'string' || pin.length !== expectedLen) return { success: false, error: 'Incorrect PIN.' };

  const hash = await hashPin(pin, pinSalt);
  if (hash !== pinHash) return { success: false, error: 'Incorrect PIN.' };

  await chrome.storage.local.set({ lastPinUnlockAt: Date.now() });
  await markAuthenticated();
  return { success: true };
}

async function verifyPin(pin) {
  const result = await checkUnlockPin(pin);
  telemetryTrack(result.success ? 'browser_unlocked' : 'unlock_failed', { method: 'pin' });
  if (result.success) await unlockBrowser();
  return result;
}

// ── Duress PIN ───────────────────────────────────
// A second PIN that erases the chosen data, then unlocks exactly like the real
// PIN. It only works for unlocking: settings changes still need the real PIN.

async function checkUnlockPin(pin) {
  const result = await checkPin(pin);
  if (result.success || !(await isDuressPin(pin))) return result;

  await runDuressWipe();
  await chrome.storage.local.set({ lastPinUnlockAt: Date.now() });
  return { success: true };
}

async function isDuressPin(pin) {
  const { duressConfig, pinLength } = await chrome.storage.local.get(['duressConfig', 'pinLength']);
  const config = getDuressConfig(duressConfig);
  if (!config.enabled || typeof pin !== 'string' || pin.length !== (pinLength || 6)) return false;
  return (await hashPin(pin, config.pinSalt)) === config.pinHash;
}

async function hasPermission(permission) {
  try { return await chrome.permissions.contains({ permissions: [permission] }); } catch (_) { return false; }
}

async function runDuressWipe() {
  const { duressConfig } = await chrome.storage.local.get('duressConfig');
  const config = getDuressConfig(duressConfig);
  try {
    if (config.mode === 'everything') {
      await wipeEverything();
    } else {
      await wipeHistoryFor(config.sites);
      if (config.mode === 'history-data') await wipeSiteDataFor(config.sites);
    }
    telemetryTrack('duress_triggered', { mode: config.mode });
  } catch (err) {
    telemetryCaptureError(err, { area: 'duress' });
  }
  await chrome.storage.local.set({ duressLastUsedAt: Date.now() });
}

async function wipeHistoryFor(hosts) {
  if (!hosts.length || !(await hasPermission('history'))) return;
  for (const host of hosts) {
    // history.search caps its results, so repeat until nothing for the host is left.
    for (let round = 0; round < 50; round++) {
      const items = await chrome.history.search({ text: host, startTime: 0, maxResults: 1000 });
      const matches = items.filter((item) => {
        try { return siteMatchesHost(host, new URL(item.url).hostname, true); } catch (_) { return false; }
      });
      if (!matches.length) break;
      await Promise.all(matches.map(item => chrome.history.deleteUrl({ url: item.url })));
    }
  }
}

async function wipeSiteDataFor(hosts) {
  if (!hosts.length || !(await hasPermission('browsingData'))) return;
  if (browserName() === 'firefox') {
    const hostnames = hosts.flatMap(h => [h, `www.${h}`]);
    await chrome.browsingData.remove({ hostnames }, { cookies: true, localStorage: true });
    try {
      await chrome.browsingData.remove({ hostnames }, { indexedDB: true, serviceWorkers: true });
    } catch (_) {}
    return;
  }
  // Chrome clears cookies for the whole registrable domain, subdomains included.
  const origins = hosts.flatMap(h => [`https://${h}`, `https://www.${h}`, `http://${h}`, `http://www.${h}`]);
  await chrome.browsingData.remove({ origins }, {
    cookies: true, localStorage: true, indexedDB: true, cacheStorage: true,
    serviceWorkers: true, cache: true, fileSystems: true, webSQL: true
  });
}

async function wipeEverything() {
  if (!(await hasPermission('browsingData'))) return;
  const types = {
    history: true, downloads: true, cookies: true, cache: true,
    localStorage: true, indexedDB: true, serviceWorkers: true, formData: true
  };
  if (browserName() !== 'firefox') Object.assign(types, { cacheStorage: true, fileSystems: true, webSQL: true });
  await chrome.browsingData.remove({ since: 0 }, types);
}

// ── Idle detection (auto-lock on inactivity) ────
// chrome.idle only fires when the state changes, so once a playing video or a
// snooze defers the lock, an alarm keeps rechecking until it can lock.

const IDLE_RECHECK_ALARM = 'idle-recheck';

async function applyIdleSettings() {
  const { idleLockEnabled, idleLockTimeout } = await chrome.storage.local.get([
    'idleLockEnabled', 'idleLockTimeout'
  ]);

  if (idleLockEnabled) {
    const seconds = idleLockTimeout || 300;
    chrome.idle.setDetectionInterval(seconds);
  } else {
    await clearIdleDeferral();
  }
}

async function clearIdleDeferral() {
  await chrome.alarms.clear(IDLE_RECHECK_ALARM);
  await chrome.storage.local.remove(['idleStartedAt', 'idleMediaSeenAt']);
}

// Runs in each frame. Returns the frame's hostname if it shows a playing video.
function playingVideoHost() {
  const pip = document.pictureInPictureElement;
  if (document.visibilityState !== 'visible' && !pip) return null;
  const playing = Array.from(document.querySelectorAll('video')).some(v =>
    !v.paused && !v.ended && v.readyState > 2 &&
    // Muted looping videos are page decoration, like hero banners.
    !(v.muted && v.loop) &&
    (v === pip || (v.clientWidth >= 200 && v.clientHeight >= 112)));
  return playing ? location.hostname : null;
}

async function isMediaPlaying(settings) {
  const tabs = (await chrome.tabs.query({})).filter(t =>
    (t.active || t.audible) && !t.discarded && toHttpUrl(t.url));

  for (const tab of tabs) {
    const tabHost = new URL(tab.url).hostname;
    const heard = tab.audible && !(tab.mutedInfo && tab.mutedInfo.muted);
    if (settings.includeAudio && heard && idleMediaCoversHost(settings, tabHost)) return true;

    let results;
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: playingVideoHost
      });
    } catch (_) {
      continue;
    }
    const covered = results.some(r => r.result && idleMediaCoversVideo(settings, tabHost, r.result));
    if (covered) return true;
  }
  return false;
}

async function idleLockOrDefer() {
  const data = await chrome.storage.local.get([
    'idleLockEnabled', 'idleLockTimeout', 'setupComplete',
    'idleStartedAt', 'idleMediaSeenAt', 'idleSnoozeUntil', 'idleMediaSettings'
  ]);
  if (!data.idleLockEnabled || !data.setupComplete || await getIsLocked()) {
    await clearIdleDeferral();
    return;
  }

  const now = Date.now();
  const timeoutMs = (data.idleLockTimeout || 300) * 1000;
  const settings = getIdleMediaSettings(data.idleMediaSettings);
  const idleStartedAt = data.idleStartedAt || now - timeoutMs;
  const pastLimit = settings.maxMinutes > 0 && now - idleStartedAt >= settings.maxMinutes * 60000;

  let defer = data.idleSnoozeUntil > now;
  if (!defer && settings.enabled && !pastLimit) {
    if (await isMediaPlaying(settings)) {
      await chrome.storage.local.set({ idleMediaSeenAt: now });
      defer = true;
    } else {
      // After playback stops, wait a full idle timeout before locking.
      defer = now - (data.idleMediaSeenAt || 0) < timeoutMs;
    }
  }

  if (defer) {
    chrome.alarms.create(IDLE_RECHECK_ALARM, { delayInMinutes: 1 });
    return;
  }
  await clearIdleDeferral();
  await lockBrowser('idle');
}

chrome.idle.onStateChanged.addListener(async (newState) => {
  if (newState === 'active') {
    await clearIdleDeferral();
    return;
  }

  const { idleLockEnabled, idleLockTimeout, setupComplete } = await chrome.storage.local.get([
    'idleLockEnabled', 'idleLockTimeout', 'setupComplete'
  ]);

  if (!idleLockEnabled || !setupComplete) return;
  if (await getIsLocked()) return;

  if (newState === 'locked') {
    await clearIdleDeferral();
    await lockBrowser('os_lock');
    return;
  }

  await chrome.storage.local.set({
    idleStartedAt: Date.now() - (idleLockTimeout || 300) * 1000,
    idleMediaSeenAt: 0
  });
  await idleLockOrDefer();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== IDLE_RECHECK_ALARM) return;
  const { idleLockTimeout } = await chrome.storage.local.get('idleLockTimeout');
  const state = await chrome.idle.queryState(Math.max(15, idleLockTimeout || 300));
  if (state === 'active') {
    await clearIdleDeferral();
    return;
  }
  await idleLockOrDefer();
});

// ── Remote version check ─────────────────────────

const RELEASES_URL = 'https://api.github.com/repos/mathinraj/TouchLock/releases?per_page=10';

const UPDATE_CHECK_ALARM = 'update-check';
const MAX_UPDATE_NOTE = 90;

function asVersion(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/^v/i, '');
  return /^\d+(\.\d+){0,3}$/.test(v) ? v : null;
}

function asNote(value) {
  if (typeof value !== 'string') return null;
  const note = value.replace(/\s+/g, ' ').trim();
  if (!note) return null;
  return note.length > MAX_UPDATE_NOTE ? note.slice(0, MAX_UPDATE_NOTE - 1).trimEnd() + '…' : note;
}

// Release bodies may carry two optional HTML comments, invisible on GitHub:
//   <!-- stores: chrome firefox -->  only these stores have this version yet
//   <!-- note: One-line summary -->  overrides the summary shown to users
// Without a stores comment, the release counts for every browser.
function releaseStores(body) {
  const m = body.match(/<!--\s*stores:\s*([^>]*?)\s*-->/i);
  return m ? m[1].toLowerCase().split(/[\s,]+/).filter(Boolean) : null;
}

function plainText(markdown) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .trim();
}

function releaseNote(body) {
  const override = body.match(/<!--\s*note:\s*([\s\S]*?)\s*-->/i);
  if (override) return asNote(override[1]);
  const paragraph = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n\s*\r?\n/)
    .map(p => p.trim())
    .find(p => p && !/^(#|[-*+]\s|\d+\.\s|>|\|)/.test(p));
  return paragraph ? asNote(plainText(paragraph)) : null;
}

function latestReleaseFor(releases, browser) {
  let best = null;
  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.draft || release.prerelease) continue;
    const version = asVersion(release.tag_name);
    if (!version) continue;
    const body = typeof release.body === 'string' ? release.body : '';
    const stores = releaseStores(body);
    if (stores && !stores.includes(browser)) continue;
    if (!best || isNewerVersion(version, best.version)) best = { version, body };
  }
  return best && { version: best.version, note: releaseNote(best.body) };
}

async function checkForUpdate() {
  try {
    const res = await fetch(RELEASES_URL, {
      cache: 'no-cache',
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!res.ok) return;
    const latest = latestReleaseFor(await res.json(), browserName());
    if (!latest) return;

    const current = chrome.runtime.getManifest().version;
    if (isNewerVersion(latest.version, current)) {
      await chrome.storage.local.set({ updateAvailable: true, latestVersion: latest.version });
      if (latest.note) await chrome.storage.local.set({ latestNote: latest.note });
      else await chrome.storage.local.remove('latestNote');
    } else {
      await chrome.storage.local.remove(['updateAvailable', 'latestVersion', 'latestNote']);
    }
  } catch (_) {}
}

// Re-creating an existing alarm restarts its countdown, and the service worker
// restarts often, so only create it when missing.
chrome.alarms.get(UPDATE_CHECK_ALARM, (alarm) => {
  if (!alarm) chrome.alarms.create(UPDATE_CHECK_ALARM, { periodInMinutes: 24 * 60 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_CHECK_ALARM) checkForUpdate();
});

function isNewerVersion(remote, local) {
  const r = remote.split('.').map(Number);
  const l = local.split('.').map(Number);
  for (let i = 0; i < Math.max(r.length, l.length); i++) {
    const rv = r[i] || 0;
    const lv = l[i] || 0;
    if (rv > lv) return true;
    if (rv < lv) return false;
  }
  return false;
}

// ── Lifecycle events ─────────────────────────────

function browserName() {
  const ua = navigator.userAgent;
  if (ua.includes('Firefox/')) return 'firefox';
  if (ua.includes('Edg/')) return 'edge';
  return 'chrome';
}

// ── Uninstall feedback URL ───────────────────────
// The browser opens a fixed URL on uninstall, so it is rebuilt whenever the
// details it carries change. Chrome rejects URLs over 1023 characters.

const UNINSTALL_URL = 'https://touchlock.vercel.app/uninstall.html';
const UNINSTALL_URL_KEYS = [
  'pinHash', 'webauthnRegistered', 'securityQuestionsConfigured', 'lockOnStartup',
  'idleLockEnabled', 'idleMediaSettings', 'fullscreenLock', 'pinRequiredEvery',
  'lockedSites', 'unlockCount', 'siteUnlockCount', 'tabUnlockCount', 'installedAt', 'duressConfig',
  'setupComplete'
];

let countQueue = Promise.resolve();
function countUnlock(key) {
  countQueue = countQueue.then(async () => {
    const data = await chrome.storage.local.get(key);
    await chrome.storage.local.set({ [key]: (data[key] || 0) + 1 });
  }).catch(() => {}); // A usage counter must never prevent unlocking.
  return countQueue;
}

function browserVersion() {
  const token = { edge: 'Edg', firefox: 'Firefox', chrome: 'Chrome' }[browserName()];
  const match = navigator.userAgent.match(new RegExp(`${token}/([\\d.]+)`));
  return match ? match[1] : '';
}

function featureFlags(data) {
  return [
    data.pinHash && 'pin',
    data.webauthnRegistered && 'bio',
    data.securityQuestionsConfigured && 'sq',
    data.setupComplete && data.lockOnStartup !== false && 'startup',
    data.idleLockEnabled && 'idle',
    data.idleLockEnabled && getIdleMediaSettings(data.idleMediaSettings).enabled && 'video',
    data.fullscreenLock && 'fs',
    data.pinRequiredEvery && `pin${data.pinRequiredEvery}h`,
    getDuressConfig(data.duressConfig).enabled && 'duress'
  ].filter(Boolean);
}

async function updateUninstallUrl() {
  const data = await chrome.storage.local.get(UNINSTALL_URL_KEYS);
  let os = '';
  try { os = (await chrome.runtime.getPlatformInfo()).os; } catch (_) {}

  const features = featureFlags(data);

  const params = new URLSearchParams({
    v: chrome.runtime.getManifest().version,
    b: browserName(),
    bv: browserVersion(),
    os,
    f: features.join(','),
    sites: String(Array.isArray(data.lockedSites) ? data.lockedSites.length : 0),
    unlocks: String(data.unlockCount || 0),
    siteUnlocks: String(data.siteUnlockCount || 0),
    tabUnlocks: String(data.tabUnlockCount || 0),
    setup: data.setupComplete ? 'complete' : 'incomplete'
  });
  // The feedback page computes elapsed calendar days when it opens.
  if (data.installedAt) params.set('installDay', String(Math.floor(data.installedAt / 86400000)));

  try { await chrome.runtime.setUninstallURL(`${UNINSTALL_URL}?${params}`); } catch (_) {}
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && UNINSTALL_URL_KEYS.some(key => key in changes)) updateUninstallUrl();
});

updateUninstallUrl();

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await chrome.storage.local.set({
      isLocked: false,
      setupComplete: false,
      lockOnStartup: true,
      fullscreenLock: false,
      fullscreenOffMigrated: true,
      idleLockEnabled: false,
      idleLockTimeout: 300,
      showPinToToolbar: true,
      installedAt: Date.now()
    });

    // Set a badge to draw attention to the extension icon in the toolbar
    try {
      chrome.action.setBadgeText({ text: 'PIN' });
      chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
      chrome.action.setBadgeTextColor({ color: '#ffffff' });
    } catch (_) {}

    await openTab(WELCOME_URL);
  }

  if (details.reason === 'update') {
    telemetryTrack('extension_updated', { from: details.previousVersion || 'unknown' });
    await chrome.storage.local.set({
      showWhatsNew: true,
      updatedFrom: details.previousVersion,
      updatedTo: chrome.runtime.getManifest().version
    });

    // Fullscreen could leave windows stuck in fullscreen before 1.4.1; turn it
    // off once so affected users aren't forced back into it.
    const { fullscreenOffMigrated } = await chrome.storage.local.get('fullscreenOffMigrated');
    if (!fullscreenOffMigrated) {
      await chrome.storage.local.set({ fullscreenLock: false, fullscreenOffMigrated: true });
    }
    if (await getIsLocked()) await adoptRestoredFullscreen();
  }

  applyIdleSettings();
  checkForUpdate();
  reconcileSiteLocks();
  if (details.reason !== 'install') syncPinBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  telemetryHeartbeat().then(telemetryFlush);
  applyIdleSettings();
  checkForUpdate();
  reconcileSiteLocks();
  syncPinBadge();
  await adoptRestoredFullscreen();

  const { lockOnStartup } = await chrome.storage.local.get('lockOnStartup');
  if (lockOnStartup === false && !(await getIsLocked())) return;

  if (await isSetupComplete()) {
    await lockBrowser('startup');
  }
});

// ── "PIN" toolbar badge ──────────────────────
// The badge asks new users to pin TouchLock. It must go away once they do,
// even if the welcome page that watches for pinning is already closed.

async function dismissPinPrompt() {
  await chrome.storage.local.set({ showPinToToolbar: false });
  try { await chrome.action.setBadgeText({ text: '' }); } catch (_) {}
}

async function isPinnedToToolbar() {
  try {
    const settings = await chrome.action.getUserSettings();
    return settings.isOnToolbar === true;
  } catch (_) {
    return false;
  }
}

async function syncPinBadge() {
  const { showPinToToolbar } = await chrome.storage.local.get('showPinToToolbar');
  if (showPinToToolbar !== true || await isPinnedToToolbar()) await dismissPinPrompt();
}

if (chrome.action.onUserSettingsChanged) {
  chrome.action.onUserSettingsChanged.addListener((settings) => {
    if (settings.isOnToolbar) dismissPinPrompt();
  });
}

// ── Optional usage & error reports ───────────
// Only does anything once the user opts in (see telemetry.js). Queued events are
// sent in batches; once a day a summary records which features are set up.

const TELEMETRY_FLUSH_ALARM = 'telemetry-flush';
const TELEMETRY_DAILY_ALARM = 'telemetry-daily';

async function telemetryHeartbeat() {
  const day = new Date().toISOString().slice(0, 10);
  const data = await chrome.storage.local.get([...UNINSTALL_URL_KEYS, 'telemetryHeartbeatDay', 'siteLockSettings']);
  if (data.telemetryHeartbeatDay === day || !(await telemetryAllowed())) return;
  await chrome.storage.local.set({ telemetryHeartbeatDay: day });

  const flags = featureFlags(data);
  const sites = Array.isArray(data.lockedSites) ? data.lockedSites.length : 0;
  const props = {
    features: flags.join(','),
    locked_sites: telemetryBucket(sites),
    site_relock: sites ? getSiteLockSettings(data.siteLockSettings).relockMode : 'none',
    days_installed: data.installedAt ? telemetryBucket(Math.floor((Date.now() - data.installedAt) / 86400000)) : 'unknown'
  };
  for (const flag of ['pin', 'bio', 'sq', 'startup', 'idle', 'video', 'fs', 'duress']) props[`has_${flag}`] = flags.includes(flag);
  telemetryTrack('daily_active', props);
}

for (const [name, minutes] of [[TELEMETRY_FLUSH_ALARM, 30], [TELEMETRY_DAILY_ALARM, 24 * 60]]) {
  // Re-creating an existing alarm restarts its countdown.
  chrome.alarms.get(name, (alarm) => {
    if (!alarm) chrome.alarms.create(name, { periodInMinutes: minutes });
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TELEMETRY_FLUSH_ALARM) telemetryFlush();
  if (alarm.name === TELEMETRY_DAILY_ALARM) telemetryHeartbeat().then(telemetryFlush);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const queue = changes[TELEMETRY_QUEUE_KEY] && changes[TELEMETRY_QUEUE_KEY].newValue;
  if (Array.isArray(queue) && queue.length >= 20) telemetryFlush();
  // Opting in sends the first summary straight away.
  const state = changes[TELEMETRY_KEY] && changes[TELEMETRY_KEY].newValue;
  if (state && state.consent === 'granted') telemetryHeartbeat().then(telemetryFlush);
});

// ── Keyboard shortcut (quick lock) ───────────

if (chrome.commands) chrome.commands.onCommand.addListener(async (command) => {
  if (!(await isSetupComplete())) return;
  if (await getIsLocked()) return;
  if (command === 'lock-browser') {
    await lockBrowser('shortcut');
  } else if (command === 'lock-current-tab') {
    const result = await lockActiveTab();
    if (result.success) telemetryTrack('tab_locked', { from: 'shortcut' });
  }
});

// ── Tab guards (profile-level lock) ─────────────

// Finds the best "guard" tab (lock or recovery) to redirect to in a window
function findGuardTab(tabs) {
  return tabs.find(t => isLockUrl(t.url))
      || tabs.find(t => isAllowedWhileLocked(t.url));
}

async function focusGuard(windowId) {
  await editTab(async () => {
    const guard = findGuardTab(await chrome.tabs.query({ windowId }));
    if (!(await getIsLocked())) return;
    if (guard) await chrome.tabs.update(guard.id, { active: true });
    else await chrome.tabs.create({ windowId, url: LOCK_URL, active: true });
  });
}

// Chrome rejects tab edits while the user is dragging a tab. The guard still has
// to win, so the edit is tried again shortly after.
async function editTab(edit) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await edit();
    } catch (err) {
      if (attempt >= 10 || !/cannot be edited right now/i.test((err && err.message) || '')) throw err;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
}

// Guard 1: When user switches to a non-allowed tab, force them back.
// When unlocked, clear any stale overlay the tab may have missed.
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  if (!(await getIsLocked())) {
    try {
      await chrome.tabs.sendMessage(activeInfo.tabId, { action: 'unlock' });
    } catch (_) {}
    return;
  }

  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (isAllowedWhileLocked(tab.url) || isAllowedWhileLocked(tab.pendingUrl)) return;

    await focusGuard(activeInfo.windowId);
  } catch (_) {}
});

// Guard 2: When a new tab is created, redirect focus to guard tab
chrome.tabs.onCreated.addListener(async (tab) => {
  if (!(await getIsLocked())) return;
  if (isAllowedWhileLocked(tab.url) || isAllowedWhileLocked(tab.pendingUrl)) return;

  try {
    const windowTabs = await chrome.tabs.query({ windowId: tab.windowId });
    const guard = findGuardTab(windowTabs);
    if (guard) {
      await editTab(() => chrome.tabs.update(guard.id, { active: true }));
    }
  } catch (_) {}
});

// Guard 3: When a tab finishes loading, ensure guard tab is active + overlay injected
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!(await getIsLocked())) return;

  // Any navigation away while locked (including the lock tab's own address bar
  // and browser pages like chrome://extensions) is sent straight back.
  if (changeInfo.url && !mayLoadWhileLocked(changeInfo.url)) {
    await holdTab(tabId, changeInfo.url);
    return;
  }

  if (changeInfo.status !== 'complete') return;

  if (isAllowedWhileLocked(tab.url)) return;

  injectOverlay(tabId);

  try {
    await focusGuard(tab.windowId);
  } catch (_) {}
});

// Guard 4: If a guard tab is closed while locked, re-create a lock tab
chrome.tabs.onRemoved.addListener(async (_tabId, removeInfo) => {
  if (!(await getIsLocked())) return;
  if (removeInfo.isWindowClosing) return;

  try {
    const windowTabs = await chrome.tabs.query({ windowId: removeInfo.windowId });
    const hasGuard = windowTabs.some(t => isAllowedWhileLocked(t.url));
    if (!hasGuard) {
      await editTab(() => chrome.tabs.create({ windowId: removeInfo.windowId, url: LOCK_URL, active: true }));
    }
  } catch (_) {}
});

// Guard 5: New windows while locked get a lock tab
if (chrome.windows) chrome.windows.onCreated.addListener(async (window) => {
  if (!(await getIsLocked())) return;
  if (window.type !== 'normal') return;

  setTimeout(async () => {
    try {
      const windowTabs = await chrome.tabs.query({ windowId: window.id });
      const hasGuard = windowTabs.some(t => isAllowedWhileLocked(t.url));
      if (!hasGuard) {
        await editTab(() => chrome.tabs.create({ windowId: window.id, url: LOCK_URL, active: true }));
      }
    } catch (_) {}
  }, 250);
});

// ── Message router ───────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    const siteResponse = await handleSiteLockMessage(msg, sender, checkPin, checkUnlockPin);
    if (siteResponse !== undefined) {
      sendResponse(siteResponse);
      return;
    }

    switch (msg.action) {

      case 'getState': {
        const locked = await getIsLocked();
        const setup  = await isSetupComplete();
        sendResponse({ isLocked: locked, setupComplete: setup });
        break;
      }

      case 'lock': {
        if (await isSetupComplete()) {
          await lockBrowser();
          sendResponse({ success: true });
        } else {
          sendResponse({ success: false, error: 'Setup not complete.' });
        }
        break;
      }

      case 'verifyPin': {
        const result = await verifyPin(msg.pin);
        sendResponse(result);
        break;
      }

      case 'biometricUnlock': {
        if (!(await biometricAllowedNow())) {
          telemetryTrack('biometric_blocked', { reason: 'pin_required' });
          sendResponse({ success: false, pinRequired: true, error: 'Enter your PIN to unlock.' });
          break;
        }
        telemetryTrack('browser_unlocked', { method: 'biometric' });
        await markAuthenticated();
        await unlockBrowser();
        sendResponse({ success: true });
        break;
      }

      case 'openRecovery': {
        await openTab(RECOVERY_URL, sender.tab ? sender.tab.windowId : undefined);
        sendResponse({ success: true });
        break;
      }

      case 'lockFullscreen': {
        if (sender.tab && isLockUrl(sender.url)) await enterLockFullscreen(sender.tab.windowId);
        sendResponse({ success: true });
        break;
      }

      case 'openBiometricAuth': {
        const tabs = await chrome.tabs.query({}).catch(() => []);

        // Ask on the lock tab rather than in a new window: a new window can open full
        // screen and miss the fingerprint prompt, leaving it waiting forever.
        const lockTabs = tabs.filter(t => isLockUrl(t.url));
        const inWindow = lockTabs.filter(t => sender.tab && t.windowId === sender.tab.windowId);
        const lockTab = inWindow.find(t => t.active) || inWindow[0] || lockTabs.find(t => t.active) || lockTabs[0];
        if (lockTab) {
          try {
            await editTab(() => chrome.tabs.update(lockTab.id, { active: true }));
            await chrome.windows.update(lockTab.windowId, { focused: true });
          } catch (_) {}
          chrome.runtime.sendMessage({ action: 'startBiometricUnlock', tabId: lockTab.id }).catch(() => {});
          sendResponse({ success: true });
          break;
        }

        // A second window would start a second fingerprint prompt, which the browser rejects.
        const authUrl = chrome.runtime.getURL('src/pages/auth.html');
        const open = tabs.find(t => (t.url || t.pendingUrl || '').startsWith(authUrl));
        if (open) {
          chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
        } else {
          chrome.windows.create({
            url: authUrl,
            type: 'popup',
            width: 420,
            height: 380,
            focused: true
          }).catch(err => telemetryCaptureError(err, { area: 'auth-window' }));
        }
        sendResponse({ success: true });
        break;
      }

      case 'updateIdleSettings': {
        await applyIdleSettings();
        sendResponse({ success: true });
        break;
      }

      case 'updateShortcut': {
        sendResponse({ success: true });
        break;
      }

      case 'lockFromShortcut': {
        if (await isSetupComplete() && !(await getIsLocked())) {
          await lockBrowser('shortcut');
          sendResponse({ success: true });
        } else {
          sendResponse({ success: false });
        }
        break;
      }

      case 'getPinLength': {
        const { pinLength } = await chrome.storage.local.get('pinLength');
        sendResponse({ pinLength: pinLength || 6 });
        break;
      }

      case 'checkPinToToolbar': {
        const { showPinToToolbar } = await chrome.storage.local.get('showPinToToolbar');
        const isPinned = await isPinnedToToolbar();
        if (isPinned) await dismissPinPrompt();
        sendResponse({ show: showPinToToolbar === true && !isPinned, isPinned });
        break;
      }

      case 'dismissPinToToolbar': {
        await dismissPinPrompt();
        sendResponse({ success: true });
        break;
      }

      case 'popupOpened': {
        await syncPinBadge();
        sendResponse({ success: true });
        break;
      }

      case 'openUrl': {
        await openTab(msg.url, sender.tab ? sender.tab.windowId : undefined);
        sendResponse({ success: true });
        break;
      }

      case 'recoveryComplete': {
        await chrome.storage.local.set({ isLocked: false });
        await setBrowserLockRule(false);
        await restoreLockFullscreen();
        await releaseLockTabs({ keepPlain: true });
        // Remove content overlays from all tabs
        const allTabs = await chrome.tabs.query({});
        for (const tab of allTabs) {
          if (tab.id >= 0) chrome.tabs.sendMessage(tab.id, { action: 'unlock' }).catch(() => {});
        }
        sendResponse({ success: true });
        break;
      }

      default:
        sendResponse({ error: 'Unknown action.' });
    }
  })();
  return true;
});
