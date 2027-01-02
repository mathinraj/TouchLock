/* ───────────────────────────────────────────────
   TouchLock – Settings search
   Every searchable setting, on this page and the
   sub-pages, with the element it should land on.
   ─────────────────────────────────────────────── */

const SETTINGS_INDEX = [
  { title: 'Change your PIN', where: 'PIN Lock', target: '#pin1',
    keywords: 'pin password code digits set change new strength' },
  { title: 'Unlock as soon as the PIN is typed', where: 'PIN Lock', target: '#toggle-auto-unlock',
    keywords: 'auto unlock automatic submit enter press without enter instant quick' },
  { title: "Don't ask for the PIN again for a while", where: 'PIN Lock', target: '#auth-grace',
    keywords: 'grace recently entered confirm again ask skip seconds minutes remember password prompt' },
  { title: 'Fingerprint unlock (Touch ID, Windows Hello)', where: 'Biometrics', target: '#section-bio',
    keywords: 'biometric fingerprint touch id windows hello face register remove' },
  { title: 'Periodic PIN checks', where: 'Biometrics', target: '#pin-interval-field', pro: true,
    keywords: 'interval hours days require pin required expire fingerprint stops' },
  { title: 'Security questions', where: 'Recovery', target: '#section-sq',
    keywords: 'recovery forgot pin reset questions answers' },
  { title: 'Lock on browser startup', where: 'Lock & Shortcut', target: '#toggle-startup',
    keywords: 'startup launch open restart browser' },
  { title: 'Auto-lock on idle', where: 'Lock & Shortcut', target: '#toggle-idle',
    keywords: 'idle inactivity away timeout auto lock' },
  { title: 'Idle lock time', where: 'Lock & Shortcut', target: '#idle-timeout',
    keywords: 'lock after minutes hour custom time timeout idle duration delay' },
  { title: 'Stay unlocked while watching videos', where: 'Lock & Shortcut › All lock settings',
    page: 'lock-behavior.html', target: '#toggle-idle-media',
    keywords: 'video youtube netflix media playing movie idle wait' },
  { title: 'Websites whose videos keep it unlocked', where: 'Lock & Shortcut › All lock settings',
    page: 'lock-behavior.html', target: '#idle-media-scope',
    keywords: 'video sites any site chosen sites list youtube exclude except ignore skip' },
  { title: 'Count music and podcasts', where: 'Lock & Shortcut › All lock settings',
    page: 'lock-behavior.html', target: '#toggle-idle-audio',
    keywords: 'audio music podcast spotify sound media' },
  { title: 'Lock anyway after (video safety limit)', where: 'Lock & Shortcut › All lock settings',
    page: 'lock-behavior.html', target: '#idle-media-max',
    keywords: 'safety limit max maximum hours video' },
  { title: 'Fullscreen lock screen', where: 'Lock & Shortcut › All lock settings',
    page: 'lock-behavior.html', target: '#toggle-fullscreen',
    keywords: 'fullscreen full screen hide address bar tabs' },
  { title: 'Quick-lock keyboard shortcut', where: 'Lock & Shortcut › All lock settings',
    page: 'lock-behavior.html', target: '#shortcut-display',
    keywords: 'shortcut keyboard hotkey keys alt l ctrl change record' },
  { title: 'Lock specific sites', where: 'Lock Specific Sites', page: 'sites.html', target: '#site-input', pro: true,
    keywords: 'site website bank email domain add list locked sites' },
  { title: 'When a site locks again', where: 'Lock Specific Sites', page: 'sites.html', target: '#site-relock', pro: true,
    keywords: 'relock leave minutes timing again re-lock reload refresh every time visit open' },
  { title: 'Include subdomains', where: 'Lock Specific Sites', page: 'sites.html', target: '#toggle-site-subdomains', pro: true,
    keywords: 'subdomain mail.google.com www domain' },
  { title: 'Unlock these sites separately, not from the browser lock', where: 'Lock Specific Sites', page: 'sites.html',
    target: '#toggle-site-separate', pro: true,
    keywords: 'separate stay locked keep browser unlock after' },
  { title: 'Lock browser settings and extensions', where: 'Lock Specific Sites', page: 'sites.html',
    target: '#toggle-browser-pages', pro: true,
    keywords: 'browser pages chrome extensions addons add-ons settings passwords remove uninstall disable' },
  { title: 'Duress PIN', where: 'Duress PIN', page: 'duress.html', target: '#duress-pin1', pro: true,
    keywords: 'duress forced panic coerced second pin fake' },
  { title: 'What the duress PIN erases', where: 'Duress PIN', page: 'duress.html',
    target: 'input[name="duress-mode"]', pro: true,
    keywords: 'erase wipe delete clear history cookies site data browsing data everything' },
  { title: 'Sites the duress PIN erases', where: 'Duress PIN', page: 'duress.html', target: '#duress-site-input', pro: true,
    keywords: 'duress sites list erase which sites' },
  { title: 'Share anonymous usage and error reports', where: 'Privacy', page: 'privacy.html', target: '#toggle-telemetry',
    keywords: 'privacy analytics telemetry error reports crash sentry posthog usage share data tracking' },
  { title: 'Export or import settings', where: 'Backup & Sync', target: '#section-backup',
    keywords: 'export import backup restore move transfer file json another browser computer' },
  { title: 'Account sign-in and settings sync', where: 'Backup & Sync', target: '#sync-teaser',
    keywords: 'account sign in login sync cloud premium browsers devices' },
  { title: 'Request a feature or report a bug', where: 'Feedback', target: '#section-feedback',
    keywords: 'feedback request feature bug report suggestion idea email contact' },
  { title: 'Upcoming features', where: 'Roadmap', target: '#section-roadmap',
    keywords: 'roadmap upcoming future planned coming soon' },
  { title: 'Reset all data', where: 'Danger Zone', target: '#section-danger',
    keywords: 'reset erase delete clear all data start over danger' },
  { title: 'Guided tour', where: 'Sidebar', target: '#btn-replay-tour',
    keywords: 'tour help walkthrough guide tutorial' },
  { title: "What's new", where: 'Sidebar', target: '#btn-whats-new',
    keywords: 'whats new changelog release notes version update' }
];

