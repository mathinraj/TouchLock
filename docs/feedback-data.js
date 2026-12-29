/* ───────────────────────────────────────────────
   TouchLock – Feedback tracker entries
   Shown on feedback.html. Add new entries at the top.

   type:    'bug' | 'feature' | 'improvement'
   status:  'reported'     – received, not started yet
            'in-progress'  – being worked on
            'rolling-out'  – fixed, waiting for store review
            'released'     – live in the stores
   dates:   'YYYY-MM-DD' (resolvedOn = when the fix was done)
   version: release that contains the fix (links to the changelog)
   ─────────────────────────────────────────────── */

const FEEDBACK_ITEMS = [
  {
    type: 'bug',
    title: 'Locked out after forgetting the PIN',
    feedback: 'It automatically locked and I forgot my password, and I was locked until I removed it completely from the Chrome extension.',
    source: 'User request',
    browser: 'Chrome',
    reportedOn: '2026-12-29',
    status: 'rolling-out',
    resolution: 'Security questions were optional, so a forgotten PIN left no way back in. Setup now asks for them right after your PIN and fingerprint, Settings opens them for anyone who skipped them, and every "Confirm it\'s you" prompt has a Forgot PIN? link.',
    version: '1.9.3',
    resolvedOn: '2026-12-29'
  },
  {
    type: 'improvement',
    title: 'Lock only personal sites, not the whole browser',
    feedback: 'I used to keep it to lock my personal accounts when in public, but I take good care of my laptop and never leave it open, so it\'s just a pain to keep unlocking it each time I want to use it.',
    source: 'User request',
    reportedOn: '2026-12-29',
    status: 'rolling-out',
    resolution: 'Setup now starts by asking whether to lock the whole browser or just some sites. Choosing "Just some sites" turns off the startup lock and takes you straight to adding the sites. Already installed? Turn off Lock on startup in Settings and add your sites under Lock Specific Sites.',
    version: '1.9.3',
    resolvedOn: '2026-12-29'
  },
  {
    type: 'feature',
    title: 'Keyboard shortcut to lock the current tab',
    feedback: 'Is it possible to create an extension shortcut for locking the current tab, just like there is already a shortcut for locking the browser itself (that includes all the current tabs)?',
    source: 'Store review',
    reportedOn: '2026-12-15',
    status: 'rolling-out',
    resolution: 'Added "Lock this tab": press Alt+Shift+L (Ctrl+Shift+L on Mac) or click Lock tab in the toolbar popup. Only that tab locks, whatever site it opens, until you unlock it or close it. The ▾ next to the button also offers "Add to locked sites".',
    version: '1.9.1',
    resolvedOn: '2026-12-15'
  },
  {
    type: 'feature',
    title: 'Unlock sites from the Manage Locked Sites page',
    feedback: 'On Manage Locked Sites, I wish that there could be an option to unlock sites on that page.',
    source: 'Store review',
    reportedOn: '2026-12-15',
    status: 'rolling-out',
    resolution: 'Each locked site now has an Unlock button, which asks for your PIN or fingerprint first. The ✕ button is now labelled Remove, for when you want to stop locking a site.',
    version: '1.9.1',
    resolvedOn: '2026-12-15'
  },
  {
    type: 'improvement',
    title: 'A site unlocked in one tab opens in new tabs too',
    feedback: 'I tested it: I opened the site in a tab, then opened a new tab and it isn\'t locked in the new tab.',
    source: 'Store review',
    reportedOn: '2026-12-15',
    status: 'rolling-out',
    resolution: 'By default an unlocked site stays open in every tab until you close them, which wasn\'t clear. TouchLock now says what each unlock covers, in the popup and on the lock page, and Lock Specific Sites points to "Every time I open or reload it" for asking in each tab.',
    version: '1.9.1',
    resolvedOn: '2026-12-15'
  },
  {
    type: 'improvement',
    title: 'Guidance for PCs without a fingerprint reader',
    feedback: 'This PC doesn\'t have a fingerprint sensor. I use this extension on another PC.',
    source: 'Store review',
    reportedOn: '2026-12-15',
    status: 'rolling-out',
    resolution: 'Settings now explains up front that Windows Hello also works with a Windows PIN or face sign-in, and that the TouchLock PIN works on its own. The setup page marks fingerprint as optional, and the in-page lock screen hides the biometrics button when none is registered.',
    version: '1.9.1',
    resolvedOn: '2026-12-15'
  },
  {
    type: 'bug',
    title: 'Can\'t register an authenticator',
    feedback: 'I can\'t register an authenticator.',
    source: 'Store review',
    reportedOn: '2026-12-15',
    status: 'rolling-out',
    resolution: 'Registration errors now say what went wrong and what to try, such as Windows Hello not being set up or the prompt being cancelled, instead of a raw error. Still stuck? Tell us your browser and operating system on this page.',
    version: '1.9.1',
    resolvedOn: '2026-12-15'
  },
  {
    type: 'feature',
    title: 'TouchLock account to sync settings across browsers',
    feedback: 'Creation of a TouchLock account, with premium users able to sync settings across different browsers by signing in.',
    source: 'Store review',
    reportedOn: '2026-12-15',
    status: 'in-progress',
    resolution: 'First step in v1.9.1: export your locked sites and lock settings to a file and import them in another browser (Settings → Backup & Sync). Account sign-in with sync is being planned; vote for it in the same section. Your PIN and fingerprint will never be synced.'
  },
  {
    type: 'bug',
    title: 'Locking a site in a Vivaldi pinned tab opens a new tab',
    feedback: 'I use pinned tabs in Vivaldi, and when I lock a site that is in a pinned tab, a new tab opens to show the lock instead of showing it in the pinned tab.',
    source: 'Store review',
    browser: 'Vivaldi',
    reportedOn: '2026-12-15',
    status: 'in-progress'
  },
  {
    type: 'feature',
    title: 'Lock a site again every time the page reloads',
    feedback: 'Lock a specific site every time you reload the page.',
    source: 'User request',
    reportedOn: '2026-12-04',
    status: 'rolling-out',
    resolution: 'Added "Every time I open or reload it" to Lock Specific Sites → Lock an unlocked site again. Unlocking opens the site in that tab only; reloading it, opening it in another tab, or coming back to it asks again, while links inside the site stay open.',
    version: '1.8.0',
    resolvedOn: '2026-12-04'
  },
  {
    type: 'feature',
    title: 'Lock browser pages like chrome://extensions',
    feedback: 'Allow locking specific sites to recognise Chrome pages like chrome://extensions/, so no intruder can just delete the extension or play with your Chrome settings if they get to your laptop while it\'s unlocked.',
    source: 'User request',
    reportedOn: '2026-12-04',
    status: 'rolling-out',
    resolution: 'Added "Lock browser settings and extensions" in Lock Specific Sites (off by default). The Extensions (Add-ons), Settings and Passwords pages then ask for your PIN or fingerprint. Removing an extension from its toolbar menu can\'t be blocked by any extension, so the setting says so.',
    version: '1.8.0',
    resolvedOn: '2026-12-04'
  },
  {
    type: 'feature',
    title: 'Exclude sites from "Stay unlocked while watching videos"',
    feedback: 'Instead of only having the option of websites I choose, add an option for websites to exclude, so the setting can ignore one specific website.',
    source: 'User request',
    reportedOn: '2026-12-04',
    status: 'rolling-out',
    resolution: 'The Websites option now has "Any website except these", with its own list. Videos from an excluded site never keep the browser unlocked, even when embedded on another page.',
    version: '1.8.0',
    resolvedOn: '2026-12-04'
  },
  {
    type: 'feature',
    title: 'Duress PIN that erases site history and cookies',
    feedback: 'A second password that when entered wipes all the history of one site and all that sites cookies or another choice could be that every site and the cookies from the account with the extension are wiped.',
    source: 'Store review',
    reportedOn: '2026-11-12',
    status: 'rolling-out',
    resolution: 'Added a Duress PIN (Settings → Duress PIN). It unlocks like your real PIN but first erases what you choose: the history of specific sites, their history plus cookies and site data, or all browsing data. Extra permissions are only requested when you turn it on.',
    version: '1.6.0',
    resolvedOn: '2026-11-12'
  },
  {
    type: 'improvement',
    title: 'Fullscreen lock gets in the way of other apps',
    feedback: 'Exclude the full screen option when prompting the finger print when using multiple applications its hard to operate it. Anyways the extension is good',
    source: 'Store review',
    reportedOn: '2026-11-12',
    status: 'rolling-out',
    resolution: 'Fullscreen lock used to bring the browser to the front and go fullscreen as soon as it locked, even while you were working in another app, and forced it back to fullscreen if you switched away. Now it only goes fullscreen when you switch to the browser to unlock, and leaves it alone while you use other apps. Fullscreen also stays optional and off by default.',
    version: '1.6.0',
    resolvedOn: '2026-11-12'
  },
  {
    type: 'bug',
    title: 'Idle lock kicks in while watching YouTube',
    feedback: 'A feature would be nice to have the automatic lock ignore specific sites such as youtube if it\'s playing video so it doesn\'t lock when watching something.',
    source: 'Store review',
    reportedOn: '2026-11-11',
    status: 'rolling-out',
    resolution: 'The idle lock only counted keyboard and mouse input, so a long video looked like you had walked away. It now waits while a video is playing, on any site or only the sites you choose (like youtube.com), and locks after your usual idle time once the video stops. A safety limit still locks the browser if something plays for hours, and the popup can pause auto-lock for an hour.',
    version: '1.5.2',
    resolvedOn: '2026-11-11'
  },
  {
    type: 'bug',
    title: 'Pressing Esc gets past the lock screen',
    feedback: 'It just lets people access it easily by pressing the Escape key.',
    source: 'Store review',
    reportedOn: '2026-11-03',
    status: 'rolling-out',
    resolution: 'Esc exited the fullscreen lock and showed the browser again. Now, while locked, every website and browser page (including Settings and Extensions) is sent to the lock screen before it opens, and the window goes straight back to fullscreen if Esc is pressed. Tabs return to their pages after you unlock.',
    version: '1.5.1',
    resolvedOn: '2026-11-03'
  },
  {
    type: 'feature',
    title: 'Require the PIN periodically, even with fingerprint unlock',
    feedback: 'After a password unlock, fingerprint unlock should work for a configurable period — e.g. 1h, 4h, 6h, 12h or 24h. When that period expires, require a password unlock, then fingerprint works again for another full period.',
    source: 'Email',
    reportedOn: '2026-11-03',
    status: 'rolling-out',
    resolution: 'Added "Require PIN every…" in Settings → Biometric Authentication with 1, 4, 6, 12 and 24 hours. Once the time is up, Touch ID and Windows Hello stop working until you unlock once with your PIN, and then work for another full period.',
    version: '1.5.0',
    resolvedOn: '2026-11-03'
  },
  {
    type: 'bug',
    title: 'Chrome stuck in fullscreen after unlocking',
    feedback: 'The navigation buttons keep disappearing after unlocking the browser, and websites fail to load. It keeps forcing Chrome to be full screen.',
    source: 'Store review',
    browser: 'Chrome',
    reportedOn: '2026-11-03',
    status: 'rolling-out',
    resolution: 'Unlocking now always brings windows TouchLock made fullscreen back to their normal size, including after the browser was closed while locked. Fullscreen lock is also off by default now and was switched off once for existing users. If a window is still stuck, press F11 once.',
    version: '1.4.1',
    resolvedOn: '2026-11-03'
  },
  {
    type: 'bug',
    title: 'Windows Hello registration fails in Firefox',
    feedback: 'Registering Windows Hello consistently fails with "Registration failed: The operation is insecure." Windows Hello is set up and available.',
    source: 'Email',
    browser: 'Firefox 158 · Windows 11',
    reportedOn: '2026-11-03',
    status: 'rolling-out',
    resolution: 'Firefox doesn\'t accept an extension\'s own address as the biometric site ID. TouchLock for Firefox now uses touchlock.vercel.app instead, which Firefox 150+ allows, so Touch ID and Windows Hello work for registering and unlocking.',
    version: '1.4.1',
    resolvedOn: '2026-11-03'
  },
  {
    type: 'feature',
    title: 'Keep specific sites locked after unlocking the browser',
    feedback: 'Missing lock on specific sites after unlocking. Hopefully it will get a fix in the future.',
    source: 'Store review',
    browser: 'Chrome & Firefox',
    reportedOn: '2026-11-02',
    status: 'rolling-out',
    resolution: 'Added Lock Specific Sites: banking, email or any site now asks for your fingerprint or PIN before it opens, even while the browser is unlocked. You choose when an unlocked site locks again and whether subdomains are included. Add sites in Settings or with "Lock this site" in the popup.',
    version: '1.4.0',
    resolvedOn: '2026-11-03'
  },
  {
    type: 'bug',
    title: 'Logo not showing in the top-left corner of Settings',
    feedback: 'A small UI bug: the logo is not showing correctly in the settings top left corner.',
    source: 'Store review',
    browser: 'Chrome & Firefox',
    reportedOn: '2026-11-02',
    status: 'rolling-out',
    resolution: 'The store packages were missing the logo file. It is now included, so the logo shows in Settings, the popup, Welcome and What\'s New pages.',
    version: '1.3.6',
    resolvedOn: '2026-11-02'
  },
  {
    type: 'feature',
    title: 'Keyboard shortcut to lock instantly',
    feedback: 'Asked for a quick way to lock the browser without opening the popup.',
    source: 'User request',
    status: 'released',
    resolution: 'Added a customizable lock shortcut (Alt+L by default, Ctrl+L on Mac). Reserved browser shortcuts are blocked with a clear warning.',
    version: '1.2.0',
    resolvedOn: '2026-09-01'
  },
  {
    type: 'feature',
    title: 'Choose a shorter or longer PIN',
    feedback: 'Asked to use a PIN length other than 6 digits.',
    source: 'User request',
    status: 'released',
    resolution: 'PINs can now be 4–10 digits, with a live strength indicator while you type.',
    version: '1.2.0',
    resolvedOn: '2026-09-01'
  }
];
