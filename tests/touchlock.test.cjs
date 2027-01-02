// Run with node --test. Browser APIs and hardware prompts are simulated.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const noop = () => {};
const event = { addListener: noop };
const lock = 'chrome-extension://test/src/pages/lock.html';
const siteLock = 'chrome-extension://test/src/pages/site-lock.html';
const page = 'https://example.org/form#draft';
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(build, data = {}) {
  const local = {
    get: async () => structuredClone(data),
    set: async values => Object.assign(data, structuredClone(values)),
    remove: async keys => [keys].flat().forEach(k => delete data[k])
  };
  const tab = { id: 1, windowId: 2, url: page };
  const removed = [];
  const tabs = {
    get: async () => ({ ...tab }), query: async () => [{ ...tab }],
    update: async (_, props) => Object.assign(tab, props),
    remove: async id => removed.push(id), sendMessage: async () => {},
    create: async () => {}, onUpdated: event, onRemoved: event, onCreated: event, onActivated: event
  };
  const runtime = {
    id: 'test', getURL: path => `chrome-extension://test/${path}`,
    getManifest: () => ({ version: 'test' }), getPlatformInfo: async () => ({ os: 'mac' }),
    setUninstallURL: async url => { runtime.feedback = new URL(url).searchParams; },
    sendMessage: async () => {}, onInstalled: event, onStartup: event, onMessage: event
  };
  const chrome = {
    runtime, tabs, storage: { local, onChanged: event }, action: {},
    alarms: { get: noop, create: noop, clear: noop, onAlarm: event },
    idle: { onStateChanged: event }
  };
  const c = vm.createContext({
    chrome, URL, URLSearchParams, TextEncoder, crypto: webcrypto, atob, btoa, AbortController,
    navigator: { userAgent: build === 'firefox' ? 'Firefox/150' : 'Chrome/140', credentials: {} },
    location: { hostname: 'test', replace: noop }, telemetryTrack: noop, telemetryBiometricFailure: noop,
    setTimeout: fn => queueMicrotask(fn), clearTimeout: noop
  });
  function load(name) {
    const path = join(__dirname, '..', build, 'src/scripts', name + '.js');
    return vm.runInContext(readFileSync(path, 'utf8'), c, { filename: path });
  }
  function background() {
    ['site-lock-shared', 'bio-policy', 'site-lock-bg', 'background'].forEach(load);
  }
  return { c, tabs, tab, removed, data, runtime, load, background };
}

function mockPage(c) {
  const elements = {};
  function element(id) {
    const classes = new Set(id === 'interval-field' ? ['hidden'] : []);
    return elements[id] ??= {
      value: '', dataset: {}, style: {}, previousElementSibling: { style: {} },
      classList: {
        add: name => classes.add(name), remove: name => classes.delete(name),
        toggle: noop, contains: name => classes.has(name)
      },
      appendChild: noop, focus: noop, add: noop, querySelector: () => null,
      addEventListener(type, fn) { this[type] = fn; }
    };
  }
  c.document = {
    body: element('body'), getElementById: element, createElement: () => ({}),
    querySelectorAll: s => s === '.mode-choice' ? [element('choice')] : [],
    visibilityState: 'visible', hasFocus: () => true, addEventListener: noop
  };
  c.window = { addEventListener: noop };
  c.Option = class {};
  return element;
}

