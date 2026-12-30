/* ───────────────────────────────────────────────
   TouchLock – Per-site lock helpers
   Shared by the background, settings, popup and
   site lock page.
   ─────────────────────────────────────────────── */

const SITE_LOCK_DEFAULTS = {
  // 'each-visit' unlocks a site in one tab only, until it reloads or the tab leaves it.
  relockMode: 'tabs-closed',     // 'tabs-closed' | 'each-visit' | 'timer' | 'browser-lock'
  relockMinutes: 15,
  includeSubdomains: true,
  separateUnlock: true,
  browserPages: false
};

// The lock entry for a tab locked with "Lock this tab".
const TAB_LOCK_ID = 'tab-lock';

const SITE_RELOCK_MODES = ['tabs-closed', 'each-visit', 'timer', 'browser-lock'];
const SITE_RELOCK_MINUTES = [5, 15, 30, 60];
const MAX_LOCKED_SITES = 100;

function getSiteLockSettings(raw) {
  const s = Object.assign({}, SITE_LOCK_DEFAULTS, raw || {});
  if (!SITE_RELOCK_MODES.includes(s.relockMode)) {
    s.relockMode = SITE_LOCK_DEFAULTS.relockMode;
  }
  if (!SITE_RELOCK_MINUTES.includes(s.relockMinutes)) {
    s.relockMinutes = SITE_LOCK_DEFAULTS.relockMinutes;
  }
  s.includeSubdomains = s.includeSubdomains !== false;
  s.separateUnlock = s.separateUnlock !== false;
  s.browserPages = s.browserPages === true;
  return s;
}

function toHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const url = new URL(raw);
    return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : null;
  } catch (_) {
    return null;
  }
}

// The site lock page carries the blocked URL in its fragment, which a browser
// may hand back percent-encoded.
function decodeHashUrl(raw) {
  if (typeof raw === 'string' && /^[a-z][a-z0-9+.-]*%3A/i.test(raw)) {
    try { return decodeURIComponent(raw); } catch (_) {}
  }
  return raw;
}

// Accepts "bank.com", "www.Bank.com" or a full URL and returns "bank.com".
function normalizeSiteHost(input) {
  if (typeof input !== 'string') return null;
  let value = input.trim();
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'https://' + value;

  const href = toHttpUrl(value);
  if (!href) return null;

  let host = new URL(href).hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  if (!host || host.startsWith('[')) return null;
  if (!host.includes('.') && host !== 'localhost') return null;
  return host;
}

function siteMatchesHost(siteHost, hostname, includeSubdomains) {
  if (!hostname) return false;
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === siteHost || host === 'www.' + siteHost) return true;
  return includeSubdomains && host.endsWith('.' + siteHost);
}

// Returns the most specific locked site covering the URL, or null.
function findLockedSite(sites, url, includeSubdomains) {
  const href = toHttpUrl(url);
  if (!href || !Array.isArray(sites)) return null;
  const hostname = new URL(href).hostname;
  let best = null;
  for (const site of sites) {
    if (siteMatchesHost(site.host, hostname, includeSubdomains) &&
        (!best || site.host.length > best.host.length)) {
      best = site;
    }
  }
  return best;
}

// ── Browser pages ────────────────────────────────
// Pages where someone could remove TouchLock or change security settings.
// They don't load over the network, so the background guards them by watching tabs.

const BROWSER_PAGES_ID = 'browser-pages';
const BROWSER_PAGES_LABEL = 'Browser settings and extensions';
const CHROMIUM_PAGE_SCHEMES = ['chrome:', 'edge:', 'brave:', 'opera:', 'vivaldi:'];
const CHROMIUM_PAGES = ['extensions', 'settings', 'password-manager', 'wallet'];
const FIREFOX_PAGES = ['addons', 'preferences', 'settings', 'logins', 'debugging', 'config'];

function isProtectedBrowserPage(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  let url;
  try { url = new URL(raw); } catch (_) { return false; }
  if (url.protocol === 'about:') return FIREFOX_PAGES.includes(url.pathname.toLowerCase());
  return CHROMIUM_PAGE_SCHEMES.includes(url.protocol) &&
         CHROMIUM_PAGES.includes(url.hostname.toLowerCase());
}

// An address a locked tab may return to: a web page or a protected browser page.
function toLockableUrl(raw) {
  return toHttpUrl(raw) || (isProtectedBrowserPage(raw) ? raw : null);
}

// The lock covering the URL: a locked site, the browser pages entry, or null.
function findLockEntry(sites, url, settings) {
  if (settings.browserPages && isProtectedBrowserPage(url)) {
    return { id: BROWSER_PAGES_ID, host: BROWSER_PAGES_LABEL };
  }
  return findLockedSite(sites, url, settings.includeSubdomains);
}

