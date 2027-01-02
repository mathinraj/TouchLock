// Start loading the preference before the settings page is laid out.
(() => {
  const root = document.documentElement;
  let button;

  function apply(theme) {
    const light = theme === 'light';
    root.dataset.theme = light ? 'light' : 'dark';
    if (!button) return;
    button.title = light ? 'Switch to dark mode' : 'Switch to light mode';
    button.setAttribute('aria-label', button.title);
  }

  function toggleTheme() {
    apply(root.dataset.theme === 'light' ? 'dark' : 'light');
    chrome.storage.local.set({ settingsTheme: root.dataset.theme });
  }

  chrome.storage.local.get('settingsTheme').then(({ settingsTheme }) => apply(settingsTheme));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settingsTheme) apply(changes.settingsTheme.newValue);
  });

  document.addEventListener('DOMContentLoaded', () => {
    button = document.getElementById('btn-theme');
    if (!button) return;
    apply(root.dataset.theme);
    button.addEventListener('click', () => {
      if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        toggleTheme();
        return;
      }
      const { left, top, width, height } = button.getBoundingClientRect();
      root.style.setProperty('--theme-origin', `${left + width / 2}px ${top + height / 2}px`);
      document.startViewTransition(toggleTheme);
    });
  });
})();
