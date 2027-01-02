/* ───────────────────────────────────────────────
   TouchLock – Per-site lock (background)
   Locked sites are redirected to site-lock.html by
   declarativeNetRequest dynamic rules. Unlocking a
   site adds a higher-priority session "allow" rule;
   session rules and grants vanish on browser restart.
   In "each visit" mode an unlock covers one tab only
   (a tab-scoped allow rule), and a reload, reported
   by the content script, locks that tab again.
   tabs.onUpdated catches navigations the rules can't
   see (back/forward cache, view-source:) and guards
   browser pages, which never hit the network.
   "Lock this tab" locks one tab, whatever site it
   shows, until it's unlocked or closed. Nothing is
   saved to the locked sites list.
   ─────────────────────────────────────────────── */

const SITE_LOCK_URL     = chrome.runtime.getURL('src/pages/site-lock.html');
const EXTENSION_ORIGIN  = chrome.runtime.getURL('');
const SITE_RELOCK_ALARM = 'site-relock:';
const ALLOW_RULE_OFFSET = 100000;
const TAB_ALLOW_RULE_OFFSET = 200000;
const TAB_LOCK_RULE_OFFSET = 300000;
const BROWSER_LOCK_RULE_ID = 1000000;
const LOCK_PAGE_URL = chrome.runtime.getURL('src/pages/lock.html');
const GRANT_GRACE_MS    = 5000;
// Browser pages can't report reloads, so a page that starts loading again counts as one.
// Loads this soon after unlocking are the tab arriving at the page, not a reload.
const RELOAD_GRACE_MS   = 2000;
// Firefox won't let extensions reopen its about: pages, so after unlocking one
// the user has this long to open it again from the menu.
const BROWSER_PAGES_PASS_MS = 60000;

const dnr = chrome.declarativeNetRequest || null;
let memoryGrants = {};
let memoryTabGrants = {};
let memoryTabLocks = {};
let memoryBrowserPagesPass = 0;

// ── Grants (which sites are unlocked right now) ──

async function readGrants() {
  if (chrome.storage.session) {
    const { siteGrants } = await chrome.storage.session.get('siteGrants');
    return siteGrants || {};
  }
  return { ...memoryGrants };
}

async function writeGrants(grants) {
  if (chrome.storage.session) {
    await chrome.storage.session.set({ siteGrants: grants });
  } else {
    memoryGrants = grants;
  }
}

// Tab grants ("each visit" mode): tabId → { siteId, at }.
async function readTabGrants() {
  if (chrome.storage.session) {
    const { siteTabGrants } = await chrome.storage.session.get('siteTabGrants');
    return siteTabGrants || {};
  }
  return { ...memoryTabGrants };
}

async function writeTabGrants(tabGrants) {
  if (chrome.storage.session) {
    await chrome.storage.session.set({ siteTabGrants: tabGrants });
  } else {
    memoryTabGrants = tabGrants;
  }
}

// Tab grants change from several listeners at once, so changes run one at a time.
// mutate edits the map in place and returns true if it changed anything.
let tabGrantChain = Promise.resolve();

function updateTabGrants(mutate) {
  const run = tabGrantChain.then(async () => {
    const tabGrants = await readTabGrants();
    const changed = mutate(tabGrants) === true;
    if (changed) await writeTabGrants(tabGrants);
    return changed;
  });
  tabGrantChain = run.catch(() => false);
  return run;
}

function dropTabGrant(tabId) {
  return updateTabGrants((tabGrants) => {
    if (!(tabId in tabGrants)) return false;
    delete tabGrants[tabId];
    return true;
  });
}

// Locked tabs ("Lock this tab"): tabId → { at }.
async function readTabLocks() {
  if (chrome.storage.session) {
    const { tabLocks } = await chrome.storage.session.get('tabLocks');
    return tabLocks || {};
  }
  return { ...memoryTabLocks };
}

let tabLockChain = Promise.resolve();