const MAX_SEARCH_RESULTS = 8;

function normalizeQuery(text) {
  return text.toLowerCase().replace(/[^a-z0-9.\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function scoreSetting(entry, words) {
  const title = entry.title.toLowerCase();
  const haystack = `${title} ${entry.where.toLowerCase()} ${entry.keywords}`;
  let score = 0;
  for (const word of words) {
    if (!haystack.includes(word)) return 0;
    if (title.startsWith(word)) score += 4;
    else if (new RegExp(`\\b${word.replace(/[.-]/g, '\\$&')}`).test(title)) score += 3;
    else if (title.includes(word)) score += 2;
    else score += 1;
  }
  return score;
}

function searchSettings(query) {
  const words = normalizeQuery(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  return SETTINGS_INDEX
    .map(entry => ({ entry, score: scoreSetting(entry, words) }))
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SEARCH_RESULTS)
    .map(r => r.entry);
}

(function initSettingsSearch() {
  const input = document.getElementById('settings-search');
  const list = document.getElementById('settings-search-results');
  if (!input || !list) return;

  let results = [];
  let active = -1;

  function close() {
    list.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function setActive(index) {
    const items = list.querySelectorAll('[role="option"]');
    items.forEach((li, i) => li.classList.toggle('is-active', i === index));
    active = index;
    if (items[index]) {
      input.setAttribute('aria-activedescendant', items[index].id);
      items[index].scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function render() {
    results = searchSettings(input.value);
    list.textContent = '';
    if (!input.value.trim()) { close(); return; }

    if (!results.length) {
      const empty = document.createElement('li');
      empty.className = 'search-empty';
      empty.textContent = 'No settings match';
      list.appendChild(empty);
    }

    results.forEach((entry, i) => {
      const li = document.createElement('li');
      li.id = `settings-result-${i}`;
      li.setAttribute('role', 'option');
      li.className = 'search-result';

      const title = document.createElement('span');
      title.className = 'search-result-title';
      title.textContent = entry.title;
      if (entry.pro) {
        const badge = document.createElement('span');
        badge.className = 'pro-badge';
        badge.textContent = 'PRO';
        title.append(' ', badge);
      }

      const where = document.createElement('span');
      where.className = 'search-result-where';
      where.textContent = entry.where;

      li.append(title, where);
      li.addEventListener('mousedown', (e) => e.preventDefault());
      li.addEventListener('click', () => go(entry));
      li.addEventListener('mousemove', () => { if (active !== i) setActive(i); });
      list.appendChild(li);
    });

    list.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    setActive(results.length ? 0 : -1);
  }

  function closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    const overlay = document.getElementById('sidebar-overlay');
    overlay.classList.add('hidden');
    overlay.classList.remove('visible');
  }

  function go(entry) {
    close();
    input.value = '';
    input.blur();
    if (entry.page) {
      window.location.href = `${entry.page}#find=${encodeURIComponent(entry.target)}`;
      return;
    }
    const el = document.querySelector(entry.target);
    if (!el) return;
    const section = el.closest('.section');
    const body = section && section.querySelector('.collapsible-body');
    if (body && !body.classList.contains('expanded')) {
      body.classList.add('expanded');
      const chevron = section.querySelector('.collapsible-header .chevron');
      if (chevron) chevron.classList.add('open');
    }
    closeSidebar();
    revealSetting(el);
  }

  input.addEventListener('input', render);
  input.addEventListener('focus', () => { if (input.value.trim()) render(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault();
      setActive((active + 1) % results.length);
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault();
      setActive((active - 1 + results.length) % results.length);
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault();
      go(results[active]);
    } else if (e.key === 'Escape') {
      if (input.value) { input.value = ''; close(); }
      else input.blur();
    }
  });

  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea, select, [contenteditable="true"]');
    const isFind = (e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey);
    if (!isFind && (e.key !== '/' || typing)) return;
    e.preventDefault();
    openSearch();
  });

  const menuBtn = document.getElementById('mobile-menu-btn');
  function openSearch() {
    if (menuBtn && menuBtn.offsetParent !== null) menuBtn.click();
    input.focus();
    input.select();
  }

  const mobileSearch = document.getElementById('mobile-search-btn');
  if (mobileSearch) mobileSearch.addEventListener('click', openSearch);
})();
