/* ───────────────────────────────────────────────
   TouchLock – Lock Behavior page
   Auto-saves lock settings; the background applies
   the idle detection.
   ─────────────────────────────────────────────── */

document.addEventListener('DOMContentLoaded', initLockBehavior);

async function initLockBehavior() {
  if (await redirectIfLocked()) return;

  const toggleStartup    = document.getElementById('toggle-startup');
  const toggleIdle       = document.getElementById('toggle-idle');
  const toggleFullscreen = document.getElementById('toggle-fullscreen');
  const idleField        = document.getElementById('idle-timeout-field');
  const idleTimeout      = document.getElementById('idle-timeout');
  const idleTimeoutCustom = document.getElementById('idle-timeout-custom');
  const idlePicker = initIdleTimeoutPicker(idleTimeout, idleTimeoutCustom, saveLockSettings);
  const videoCard        = document.getElementById('video-card');
  const videoOffNote     = document.getElementById('video-off-note');
  const toggleIdleMedia  = document.getElementById('toggle-idle-media');
  const idleMediaFields  = document.getElementById('idle-media-fields');
  const idleMediaScope   = document.getElementById('idle-media-scope');
  const idleMediaSites   = document.getElementById('idle-media-sites');
  const idleMediaExcluded = document.getElementById('idle-media-excluded');
  const toggleIdleAudio  = document.getElementById('toggle-idle-audio');
  const idleMediaMax     = document.getElementById('idle-media-max');
  const lockMsg          = document.getElementById('lock-msg');

  const shortcutDisplay   = document.getElementById('shortcut-display');
  const btnRecordShortcut = document.getElementById('btn-record-shortcut');
  const shortcutRecording = document.getElementById('shortcut-recording');
  const btnCancelShortcut = document.getElementById('btn-cancel-shortcut');
  const openBrowserShortcuts = document.getElementById('open-browser-shortcuts');

  const chosenSites = initIdleSiteList({
    prefix: 'idle-site', addButton: 'btn-add-idle-site', msg: 'idle-sites-msg',
    added: host => `Videos on ${host} now keep the browser unlocked.`
  });
  const excludedSites = initIdleSiteList({
    prefix: 'idle-excluded', addButton: 'btn-add-idle-excluded', msg: 'idle-excluded-msg',
    added: host => `Videos on ${host} no longer keep the browser unlocked.`
  });

  await loadLockSettings();
  await loadShortcut();

  // ── Lock settings (auto-save) ────────────────

  async function saveLockSettings() {
    await chrome.storage.local.set({
      lockOnStartup: toggleStartup.checked,
      idleLockEnabled: toggleIdle.checked,
      idleLockTimeout: idlePicker.get(),
      fullscreenLock: toggleFullscreen.checked,
      idleMediaSettings: getIdleMediaSettings({
        enabled: toggleIdleMedia.checked,
        scope: idleMediaScope.value,
        sites: chosenSites.get(),
        excludedSites: excludedSites.get(),
        includeAudio: toggleIdleAudio.checked,
        maxMinutes: parseInt(idleMediaMax.value, 10)
      })
    });
    chrome.runtime.sendMessage({ action: 'updateIdleSettings' }).catch(() => {});
    showMsg(lockMsg, 'Saved.', 'success');
  }

  function updateFields() {
    idleField.classList.toggle('hidden', !toggleIdle.checked);
    videoCard.classList.toggle('is-off', !toggleIdle.checked);
    videoOffNote.classList.toggle('hidden', toggleIdle.checked);
    idleMediaFields.classList.toggle('hidden', !toggleIdleMedia.checked);
    idleMediaSites.classList.toggle('hidden', idleMediaScope.value !== 'sites');
    idleMediaExcluded.classList.toggle('hidden', idleMediaScope.value !== 'except');
  }

  // One editable list of sites: the chosen sites or the excluded ones.
  function initIdleSiteList({ prefix, addButton, msg, added }) {
    const input  = document.getElementById(`${prefix}-input`);
    const list   = document.getElementById(`${prefix}-list`);
    const empty  = document.getElementById(`${prefix}-empty`);
    const btnAdd = document.getElementById(addButton);
    const msgEl  = document.getElementById(msg);
    let hosts = [];

    function render() {
      list.textContent = '';
      for (const host of hosts) {
        const li = document.createElement('li');
        li.className = 'site-item';

        const avatar = document.createElement('span');
        avatar.className = 'site-avatar';
        avatar.textContent = host.charAt(0).toUpperCase();

        const name = document.createElement('span');
        name.className = 'site-item-host';
        name.textContent = host;

        const remove = document.createElement('button');
        remove.className = 'site-btn site-btn--remove';
        remove.setAttribute('aria-label', `Remove ${host}`);
        remove.title = 'Remove';
        remove.textContent = '✕';
        remove.addEventListener('click', async () => {
          hosts = hosts.filter(h => h !== host);
          render();
          await saveLockSettings();
        });

        li.append(avatar, name, remove);
        list.appendChild(li);
      }
      empty.classList.toggle('hidden', hosts.length > 0);
    }

    async function add() {
      const host = normalizeSiteHost(input.value);
      if (!host) {
        showMsg(msgEl, 'That doesn\'t look like a website address.', 'error');
        return;
      }
      if (hosts.includes(host)) {
        showMsg(msgEl, `${host} is already on the list.`, 'error');
        return;
      }
      if (hosts.length >= MAX_LOCKED_SITES) {
        showMsg(msgEl, `You can add up to ${MAX_LOCKED_SITES} sites.`, 'error');
        return;
      }
      hosts = [...hosts, host];
      input.value = '';
      render();
      await saveLockSettings();
      showMsg(msgEl, added(host), 'success');
    }

    btnAdd.addEventListener('click', add);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });

    return {
      get: () => hosts,
      set: (next) => { hosts = next; render(); }
    };
  }

  const saveAndUpdate = () => { updateFields(); saveLockSettings(); };
  [toggleStartup, toggleFullscreen, toggleIdleAudio, idleMediaMax]
    .forEach(el => el.addEventListener('change', saveLockSettings));
  [toggleIdle, toggleIdleMedia, idleMediaScope]
    .forEach(el => el.addEventListener('change', saveAndUpdate));

  async function loadLockSettings() {
    const data = await chrome.storage.local.get([
      'lockOnStartup', 'idleLockEnabled', 'idleLockTimeout', 'fullscreenLock', 'idleMediaSettings'
    ]);

    toggleStartup.checked = data.lockOnStartup !== false;
    toggleIdle.checked = data.idleLockEnabled === true;
    toggleFullscreen.checked = data.fullscreenLock === true;
    idlePicker.set(data.idleLockTimeout);

    const media = getIdleMediaSettings(data.idleMediaSettings);
    toggleIdleMedia.checked = media.enabled;
    idleMediaScope.value = media.scope;
    toggleIdleAudio.checked = media.includeAudio;
    idleMediaMax.value = String(media.maxMinutes);
    chosenSites.set(media.sites);
    excludedSites.set(media.excludedSites);
    updateFields();
  }

  // ── Keyboard shortcut ────────────────────────
  // Firefox exposes browser.commands, which can open its shortcut settings and
  // apply the shortcut to browser pages too; Chrome needs its own settings page.

  const firefoxCommands = typeof browser !== 'undefined' && browser.commands ? browser.commands : null;

  async function loadShortcut() {
    const { lockShortcut } = await chrome.storage.local.get('lockShortcut');
    shortcutDisplay.textContent = formatShortcut(lockShortcut || DEFAULT_SHORTCUT);
  }

  openBrowserShortcuts.addEventListener('click', (e) => {
    e.preventDefault();
    if (firefoxCommands && firefoxCommands.openShortcutSettings) {
      firefoxCommands.openShortcutSettings();
    } else if (firefoxCommands) {
      chrome.tabs.create({ url: 'about:addons' }).catch(() => {});
    } else {
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch(() => {});
    }
  });

  btnRecordShortcut.addEventListener('click', () => {
    shortcutRecording.classList.remove('hidden');
    btnRecordShortcut.classList.add('hidden');
    document.addEventListener('keydown', captureShortcut);
  });

  btnCancelShortcut.addEventListener('click', stopRecording);

  function captureShortcut(e) {
    e.preventDefault();
    e.stopPropagation();
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;

    if (!e.ctrlKey && !e.altKey && !e.metaKey) {
      showMsg(lockMsg, 'Shortcut must include Ctrl, Alt, or Cmd.', 'error');
      return;
    }

    const letterKey = e.code.startsWith('Key') ? e.code.slice(3) : (e.key.length === 1 ? e.key.toUpperCase() : e.key);
    const combo = { ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey, code: e.code };

    const reserved = isReservedShortcut(combo, letterKey);
    if (reserved) {
      showMsg(lockMsg, reserved, 'error');
      return;
    }

    const newShortcut = {
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      key: letterKey,
      code: e.code
    };

    shortcutDisplay.textContent = formatShortcut(newShortcut);
    chrome.storage.local.set({ lockShortcut: newShortcut });

    if (firefoxCommands && firefoxCommands.update) {
      const parts = [];
      if (newShortcut.ctrlKey)  parts.push('MacCtrl');
      if (newShortcut.altKey)   parts.push('Alt');
      if (newShortcut.shiftKey) parts.push('Shift');
      if (newShortcut.metaKey)  parts.push('Command');
      parts.push(newShortcut.key);
      firefoxCommands.update({ name: 'lock-browser', shortcut: parts.join('+') }).catch(() => {});
    }

    stopRecording();
    showMsg(lockMsg, 'Shortcut saved!', 'success');
  }

  function stopRecording() {
    document.removeEventListener('keydown', captureShortcut);
    shortcutRecording.classList.add('hidden');
    btnRecordShortcut.classList.remove('hidden');
  }
}