function updateTabLocks(mutate) {
  const run = tabLockChain.then(async () => {
    const tabLocks = await readTabLocks();
    const changed = mutate(tabLocks) === true;
    if (changed) {
      if (chrome.storage.session) await chrome.storage.session.set({ tabLocks });
      else memoryTabLocks = tabLocks;
    }
    return changed;
  });
  tabLockChain = run.catch(() => false);
  return run;
}

function dropTabLock(tabId) {
  return updateTabLocks((tabLocks) => {
    if (!(tabId in tabLocks)) return false;
    delete tabLocks[tabId];
    return true;
  });
}

async function readBrowserPagesPass() {
  if (chrome.storage.session) {
    const { browserPagesPassUntil } = await chrome.storage.session.get('browserPagesPassUntil');
    return browserPagesPassUntil || 0;
  }
  return memoryBrowserPagesPass;
}

async function writeBrowserPagesPass(until) {
  if (chrome.storage.session) {
    await chrome.storage.session.set({ browserPagesPassUntil: until });
  } else {
    memoryBrowserPagesPass = until;
  }
}

function isGrantActive(grant, now = Date.now()) {
  return !!grant && (!grant.expiresAt || grant.expiresAt > now);
}

async function getSiteLockContext() {
  const { lockedSites, siteLockSettings, setupComplete, isLocked } =
    await chrome.storage.local.get(['lockedSites', 'siteLockSettings', 'setupComplete', 'isLocked']);
  return {
    enabled: setupComplete === true,
    browserLocked: isLocked === true,
    sites: Array.isArray(lockedSites) ? lockedSites : [],
    settings: getSiteLockSettings(siteLockSettings),
    grants: await readGrants(),
    tabGrants: await readTabGrants(),
    tabLocks: await readTabLocks(),
    browserPagesPassUntil: await readBrowserPagesPass()
  };
}

function isEachVisit(ctx) {
  return ctx.settings.relockMode === 'each-visit';
}

// IDs of everything that can be locked: each site, plus browser pages when turned on.
function lockEntryIds(ctx) {
  const ids = ctx.sites.map(s => s.id);
  if (ctx.settings.browserPages) ids.push(BROWSER_PAGES_ID);
  return ids;
}

function lockEntryFor(ctx, url) {
  return ctx.enabled ? findLockEntry(ctx.sites, url, ctx.settings) : null;
}

function isUnlockedIn(ctx, entryId, tabId, now = Date.now()) {
  if (entryId === BROWSER_PAGES_ID && ctx.browserPagesPassUntil > now) return true;
  if (isEachVisit(ctx)) {
    const grant = tabId != null ? ctx.tabGrants[tabId] : null;
    return !!grant && grant.siteId === entryId;
  }
  return isGrantActive(ctx.grants[entryId], now);
}

function lockedSiteFor(ctx, url, tabId) {
  const entry = lockEntryFor(ctx, url);
  return entry && !isUnlockedIn(ctx, entry.id, tabId) ? entry : null;
}

// Matches one specific entry, even where a more specific locked site also covers the URL.
function entryCoversUrl(ctx, entryId, url) {
  if (entryId === BROWSER_PAGES_ID) return ctx.settings.browserPages && isProtectedBrowserPage(url);
  const site = ctx.sites.find(s => s.id === entryId);
  return !!site && !!findLockedSite([site], url, ctx.settings.includeSubdomains);
}

function stripViewSource(url) {
  return typeof url === 'string' && url.startsWith('view-source:') ? url.slice(12) : url;
}

function waitingReturnUrl(tabUrl) {
  if (!tabUrl || !tabUrl.startsWith(SITE_LOCK_URL)) return null;
  const i = tabUrl.indexOf('#');
  return i === -1 ? null : toLockableUrl(decodeHashUrl(tabUrl.slice(i + 1)));
}