function buildSiteRegex(host, includeSubdomains) {
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hostPart = includeSubdomains ? `([^/?#@]*\\.)?${escaped}` : `(www\\.)?${escaped}`;
  return `^https?://([^/?#@]*@)?${hostPart}(:[0-9]+)?([/?#].*)?$`;
}

function createSiteEntry(sites, host) {
  const ruleId = sites.reduce((max, s) => Math.max(max, s.ruleId || 0), 0) + 1;
  return { id: crypto.randomUUID(), host, ruleId, addedAt: Date.now() };
}

// ── Idle lock while media plays ──────────────────

const IDLE_TIMEOUT_PRESETS = [60, 300, 900, 1800, 3600];
// chrome.idle rejects detection intervals above 4 hours.
const IDLE_CUSTOM_MAX_MINUTES = 240;

function formatIdleTimeout(seconds) {
  const total = Math.max(1, Math.round((seconds || 300) / 60));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (!hours) return `${mins} min`;
  const h = hours === 1 ? '1 hour' : `${hours} hours`;
  return mins ? `${h} ${mins} min` : h;
}

const IDLE_MEDIA_DEFAULTS = {
  enabled: true,
  scope: 'all',          // 'all' | 'sites' | 'except'
  sites: [],             // hosts that count when scope is 'sites'
  excludedSites: [],     // hosts that never count when scope is 'except'
  includeAudio: false,
  maxMinutes: 240        // 0 = keep waiting while media plays
};

const IDLE_MEDIA_MAX_MINUTES = [0, 60, 120, 240];

function getIdleMediaSettings(raw) {
  const s = Object.assign({}, IDLE_MEDIA_DEFAULTS, raw || {});
  s.enabled = s.enabled !== false;
  if (!['all', 'sites', 'except'].includes(s.scope)) s.scope = IDLE_MEDIA_DEFAULTS.scope;
  s.sites = Array.isArray(s.sites) ? s.sites.filter(h => typeof h === 'string') : [];
  s.excludedSites = Array.isArray(s.excludedSites) ? s.excludedSites.filter(h => typeof h === 'string') : [];
  s.includeAudio = s.includeAudio === true;
  if (!IDLE_MEDIA_MAX_MINUTES.includes(s.maxMinutes)) s.maxMinutes = IDLE_MEDIA_DEFAULTS.maxMinutes;
  return s;
}

function idleMediaCoversHost(settings, hostname) {
  if (settings.scope === 'sites') {
    return settings.sites.some(host => siteMatchesHost(host, hostname, true));
  }
  if (settings.scope === 'except') {
    return !settings.excludedSites.some(host => siteMatchesHost(host, hostname, true));
  }
  return true;
}

// A chosen site's videos count even when embedded on other pages; an excluded
// site's videos never count, and neither does anything playing on its pages.
function idleMediaCoversVideo(settings, pageHost, videoHost) {
  if (settings.scope === 'except') {
    return idleMediaCoversHost(settings, pageHost) && idleMediaCoversHost(settings, videoHost);
  }
  return idleMediaCoversHost(settings, pageHost) || idleMediaCoversHost(settings, videoHost);
}

// ── Duress PIN ───────────────────────────────────
// Each erase mode lists the optional permissions it needs. They are requested
// only when the user turns the duress PIN on.

const DURESS_MODES = {
  'history':      ['history'],
  'history-data': ['history', 'browsingData'],
  'everything':   ['browsingData']
};

const DURESS_ALL_PERMISSIONS = ['history', 'browsingData'];

function getDuressConfig(raw) {
  const c = Object.assign({ enabled: false, mode: 'history-data', sites: [] }, raw || {});
  c.enabled = c.enabled === true && typeof c.pinHash === 'string' && typeof c.pinSalt === 'string';
  if (!(c.mode in DURESS_MODES)) c.mode = 'history-data';
  c.sites = Array.isArray(c.sites) ? c.sites.filter(h => typeof h === 'string') : [];
  return c;
}

// What an unlock covers under the current re-lock setting.
function describeUnlockScope(settings) {
  switch (settings.relockMode) {
    case 'each-visit':   return 'Unlocked in this tab only';
    case 'timer':        return `Unlocked in all tabs for ${settings.relockMinutes} min`;
    case 'browser-lock': return 'Unlocked in all tabs until the browser locks';
    default:             return 'Unlocked in all tabs until you close them';
  }
}

function describeSiteMatch(host, includeSubdomains) {
  return includeSubdomains
    ? `Locks ${host} and all its subdomains, like www.${host} and login.${host}`
    : `Locks only ${host} and www.${host} (subdomains like login.${host} stay open)`;
}
