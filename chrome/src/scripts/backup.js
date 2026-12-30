/* ───────────────────────────────────────────────
   TouchLock – Backup & sync (Settings page)
   Exports settings to a file and imports them in
   another browser. The PIN, recovery answers,
   biometric credential and duress PIN never leave
   this browser: each browser keeps its own.
   Also asks whether the user wants account sign-in
   with settings sync, which isn't built yet.
   ─────────────────────────────────────────────── */

const BACKUP_FORMAT = 'touchlock-settings';
const BACKUP_VERSION = 1;
const BACKUP_KEYS = [
  'lockedSites', 'siteLockSettings', 'lockOnStartup', 'idleLockEnabled', 'idleLockTimeout',
  'idleMediaSettings', 'fullscreenLock', 'lockShortcut', 'pinRequiredEvery', 'autoSubmitPin'
];

document.addEventListener('DOMContentLoaded', initBackup);

async function initBackup() {
  const btnExport = document.getElementById('btn-export-settings');
  const btnImport = document.getElementById('btn-import-settings');
  const fileInput = document.getElementById('import-settings-file');
  const backupMsg = document.getElementById('backup-msg');
  if (!btnExport) return;

  btnExport.addEventListener('click', async () => {
    const data = await chrome.storage.local.get(BACKUP_KEYS);
    const settings = {};
    for (const key of BACKUP_KEYS) if (data[key] !== undefined) settings[key] = data[key];
    if (Array.isArray(settings.lockedSites)) {
      settings.lockedSites = settings.lockedSites.map(s => s.host);
    }
    const file = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      appVersion: chrome.runtime.getManifest().version,
      settings
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `touchlock-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    telemetryTrack('settings_exported', { sites: telemetryBucket((settings.lockedSites || []).length) });
    showMsg(backupMsg, 'Settings exported. Your PIN and fingerprint aren\'t included.', 'success');
  });

  btnImport.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;

    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (_) {
      showMsg(backupMsg, 'That file isn\'t a TouchLock settings file.', 'error');
      return;
    }
    if (!parsed || parsed.format !== BACKUP_FORMAT || !parsed.settings || typeof parsed.settings !== 'object') {
      showMsg(backupMsg, 'That file isn\'t a TouchLock settings file.', 'error');
      return;
    }
    if (parsed.version > BACKUP_VERSION) {
      showMsg(backupMsg, 'This file comes from a newer TouchLock. Update TouchLock, then try again.', 'error');
      return;
    }

    if (!(await requireAuth('Importing settings', { critical: true }))) return;

    const { update, added } = await buildImport(parsed.settings);
    await chrome.storage.local.set(update);
    chrome.runtime.sendMessage({ action: 'updateIdleSettings' }, () => void chrome.runtime.lastError);
    telemetryTrack('settings_imported', { sites: telemetryBucket(added) });
    showMsg(backupMsg, added
      ? `Settings imported, including ${added} new locked site${added === 1 ? '' : 's'}.`
      : 'Settings imported.', 'success');
  });

  initSyncInterest();
}

// Checks every value; anything missing or invalid keeps its current setting.
// Locked sites are added to the current list rather than replacing it.
async function buildImport(s) {
  const current = await chrome.storage.local.get(['lockedSites', 'pinRequiredEvery']);
  const update = {};
  let added = 0;

  if (Array.isArray(s.lockedSites)) {
    const sites = Array.isArray(current.lockedSites) ? [...current.lockedSites] : [];
    for (const raw of s.lockedSites) {
      const host = normalizeSiteHost(typeof raw === 'string' ? raw : raw && raw.host);
      if (!host || sites.some(site => site.host === host) || sites.length >= MAX_LOCKED_SITES) continue;
      sites.push(createSiteEntry(sites, host));
      added++;
    }
    if (added) update.lockedSites = sites;
  }

  if (s.siteLockSettings && typeof s.siteLockSettings === 'object') {
    update.siteLockSettings = getSiteLockSettings(s.siteLockSettings);
  }
  if (s.idleMediaSettings && typeof s.idleMediaSettings === 'object') {
    update.idleMediaSettings = getIdleMediaSettings(s.idleMediaSettings);
  }
  for (const key of ['lockOnStartup', 'idleLockEnabled', 'fullscreenLock', 'autoSubmitPin']) {
    if (typeof s[key] === 'boolean') update[key] = s[key];
  }
  const timeout = Number(s.idleLockTimeout);
  if (Number.isInteger(timeout) && timeout >= 60 && timeout <= IDLE_CUSTOM_MAX_MINUTES * 60) {
    update.idleLockTimeout = timeout;
  }
  if (isValidShortcut(s.lockShortcut)) {
    const { ctrlKey, altKey, shiftKey, metaKey, key, code } = s.lockShortcut;
    update.lockShortcut = { ctrlKey: !!ctrlKey, altKey: !!altKey, shiftKey: !!shiftKey, metaKey: !!metaKey, key, code };
  }
  if (s.pinRequiredEvery !== undefined) {
    const hours = getPinInterval(s.pinRequiredEvery);
    update.pinRequiredEvery = hours;
    // Same as turning it on by hand: the clock starts now.
    if (hours && !getPinInterval(current.pinRequiredEvery)) update.lastPinUnlockAt = Date.now();
  }
  return { update, added };
}

function isValidShortcut(sc) {
  return !!sc && typeof sc === 'object' &&
    typeof sc.key === 'string' && sc.key.length > 0 && sc.key.length <= 20 &&
    typeof sc.code === 'string' && /^[A-Za-z0-9]{1,20}$/.test(sc.code) &&
    !!(sc.ctrlKey || sc.altKey || sc.metaKey);
}

// ── "Account sign-in is on the way" ─────────────
// The answer is kept locally and sent as a usage event (when usage reports are on),
// so demand for accounts can be counted before building them.

async function initSyncInterest() {
  const card = document.getElementById('sync-teaser');
  if (!card) return;
  const buttons = card.querySelectorAll('[data-sync-answer]');
  const thanks = document.getElementById('sync-thanks');

  const render = (answer) => {
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.syncAnswer === answer)));
    thanks.textContent = answer === 'yes'
      ? 'Thanks! Sign-in will show up here when it\'s ready.'
      : answer === 'no' ? 'Thanks for telling us.' : '';
  };

  const { syncInterest } = await chrome.storage.local.get('syncInterest');
  render(syncInterest && syncInterest.answer);

  buttons.forEach(b => b.addEventListener('click', async () => {
    const answer = b.dataset.syncAnswer;
    const { syncInterest: previous } = await chrome.storage.local.get('syncInterest');
    if (previous && previous.answer === answer) return;
    await chrome.storage.local.set({ syncInterest: { answer, at: Date.now() } });
    telemetryTrack('sync_interest', { answer, changed: !!previous, from: 'settings' });
    render(answer);
  }));
}