function isFromExtensionPage(sender) {
  return !!sender && sender.id === chrome.runtime.id &&
         typeof sender.url === 'string' && sender.url.startsWith(EXTENSION_ORIGIN);
}

function isFromSiteLockPage(sender) {
  return isFromExtensionPage(sender) && sender.url.startsWith(SITE_LOCK_URL);
}

function isFromTopFrameContentScript(sender) {
  return !!sender && sender.id === chrome.runtime.id && !!sender.tab && sender.frameId === 0;
}

// ── declarativeNetRequest rules ─────────────────

function siteRuleCondition(site, includeSubdomains) {
  return {
    regexFilter: buildSiteRegex(site.host, includeSubdomains),
    isUrlFilterCaseSensitive: false,
    resourceTypes: ['main_frame']
  };
}

function allowRule(id, site, includeSubdomains, tabId) {
  const condition = siteRuleCondition(site, includeSubdomains);
  if (tabId !== undefined) condition.tabIds = [tabId];
  return { id, priority: 2, action: { type: 'allow' }, condition };
}

let ruleSync = Promise.resolve();

function syncSiteRules() {
  ruleSync = ruleSync
    .then(applySiteRules)
    .catch((err) => {
      console.warn('[TouchLock] site rule sync failed:', err);
      telemetryCaptureError(err, { area: 'site-rules' });
    });
  return ruleSync;
}

async function applySiteRules() {
  if (!dnr) return;
  const ctx = await getSiteLockContext();
  const sites = ctx.enabled ? ctx.sites : [];
  const now = Date.now();
  const sub = ctx.settings.includeSubdomains;

  const dynamicRules = sites.map(site => ({
    id: site.ruleId,
    priority: 1,
    action: { type: 'redirect', redirect: { regexSubstitution: `${SITE_LOCK_URL}#\\0` } },
    condition: siteRuleCondition(site, sub)
  }));

  const sessionRules = isEachVisit(ctx) ? [] : sites
    .filter(site => isGrantActive(ctx.grants[site.id], now))
    .map(site => allowRule(ALLOW_RULE_OFFSET + site.ruleId, site, sub));

  const tabSites = !isEachVisit(ctx) ? [] : Object.entries(ctx.tabGrants)
    .map(([tabId, grant]) => [Number(tabId), sites.find(s => s.id === grant.siteId)])
    .filter(([, site]) => site);

  const [oldDynamic, oldSession] = await Promise.all([
    dnr.getDynamicRules(),
    dnr.getSessionRules()
  ]);

  await dnr.updateSessionRules({
    removeRuleIds: oldSession.map(r => r.id).filter(id => id !== BROWSER_LOCK_RULE_ID),
    addRules: sessionRules
  });

  // A locked tab is sent to the lock page whatever site it opens, ahead of any site unlock.
  const lockedTabIds = ctx.enabled ? Object.keys(ctx.tabLocks).map(Number) : [];
  if (lockedTabIds.length) {
    await dnr.updateSessionRules({
      addRules: lockedTabIds.map((tabId, i) => ({
        id: TAB_LOCK_RULE_OFFSET + i,
        priority: 3,
        action: { type: 'redirect', redirect: { regexSubstitution: `${SITE_LOCK_URL}#\\0` } },
        condition: { regexFilter: '^https?://.*$', resourceTypes: ['main_frame'], tabIds: [tabId] }
      }))
    });
  }

  if (tabSites.length) {
    try {
      await dnr.updateSessionRules({
        addRules: tabSites.map(([tabId, site], i) => allowRule(TAB_ALLOW_RULE_OFFSET + i, site, sub, tabId))
      });
    } catch (_) {
      // Without tab-scoped rules, unlock the whole site rather than trap the tab on the lock page.
      const unique = [...new Map(tabSites.map(([, site]) => [site.id, site])).values()];
      await dnr.updateSessionRules({
        addRules: unique.map(site => allowRule(ALLOW_RULE_OFFSET + site.ruleId, site, sub))
      });
    }
  }

  await dnr.updateDynamicRules({
    removeRuleIds: oldDynamic.map(r => r.id),
    addRules: dynamicRules
  });
}