for (const build of ['chrome', 'firefox']) {
  test(`${build}: settings theme defaults to dark, persists and follows changes across pages`, async () => {
    const { c, data, load } = fixture(build);
    const el = mockPage(c);
    const button = el('btn-theme');
    button.setAttribute = (key, value) => { button[key] = value; };
    c.document.documentElement = el('html');
    c.document.addEventListener = (type, fn) => { c.document[type] = fn; };
    let changed;
    c.chrome.storage.onChanged = { addListener: fn => { changed = fn; } };
    load('settings-theme');
    c.document.DOMContentLoaded();
    await tick();
    assert.equal(el('html').dataset.theme, 'dark');
    assert.equal(button['aria-label'], 'Switch to light mode');
    button.click();
    assert.equal(data.settingsTheme, 'light');
    assert.equal(button['aria-label'], 'Switch to dark mode');

    const subpage = fixture(build, data);
    subpage.c.document = { documentElement: { dataset: {} }, addEventListener: noop };
    subpage.load('settings-theme');
    await tick();
    assert.equal(subpage.c.document.documentElement.dataset.theme, 'light');
    let transitions = 0;
    c.document.startViewTransition = update => { transitions++; update(); };
    c.matchMedia = () => ({ matches: false });
    button.getBoundingClientRect = () => ({ left: 40, top: 10, width: 42, height: 42 });
    el('html').style.setProperty = (key, value) => { el('html').style[key] = value; };
    button.click();
    assert.equal(el('html').style['--theme-origin'], '61px 31px');
    assert.equal(transitions, 1);
    assert.equal(data.settingsTheme, 'dark');
    c.matchMedia = () => ({ matches: true });
    button.click();
    assert.equal(data.settingsTheme, 'light');
    assert.equal(transitions, 1);
    button.click();
    changed({ settingsTheme: { newValue: 'light' } }, 'local');
    assert.equal(el('html').dataset.theme, 'light');
    changed({ settingsTheme: { oldValue: 'light' } }, 'local');
    assert.equal(el('html').dataset.theme, 'dark');
  });

  test(`${build}: settings overview and search distinguish site verification from biometric PIN checks`, async () => {
    const { c, load } = fixture(build, { pinHash: 'configured', lockOnStartup: false });
    const el = mockPage(c);
    c.IntersectionObserver = class {};
    for (const key of ['pin', 'bio', 'sq', 'lock']) {
      el(`progress-${key}`).querySelector = () => el(`${key}-label`);
    }
    load('site-lock-shared');
    load('settings-common');
    load('options');
    await c.updateProgress();
    assert.equal(el('pin-label').textContent, 'Set');
    assert.equal(el('lock-label').textContent, 'Off');
    c.document.getElementById = () => null;
    load('settings-search');
    const result = c.searchSettings('site verification')[0];
    assert.equal(result.target, '#auth-grace');
    assert.equal(result.where, 'Lock Specific Sites');
    assert.equal(c.searchSettings('periodic PIN')[0].target, '#pin-interval-field');
    const html = readFileSync(join(__dirname, '..', build, 'src/pages/options.html'), 'utf8');
    const sites = html.split('id="section-sites"')[1].split('</section>')[0];
    assert.ok(sites.includes('id="auth-grace"'));
    assert.deepEqual([...sites.matchAll(/<option value="(\d+)"/g)].map(m => m[1]), ['0', '30', '60', '300']);
  });

  test(`${build}: failed holds and restores never delete user tabs`, async () => {
    const { c, tabs, tab, removed, data, background } = fixture(build, { isLocked: true });
    background();
    tabs.update = async () => { throw Error('Navigation rejected'); };
    await c.holdTab(1, page);
    data.isLocked = false;
    tab.url = `${lock}#${page}`;
    await c.releaseLockTabs({ keepPlain: false });
    tab.url = `${lock}#invalid`;
    await c.releaseLockTabs({ keepPlain: false });
    assert.deepEqual(removed, []);
    tab.url = lock;
    await c.releaseLockTabs({ keepPlain: false });
    assert.deepEqual(removed, [1]);
  });

  test(`${build}: a tab drag is retried and the full URL restored`, async () => {
    const { c, tabs, tab, data, background } = fixture(build, { isLocked: true });
    background();
    const update = tabs.update;
    let calls = 0;
    tabs.update = async (...args) => {
      if (!calls++) throw Error('Tabs cannot be edited right now');
      return update(...args);
    };
    await c.holdTab(1, page);
    assert.equal(tab.url, `${lock}#${page}`);
    data.isLocked = false;
    await c.releaseLockTabs({ keepPlain: false });
    assert.equal(tab.url, page);
  });

  test(`${build}: Lock tab requires committed navigation, cleans up failure`, async () => {
    const { c, tabs, tab, background } = fixture(build, { setupComplete: true });
    background();
    const update = tabs.update;
    for (const failure of [async () => { throw Error('Rejected'); }, async () => tab]) {
      tabs.update = failure;
      assert.equal((await c.lockTab(1)).success, false);
      assert.equal((await c.readTabLocks())[1], undefined);
    }
    tabs.update = update;
    assert.equal((await c.lockTab(1)).success, true);
    assert.equal(tab.url, `${siteLock}#${page}`);
  });

  test(`${build}: restores only fullscreen windows managed by TouchLock`, async () => {
    const { c, background } = fixture(build, { fullscreenLock: true, isLocked: true });
    background();
    const states = { 1: 'normal', 2: 'fullscreen' };
    c.chrome.windows = {
      get: async id => ({ id, state: states[id], focused: true, type: 'normal' }),
      update: async (id, props) => { states[id] = props.state; }
    };
    await c.enterLockFullscreen(1);
    await c.enterLockFullscreen(2);
    assert.equal(states[1], 'fullscreen');
    await c.restoreLockFullscreen();
    assert.deepEqual(states, { 1: 'normal', 2: 'fullscreen' });
  });

  test(`${build}: sleeping tab clears stale overlay on visibility change`, async () => {
    const { c, load } = fixture(build);
    mockPage(c);
    let removed = 0;
    c.document.addEventListener = (name, fn) => { c.document[name] = fn; };
    c.chrome.storage.local.get = (_, cb) => cb({ isLocked: false });
    load('content');
    c.document.querySelectorAll = () => [{ classList: { add: noop }, remove: () => removed++ }];
    c.document.visibilitychange();
    await tick();
    assert.equal(removed, 1);
  });

  test(`${build}: a stuck biometric prompt can restart without overlapping requests`, async () => {
    const { c, load } = fixture(build, { webauthnRegistered: true, webauthnCredentialId: 'AQ==' });
    const el = mockPage(c);
    el('bio-auto-status').querySelector = () => ({});
    let requests = 0, pending = 0;
    c.navigator.credentials.get = ({ signal }) => new Promise((_, reject) => {
      requests++;
      pending++;
      signal.addEventListener('abort', () => { pending--; reject(Error('Cancelled')); });
    });
    load('webauthn-config');
    load('bio-policy');
    load('lock');
    await tick();
    assert.equal(requests, 1);
    el('btn-bio').click();
    el('btn-bio').click();
    await tick();
    assert.equal(requests, 2);
    assert.equal(pending, 1);
  });

  test(`${build}: biometric PIN checks default off and preserve explicit choices`, () => {
    const { c, load } = fixture(build);
    load('bio-policy');
    assert.equal(c.biometricsAllowedUntil({ pinHash: 'configured' }), Infinity);
    assert.equal(c.getPinInterval(0), 0);
    assert.equal(c.getPinInterval(4), 4);
    assert.equal(c.getPinInterval(48), 48);
    const lastPinUnlockAt = Date.now();
    assert.equal(c.biometricsAllowedUntil({ pinHash: 'configured', pinRequiredEvery: 120, lastPinUnlockAt }),
      lastPinUnlockAt + 5 * 86400000);
    assert.equal(c.biometricsAllowedUntil({ pinHash: 'configured', pinRequiredEvery: 48 }), 0);
  });

  test(`${build}: PIN and biometric registration do not finish setup`, async () => {
    const { c, data, load } = fixture(build, { setupComplete: false });
    const el = mockPage(c);
    el('choice').dataset.mode = 'browser';
    el('toggle-startup').checked = true;
    el('idle-timeout').value = '300';
    c.redirectIfLocked = async () => false;
    c.showMsg = noop;
    c.navigator.credentials.create = async ({ publicKey }) => {
      assert.equal(publicKey.rp.id, build === 'firefox' ? 'touchlock.vercel.app' : 'test');
      return { rawId: new Uint8Array([1]) };
    };
    ['webauthn-config', 'bio-policy', 'credentials'].forEach(load);
    c.biometricBlocker = async () => null;
    const choices = [];
    c.Option = class { constructor(label, hours) { choices.push([label, hours]); } };
    await load('setup');
    assert.deepEqual(choices, [['24 hours', 24], ['2 days', 48], ['5 days', 120]]);
    await el('choice').click();
    el('pin1').value = el('pin2').value = '123456';
    await el('pin-save').click();
    assert.equal(data.setupComplete, false);
    const html = readFileSync(join(__dirname, '..', build, 'src/pages/setup.html'), 'utf8');
    const bio = html.split('data-step="bio"')[1].split('</section>')[0];
    assert.ok(bio.includes('id="pin-interval"'));
    assert.ok(el('interval-field').classList.contains('hidden'));
    await el('bio-register').click();
    assert.ok(data.webauthnRegistered);
    assert.equal(data.setupComplete, false);
    assert.equal(el('wizard-progress').textContent, 'Step 2 of 4');
    assert.ok(!el('interval-field').classList.contains('hidden'));
    assert.equal(el('pin-interval').value, '0');
    el('pin-interval').value = '120';
    await el('bio-continue').click();
    assert.equal(data.pinRequiredEvery, 120);
    assert.equal(el('wizard-progress').textContent, 'Step 3 of 4');
    for (let i = 1; i <= 3; i++) {
      el(`sq-select-${i}`).value = String(i);
      el(`sq-answer-${i}`).value = 'example';
    }
    await el('sq-save').click();
    assert.equal(data.pinRequiredEvery, 120);
    assert.equal(data.setupComplete, false);
    await el('lock-finish').click();
    assert.ok(data.setupComplete && data.lockOnStartup);
  });

  test(`${build}: interrupted site-only setup requires authentication and recovery`, async () => {
    const { c, data, load } = fixture(build, { pinHash: 'saved', setupMode: 'sites', setupComplete: false });
    const el = mockPage(c);
    c.redirectIfLocked = async () => false;
    c.showMsg = noop;
    ['webauthn-config', 'bio-policy', 'credentials'].forEach(load);
    c.biometricBlocker = async () => null;
    c.requireAuth = async () => false;
    await load('setup');
    assert.equal(el('wizard-progress').textContent, undefined);
    c.requireAuth = async () => true;
    await load('setup');
    assert.equal(el('wizard-progress').textContent, 'Step 2 of 3');
    el('bio-skip').click();
    assert.equal(el('wizard-progress').textContent, 'Step 3 of 3');
    assert.ok(el('interval-field').classList.contains('hidden'));
    await el('sq-save').click();
    assert.equal(data.setupComplete, false);
    for (let i = 1; i <= 3; i++) {
      el(`sq-select-${i}`).value = String(i);
      el(`sq-answer-${i}`).value = 'example';
    }
    await el('sq-save').click();
    assert.equal(data.setupComplete, true);
    assert.equal(data.lockOnStartup, false);
    assert.equal(data.pinRequiredEvery, undefined);
  });

  test(`${build}: uninstall summary separates unlock types without site addresses`, async () => {
    const { c, runtime, background, tab } = fixture(build, {
      setupComplete: true, installedAt: 86400000, lockedSites: [{ id: 'example.org', host: 'example.org' }]
    });
    background();
    await c.unlockBrowser();
    await tick();
    const sender = { id: runtime.id, url: siteLock, tab };
    const unlock = (siteId, success) => c.handleSiteLockMessage(
      { action: 'unlockSite', siteId }, sender, noop, async () => ({ success })
    );
    await unlock('example.org', false);
    await unlock('example.org', true);
    await c.handleSiteLockMessage({ action: 'unlockSiteBiometric', siteId: 'example.org' }, sender);
    await c.lockTab(tab.id);
    await unlock('tab-lock', true);
    await c.updateUninstallUrl();
    const params = runtime.feedback;
    assert.equal(params.get('unlocks'), '1');
    assert.equal(params.get('siteUnlocks'), '2');
    assert.equal(params.get('tabUnlocks'), '1');
    assert.equal(params.get('setup'), 'complete');
    assert.equal(params.get('installDay'), '1');
    assert.ok(!params.toString().includes('example.org'));
    const html = readFileSync(join(__dirname, '../docs/uninstall.html'), 'utf8');
    mockPage(c);
    c.location.search = '?' + params;
    c.screen = { width: 800, height: 600 };
    vm.runInContext(html.split('<script>')[1].split('</script>')[0], c);
    const details = await c.reportDetails();
    assert.ok(details.includes(`Days installed (UTC): ${Math.floor(Date.now() / 86400000) - 1}`));
    assert.ok(details.includes('Site unlocks: 2'));
    assert.ok(details.includes('Tab unlocks: 1'));
  });
}
