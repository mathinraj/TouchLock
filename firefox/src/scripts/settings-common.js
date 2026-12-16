/* ───────────────────────────────────────────────
   TouchLock – Helpers shared by Settings and its
   sub-pages (lock behavior, locked sites, duress).
   ─────────────────────────────────────────────── */

const DEFAULT_SHORTCUT = { ctrlKey: false, altKey: true, shiftKey: false, metaKey: false, key: 'L', code: 'KeyL' };

// Sub-pages are extension pages too; while locked they belong behind the lock screen.
async function redirectIfLocked() {
  const { isLocked } = await chrome.storage.local.get('isLocked');
  if (isLocked !== true) return false;
  window.location.replace(chrome.runtime.getURL('src/pages/lock.html'));
  return true;
}

// The select holds the presets plus "custom"; a minutes box beside it holds
// the custom value. Returns get/set in seconds, the unit idleLockTimeout uses.
function initIdleTimeoutPicker(select, customInput, onChange) {
  const customWrap = customInput.closest('.idle-custom');
  const isCustom = () => select.value === 'custom';
  const sync = () => customWrap.classList.toggle('hidden', !isCustom());

  function clampMinutes() {
    const mins = Math.min(IDLE_CUSTOM_MAX_MINUTES, Math.max(1, parseInt(customInput.value, 10) || 5));
    customInput.value = String(mins);
    return mins;
  }

  select.addEventListener('change', () => {
    sync();
    if (isCustom()) customInput.focus();
    onChange();
  });
  customInput.addEventListener('change', onChange);

  return {
    get() {
      return isCustom() ? clampMinutes() * 60 : parseInt(select.value, 10);
    },
    set(seconds) {
      const value = seconds || 300;
      if (IDLE_TIMEOUT_PRESETS.includes(value)) {
        select.value = String(value);
      } else {
        select.value = 'custom';
      }
      customInput.value = String(Math.max(1, Math.round(value / 60)));
      sync();
    }
  };
}

// The sticky "Back to Settings" link gets a border and shadow once the page scrolls under it.
document.addEventListener('DOMContentLoaded', () => {
  const back = document.querySelector('.subpage .back-link');
  if (!back) return;
  const update = () => back.classList.toggle('is-stuck', window.scrollY > 24);
  window.addEventListener('scroll', update, { passive: true });
  update();
});

// Rings an element for 2 seconds so it's easy to spot. Call right after a smooth
// scroll: the ring starts once the element has arrived, not while it slides past.
function flashSetting(target) {
  const start = () => {
    target.classList.remove('setting-flash');
    void target.offsetWidth;
    target.classList.toggle('setting-flash-anchor', getComputedStyle(target).position === 'static');
    target.classList.add('setting-flash');
    clearTimeout(target.flashTimer);
    target.flashTimer = setTimeout(() => target.classList.remove('setting-flash', 'setting-flash-anchor'), 2000);
  };

  const rect = target.getBoundingClientRect();
  if (rect.top >= 0 && rect.bottom <= window.innerHeight) return start();

  let started = false;
  const once = () => {
    if (started) return;
    started = true;
    window.removeEventListener('scrollend', once, true);
    start();
  };
  window.addEventListener('scrollend', once, true);
  setTimeout(once, 900);
}

// Scrolls a setting into view and flashes the row around it. A row that is
// currently hidden (its toggle is off) falls back to the card holding it.
function revealSetting(el) {
  const row = el.closest('.toggle-row, .option-row, .choice, .field, .field-inline, .site-add') || el;
  const target = row.offsetParent !== null ? row : (el.closest('.sub-card, .section') || row);
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  flashSetting(target);
  const focusable = el.matches('input, select, textarea, button') ? el : null;
  if (focusable && target === row) focusable.focus({ preventScroll: true });
}

// Search results on Settings link here as page.html#find=<selector>.
window.addEventListener('load', () => {
  const match = location.hash.match(/^#find=(.+)$/);
  if (!match) return;
  history.replaceState(null, '', location.pathname + location.search);
  let el = null;
  try { el = document.querySelector(decodeURIComponent(match[1])); } catch (_) {}
  if (el) setTimeout(() => revealSetting(el), 150);
});

function setStatus(el, text, color) {
  el.querySelector('.dot').className = `dot ${color}`;
  el.querySelector('span:last-child').textContent = text;
}

function showMsg(el, text, type) {
  el.textContent = text;
  el.className = `msg ${type}`;
}

function base64ToBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function formatShortcut(sc) {
  const parts = [];
  const isMac = navigator.platform.toUpperCase().includes('MAC');
  if (sc.ctrlKey)  parts.push('Ctrl');
  if (sc.altKey)   parts.push(isMac ? 'Option' : 'Alt');
  if (sc.shiftKey) parts.push('Shift');
  if (sc.metaKey)  parts.push(isMac ? 'Cmd' : 'Win');
  parts.push(sc.key);
  return parts.join(' + ');
}

function isReservedShortcut(combo, key) {
  const isMac = navigator.platform.toUpperCase().includes('MAC');
  const c = isMac ? combo.metaKey : combo.ctrlKey;
  const s = combo.shiftKey;
  const a = combo.altKey;
  const k = key.toUpperCase();
  const mod = isMac ? 'Cmd' : 'Ctrl';

  if (c && !s && !a) {
    const reserved = ['S','P','Z','X','C','V','A','F','H','J','N','T','W','R','L','D','G','E','K','O','U','B','Q'];
    if (reserved.includes(k)) return `${mod}+${k} is reserved by the browser.`;
    if (/^[1-9]$/.test(k)) return `${mod}+${k} is used for tab switching.`;
  }

  if (c && s && !a) {
    const reserved = ['T','N','I','J','B','R','P','D','M','O'];
    if (reserved.includes(k)) return `${mod}+Shift+${k} is reserved by the browser.`;
  }

  if (!isMac && a && !c && !s && !combo.metaKey) {
    if (k === 'F4') return 'Alt+F4 closes the window.';
  }

  if (/^F\d{1,2}$/.test(k)) {
    const fNum = parseInt(k.slice(1), 10);
    if (fNum >= 1 && fNum <= 12 && !a && !s) return `${k} is reserved by the browser.`;
  }

  if (isMac && a && !combo.ctrlKey && !combo.metaKey) {
    return 'Option key produces special characters on Mac, which may interfere with text fields. Use Ctrl + key instead.';
  }

  return null;
}