// While the browser is locked, every web page load is sent to the lock screen,
// which keeps the address in its fragment and returns there on unlock. This
// outranks the site-lock allow rules.
function setBrowserLockRule(locked) {
  if (!dnr) return Promise.resolve();
  ruleSync = ruleSync
    .then(() => dnr.updateSessionRules({
      removeRuleIds: [BROWSER_LOCK_RULE_ID],
      addRules: locked ? [{
        id: BROWSER_LOCK_RULE_ID,
        priority: 10,
        action: { type: 'redirect', redirect: { regexSubstitution: `${LOCK_PAGE_URL}#\\0` } },
        condition: { regexFilter: '^https?://.*$', resourceTypes: ['main_frame'] }
      }] : []
    }))
    .catch((err) => {
      console.warn('[TouchLock] browser lock rule failed:', err);
      telemetryCaptureError(err, { area: 'browser-lock-rule' });
    });
  return ruleSync;
}

// ── Tabs ────────────────────────────────────────
// editTab (background.js) retries edits Chrome refuses while a tab is being dragged.

async function enforceSiteLockOnTab(tabId, url, ctx) {
  const target = stripViewSource(url);
  // While the browser is locked, the background holds browser pages itself.
  if (ctx.browserLocked && !toHttpUrl(target)) return;
  const tabLocked = ctx.enabled && tabId in ctx.tabLocks && !!toLockableUrl(target);
  if (!tabLocked && !lockedSiteFor(ctx, target, tabId)) return;
  try {
    await editTab(() => chrome.tabs.update(tabId, { url: `${SITE_LOCK_URL}#${target}` }));
  } catch (_) {}
}

async function relockOpenTabs() {
  const ctx = await getSiteLockContext();
  if (!ctx.enabled || !lockEntryIds(ctx).length) return;
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.url) await enforceSiteLockOnTab(tab.id, tab.url, ctx);
  }
}

async function releaseUnlockedWaitingTabs(exceptTabId) {
  const ctx = await getSiteLockContext();
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id === exceptTabId || tab.id in ctx.tabLocks) continue;
    const returnUrl = waitingReturnUrl(tab.url);
    if (!returnUrl || lockedSiteFor(ctx, returnUrl, tab.id)) continue;
    try { await chrome.tabs.update(tab.id, { url: returnUrl }); } catch (_) {}
  }
}

// "Each visit": leaving the unlocked site (or opening another locked one) ends the tab's unlock.
async function dropTabGrantIfLeft(ctx, tabId, url) {
  const grant = ctx.tabGrants[tabId];
  if (!grant) return false;
  const target = waitingReturnUrl(url) || stripViewSource(url);
  if (entryCoversUrl(ctx, grant.siteId, target)) return false;
  const changed = await dropTabGrant(tabId);
  if (changed) await syncSiteRules();
  return changed;
}

async function relockTab(tabId, url) {
  if (await dropTabGrant(tabId)) await syncSiteRules();
  try {
    await editTab(() => chrome.tabs.update(tabId, { url: `${SITE_LOCK_URL}#${url}` }));
  } catch (_) {}
}

// ── Unlock / re-lock ────────────────────────────

async function grantSites(siteIds) {
  const ctx = await getSiteLockContext();
  const ids = lockEntryIds(ctx);
  const now = Date.now();
  const grants = { ...ctx.grants };

  for (const id of siteIds) {
    if (!ids.includes(id)) continue;
    const expiresAt = ctx.settings.relockMode === 'timer'
      ? now + ctx.settings.relockMinutes * 60 * 1000
      : null;
    grants[id] = { at: now, expiresAt };
    if (expiresAt) chrome.alarms.create(SITE_RELOCK_ALARM + id, { when: expiresAt });
  }

  await writeGrants(grants);
  await syncSiteRules();
  schedulePrune(GRANT_GRACE_MS + 500);
}

async function grantTabs(entries) {
  if (!entries.length) return;
  const now = Date.now();
  await updateTabGrants((tabGrants) => {
    for (const [tabId, siteId] of entries) tabGrants[tabId] = { siteId, at: now };
    return true;
  });
  await syncSiteRules();
}

// Pass null to re-lock every site.
async function revokeSites(siteIds, { relockTabs }) {
  const grants = await readGrants();
  const ids = siteIds || Object.keys(grants);
  for (const id of ids) {
    delete grants[id];
    chrome.alarms.clear(SITE_RELOCK_ALARM + id);
  }
  await writeGrants(grants);
  await updateTabGrants((tabGrants) => {
    let changed = false;
    for (const [tabId, grant] of Object.entries(tabGrants)) {
      if (siteIds && !siteIds.includes(grant.siteId)) continue;
      delete tabGrants[tabId];
      changed = true;
    }
    return changed;
  });
  if (!siteIds || siteIds.includes(BROWSER_PAGES_ID)) await writeBrowserPagesPass(0);
  await syncSiteRules();
  if (relockTabs) await relockOpenTabs();
}

// Locks one tab ("Lock this tab") and shows the lock page in it.
async function lockTab(tabId) {
  const ctx = await getSiteLockContext();
  if (!ctx.enabled || ctx.browserLocked) return { success: false, error: 'Set up a PIN or biometrics first.' };
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (_) { return { success: false, error: 'Tab not found.' }; }
  const url = toLockableUrl(stripViewSource(tab.url || ''));
  if (!url) return { success: false, error: 'This page can\'t be locked.' };

  await updateTabLocks((tabLocks) => {
    tabLocks[tabId] = { at: Date.now() };
    return true;
  });
  try {
    await syncSiteRules();
    await editTab(() => chrome.tabs.update(tabId, { url: `${SITE_LOCK_URL}#${url}` }));
    // tabs.update can resolve before navigation commits (e.g. an unsaved-work prompt).
    for (let attempt = 0; attempt < 20; attempt++) {
      const current = await chrome.tabs.get(tabId);
      if (waitingReturnUrl(current.url) && !current.pendingUrl) {
        if (await dropTabGrant(tabId)) await syncSiteRules();
        return { success: true };
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  } catch (_) { /* Navigation was rejected or the tab was closed. */ }
  if (!(tabId in ctx.tabLocks) && await dropTabLock(tabId)) await syncSiteRules();
  return { success: false, error: 'Could not confirm the tab locked. Check the tab and try again.' };
}

async function lockActiveTab() {
  const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!win) return { success: false };
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  return tab ? lockTab(tab.id) : { success: false };
}

// Unlocks a saved site from the settings page, where there's no lock page tab.
// In "each visit" mode only the tabs waiting on the site open.
async function unlockSiteEverywhere(siteId) {
  const ctx = await getSiteLockContext();
  if (!ctx.enabled || !lockEntryIds(ctx).includes(siteId)) return { success: false };
  if (isEachVisit(ctx)) {
    const tabs = await chrome.tabs.query({});
    await grantTabs(tabs
      .filter(tab => !(tab.id in ctx.tabLocks))
      .map(tab => [tab.id, lockEntryFor(ctx, waitingReturnUrl(tab.url))])
      .filter(([, entry]) => entry && entry.id === siteId)
      .map(([tabId]) => [tabId, siteId]));
  } else {
    await grantSites([siteId]);
  }
  await releaseUnlockedWaitingTabs();
  return { success: true };
}

async function unlockSite(siteId, tabId) {
  if (siteId === TAB_LOCK_ID) {
    if (await dropTabLock(tabId)) await syncSiteRules();
    // One unlock is enough: a saved locked site the tab was showing opens too.
    let tab = null;
    try { tab = await chrome.tabs.get(tabId); } catch (_) {}
    const entry = tab && lockEntryFor(await getSiteLockContext(), waitingReturnUrl(tab.url));
    if (entry) await unlockSite(entry.id, tabId);
    return;
  }
  const ctx = await getSiteLockContext();
  if (isEachVisit(ctx)) {
    // Only this tab opens; other tabs on the site keep asking.
    if (tabId != null && lockEntryIds(ctx).includes(siteId)) await grantTabs([[tabId, siteId]]);
    return;
  }
  await grantSites([siteId]);
  await releaseUnlockedWaitingTabs(tabId);
}

async function onBrowserLocking() {
  await revokeSites(null, { relockTabs: true });
}

async function onBrowserUnlocked() {
  const ctx = await getSiteLockContext();
  const ids = lockEntryIds(ctx);
  if (!ctx.enabled || ctx.settings.separateUnlock || !ids.length) return;
  if (isEachVisit(ctx)) {
    // Opens the tabs that were waiting; later visits ask again.
    const tabs = await chrome.tabs.query({});
    await grantTabs(tabs
      .map(tab => [tab.id, lockEntryFor(ctx, waitingReturnUrl(tab.url))])
      .filter(([, entry]) => entry)
      .map(([tabId, entry]) => [tabId, entry.id]));
  } else {
    await grantSites(ids);
  }
  await releaseUnlockedWaitingTabs();
}

// "When I leave or close all its tabs": drop grants for sites with no open tab.
let pruneTimer = null;

function schedulePrune(delay = 1000) {
  clearTimeout(pruneTimer);
  pruneTimer = setTimeout(pruneLeftSites, delay);
}

async function pruneLeftSites() {
  const ctx = await getSiteLockContext();
  if (ctx.settings.relockMode !== 'tabs-closed') return;

  const now = Date.now();
  const ids = Object.keys(ctx.grants).filter(id => now - ctx.grants[id].at > GRANT_GRACE_MS);
  if (!ids.length) return;

  const tabs = await chrome.tabs.query({});
  const urls = tabs
    .flatMap(t => [t.url, t.pendingUrl, waitingReturnUrl(t.url)])
    .filter(Boolean)
    .map(stripViewSource);

  const left = ids.filter(id => !urls.some(u => entryCoversUrl(ctx, id, u)));
  if (left.length) await revokeSites(left, { relockTabs: false });
}

// Keeps grants consistent with the current settings and site list. Switching
// into or out of "each visit" carries unlocks over instead of locking open tabs.
async function normalizeGrants(ctx) {
  const now = Date.now();
  const ids = ctx.enabled ? lockEntryIds(ctx) : [];
  const grants = {};
  const tabGrants = {};

  if (isEachVisit(ctx)) {
    for (const tab of await chrome.tabs.query({})) {
      const kept = ctx.tabGrants[tab.id];
      const entry = lockEntryFor(ctx, stripViewSource(tab.url || ''));
      if (kept && ids.includes(kept.siteId)) {
        tabGrants[tab.id] = kept;
      } else if (entry && isGrantActive(ctx.grants[entry.id], now)) {
        tabGrants[tab.id] = { siteId: entry.id, at: now };
      }
    }
  } else {
    const source = { ...ctx.grants };
    for (const grant of Object.values(ctx.tabGrants)) {
      if (!source[grant.siteId]) source[grant.siteId] = { at: grant.at };
    }
    for (const [id, grant] of Object.entries(source)) {
      if (!ids.includes(id)) continue;
      if (ctx.settings.relockMode === 'timer') {
        const expiresAt = grant.at + ctx.settings.relockMinutes * 60 * 1000;
        if (expiresAt <= now) continue;
        grants[id] = { ...grant, expiresAt };
        chrome.alarms.create(SITE_RELOCK_ALARM + id, { when: expiresAt });
      } else {
        grants[id] = { ...grant, expiresAt: null };
      }
    }
  }

  for (const id of Object.keys(ctx.grants)) {
    if (!grants[id] || !grants[id].expiresAt) chrome.alarms.clear(SITE_RELOCK_ALARM + id);
  }
  await writeGrants(grants);
  await updateTabGrants((current) => {
    for (const tabId of Object.keys(current)) delete current[tabId];
    Object.assign(current, tabGrants);
    return true;
  });
  if (!ctx.settings.browserPages) await writeBrowserPagesPass(0);
}

async function reconcileSiteLocks() {
  await normalizeGrants(await getSiteLockContext());
  await syncSiteRules();
  await relockOpenTabs();
  await releaseUnlockedWaitingTabs();
  schedulePrune();
}

// ── Messages from extension pages ───────────────

// Returns a response object, or undefined if the action isn't a site-lock action.
// checkUnlockPin also accepts the duress PIN; checkPin (settings changes) doesn't.
async function handleSiteLockMessage(msg, sender, checkPin, checkUnlockPin) {
  switch (msg.action) {
    case 'checkPin':
      if (!isFromExtensionPage(sender)) return { success: false, error: 'Not allowed.' };
      return checkPin(msg.pin);

    case 'unlockSite': {
      if (!isFromSiteLockPage(sender)) return { success: false, error: 'Not allowed.' };
      const result = await checkUnlockPin(msg.pin);
      telemetryTrack(result.success ? 'site_unlocked' : 'unlock_failed', { method: 'pin', target: 'site' });
      if (result.success) {
        await unlockSite(msg.siteId, sender.tab && sender.tab.id);
        await countUnlock(msg.siteId === TAB_LOCK_ID ? 'tabUnlockCount' : 'siteUnlockCount');
      }
      return result;
    }

    case 'unlockSiteBiometric':
      if (!isFromSiteLockPage(sender)) return { success: false, error: 'Not allowed.' };
      if (!(await biometricAllowedNow())) {
        telemetryTrack('biometric_blocked', { reason: 'pin_required', target: 'site' });
        return { success: false, pinRequired: true, error: 'Enter your PIN to unlock.' };
      }
      telemetryTrack('site_unlocked', { method: 'biometric', target: 'site' });
      await markAuthenticated();
      await unlockSite(msg.siteId, sender.tab && sender.tab.id);
      await countUnlock(msg.siteId === TAB_LOCK_ID ? 'tabUnlockCount' : 'siteUnlockCount');
      return { success: true };

    // The site lock page couldn't reopen a browser page it just unlocked (Firefox).
    case 'allowBrowserPagesBriefly': {
      if (!isFromSiteLockPage(sender) || !sender.tab) return { success: false };
      const ctx = await getSiteLockContext();
      if (!ctx.settings.browserPages || !isUnlockedIn(ctx, BROWSER_PAGES_ID, sender.tab.id)) {
        return { success: false };
      }
      await writeBrowserPagesPass(Date.now() + BROWSER_PAGES_PASS_MS);
      return { success: true };
    }

    case 'relockSite':
      if (!isFromExtensionPage(sender)) return { success: false, error: 'Not allowed.' };
      await revokeSites([msg.siteId], { relockTabs: true });
      return { success: true };

    // The settings page confirms the PIN or fingerprint itself before sending this.
    case 'unlockSiteFromSettings': {
      if (!isFromExtensionPage(sender) || isFromSiteLockPage(sender)) return { success: false, error: 'Not allowed.' };
      const result = await unlockSiteEverywhere(msg.siteId);
      if (result.success) {
        await countUnlock('siteUnlockCount');
        telemetryTrack('site_unlocked', { method: 'settings', target: 'site' });
      }
      return result;
    }

    // From the popup. Asks for the PIN unless it was entered within "Don't ask again for…".
    case 'removeLockedSite': {
      if (!isFromExtensionPage(sender) || isFromSiteLockPage(sender)) return { success: false, error: 'Not allowed.' };
      const { pinHash, webauthnRegistered, lockedSites } =
        await chrome.storage.local.get(['pinHash', 'webauthnRegistered', 'lockedSites']);
      if (typeof msg.pin === 'string') {
        const result = await checkPin(msg.pin);
        if (!result.success) return result;
      } else if ((pinHash || webauthnRegistered) && !(await recentAuthCovers())) {
        // Only the settings page can ask for a fingerprint.
        return pinHash ? { success: false, pinRequired: true } : { success: false, openSettings: true };
      }
      const sites = Array.isArray(lockedSites) ? lockedSites : [];
      await chrome.storage.local.set({ lockedSites: sites.filter(s => s.id !== msg.siteId) });
      telemetryTrack('site_lock_removed', { from: 'popup' });
      return { success: true };
    }

    case 'lockTab': {
      if (!isFromExtensionPage(sender) || typeof msg.tabId !== 'number') return { success: false, error: 'Not allowed.' };
      const result = await lockTab(msg.tabId);
      if (result.success) telemetryTrack('tab_locked', { from: 'popup' });
      return result;
    }

    case 'getTabLock': {
      if (!isFromSiteLockPage(sender) || !sender.tab) return { locked: false };
      const ctx = await getSiteLockContext();
      return { locked: ctx.enabled && sender.tab.id in ctx.tabLocks };
    }

    // With a tabId, only unlocks that apply to that tab are returned.
    case 'getSiteGrants': {
      if (!isFromExtensionPage(sender)) return { grants: {} };
      const ctx = await getSiteLockContext();
      const now = Date.now();
      const active = {};
      if (isEachVisit(ctx)) {
        for (const [tabId, grant] of Object.entries(ctx.tabGrants)) {
          if (msg.tabId == null || Number(tabId) === msg.tabId) active[grant.siteId] = grant;
        }
      } else {
        for (const [id, grant] of Object.entries(ctx.grants)) {
          if (isGrantActive(grant, now)) active[id] = grant;
        }
      }
      if (ctx.browserPagesPassUntil > now) active[BROWSER_PAGES_ID] = { at: now };
      return { grants: active };
    }

    // Sent by the content script when a page was reloaded.
    case 'siteReloaded': {
      if (!isFromTopFrameContentScript(sender)) return { locked: false };
      const ctx = await getSiteLockContext();
      const url = toHttpUrl(sender.url);
      if (!isEachVisit(ctx) || ctx.browserLocked || !url || !lockEntryFor(ctx, url)) return { locked: false };
      await relockTab(sender.tab.id, url);
      return { locked: true };
    }

    default:
      return undefined;
  }
}

// ── Listeners ───────────────────────────────────

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.lockedSites || changes.siteLockSettings || changes.setupComplete) {
    reconcileSiteLocks();
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm.name.startsWith(SITE_RELOCK_ALARM)) return;
  revokeSites([alarm.name.slice(SITE_RELOCK_ALARM.length)], { relockTabs: true });
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    let ctx = await getSiteLockContext();
    if (await dropTabGrantIfLeft(ctx, tabId, changeInfo.url)) ctx = await getSiteLockContext();
    await enforceSiteLockOnTab(tabId, changeInfo.url, ctx);
    schedulePrune();
    return;
  }

  if (changeInfo.status !== 'loading' || !isProtectedBrowserPage(tab.url)) return;
  const ctx = await getSiteLockContext();
  const grant = ctx.tabGrants[tabId];
  if (!isEachVisit(ctx) || ctx.browserLocked || !grant || Date.now() - grant.at < RELOAD_GRACE_MS) return;
  if (lockEntryFor(ctx, tab.url)) await relockTab(tabId, tab.url);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const grantDropped = await dropTabGrant(tabId);
  const lockDropped = await dropTabLock(tabId);
  if (grantDropped || lockDropped) syncSiteRules();
  schedulePrune();
});
