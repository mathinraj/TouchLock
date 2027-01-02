<div align="center">

<img src="docs/assets/logo.svg" alt="TouchLock" width="88" height="88">

# TouchLock

**Lock your browser — or just your bank and email sites — with Touch ID, Windows Hello, or a PIN.**

![Version](https://img.shields.io/badge/version-1.9.5-6366f1)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e)
![Chrome](https://img.shields.io/badge/Chrome-110%2B-4285F4?logo=googlechrome&logoColor=white)
![Edge](https://img.shields.io/badge/Edge-110%2B-0078D7?logo=microsoftedge&logoColor=white)
![Firefox](https://img.shields.io/badge/Firefox-115%2B-FF7139?logo=firefoxbrowser&logoColor=white)

[Chrome Web Store](https://chromewebstore.google.com/detail/jajgeiifpgdfnphjklcogipefkfdacdl) ·
[Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/aibbojojoeamjgikgailflpbhdpcjgln) ·
[Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/touchlock-fingerprint-lock/) ·
[Website](https://touchlock.vercel.app) ·
[Changelog](https://touchlock.vercel.app/changelog.html)

<img src="docs/assets/Screenshots/image1.png" alt="TouchLock lock screen" width="720">

</div>

## Why TouchLock

Shared computers, open laptops, curious coworkers. TouchLock puts a real lock screen in front of your browser profile — tabs, history, downloads, bookmarks — and can keep individual sites locked even while the rest of the browser is open. It's free, open source, and everything stays on your device.

## Features

**Lock your browser**
- Locks every tab and window behind a full-screen lock screen
- Locks automatically on startup and, optionally, after 1 minute to 1 hour of inactivity, or any custom time up to 4 hours
- Idle lock waits while you watch a video (on any site, only the sites you choose, or every site except the ones you list), with an optional safety limit; pause it for an hour from the toolbar popup
- Lock instantly from the toolbar or with <kbd>Alt</kbd>+<kbd>L</kbd> (customizable; <kbd>Ctrl</kbd>+<kbd>L</kbd> on Mac)
- Lock just the current tab from the toolbar popup or with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> on Mac), until you unlock or close it
- Optional fullscreen mode hides the address bar and tabs while locked
- Nothing opens while locked: websites and browser pages are held at the lock screen until you unlock

**Lock specific sites** <sup>PRO</sup>
- Keep sites like your bank or email locked even after unlocking the browser
- Add sites in **Settings → Manage locked sites**, or choose **Add to locked sites** under the ▾ in the toolbar popup
- Choose when an unlocked site asks again: when you leave it (default), every time you open or reload it, after 5–60 minutes, or when the browser locks
- Unlock or remove a locked site from **Settings → Manage locked sites**
- Optionally include subdomains — locking `google.com` also covers `mail.google.com`
- Optionally lock the browser's own Extensions, Settings and Passwords pages, so nobody can turn TouchLock off there

**Unlock your way**
- Touch ID on macOS or Windows Hello on Windows, triggered automatically
- A 4–10 digit PIN, always available as a fallback
- Optional PIN checks with biometrics: off by default, or choose 24 hours, 2 days or 5 days during setup or in Settings <sup>PRO</sup>
- Optionally unlock as soon as you finish typing your PIN, without pressing Enter
- **Duress PIN** <sup>PRO</sup>: a secret second PIN that unlocks as normal but first erases the history, cookies and site data of sites you choose, or all browsing data

**Stay in control**
- Changing your PIN, biometrics, recovery questions, locked sites, or duress PIN requires your PIN or fingerprint
- **Settings → Lock Specific Sites → Remember verification for site changes** lets you manage several sites with one PIN or biometric check. Choose Off (default), 30 seconds, 1 minute or 5 minutes. This timer does not apply to PIN, biometric, recovery or duress PIN changes.
- Forgot your PIN? Answer 2 of your 3 security questions to reset it, from the lock screen or any "Confirm it's you" prompt
- Search Settings to jump straight to any option (press <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>K</kbd>)
- Export your locked sites and lock settings to a file and import them in another browser (your PIN and fingerprint stay put)
- A guided setup on first install, then a short tour of Settings

## Getting Started

1. **Install** TouchLock from your browser's store (links above). The welcome page opens automatically; click **Set up**.
2. **Choose what to lock:** the whole browser, or just some sites.
3. **Set a PIN** (4–10 digits).
4. **Register biometrics** *(optional)* — Touch ID or Windows Hello. No fingerprint reader? Windows Hello also works with a Windows PIN, or skip it and use your TouchLock PIN.
5. **Add 3 security questions** so you can reset a forgotten PIN.
6. **Whole browser:** choose whether it locks on startup and when you're away. **Just some sites:** add the sites to lock.
7. *(Optional)* **Set a duress PIN** in **Settings → Duress PIN**, for when someone forces you to unlock.

## Browser Support

| Browser | Supported |
|---|---|
| Google Chrome, Microsoft Edge, Brave | 110 or later |
| Opera, Vivaldi, other Chromium browsers | Should work (110 or later) |
| Firefox | 115 or later · biometric unlock needs 150 or later |

## Privacy & Security

- **Local only.** Your PIN, biometrics, settings, and locked sites never leave your device.
- **Hashed, never plain text.** The PIN and security answers are hashed with SHA-256 and a random salt.
- **On-device biometrics.** WebAuthn platform authenticators with user verification required; fingerprints never reach TouchLock.
- **No accounts or ads.** [Privacy policy](https://touchlock.vercel.app/privacy.html).
- **Auditable.** Plain JavaScript, no third-party libraries.

> **Limitation:** someone with access to an unlocked browser can still disable or remove the extension from the browser's extensions page.

## Permissions

| Permission | Used for |
|---|---|
| `storage` | Saving your hashed PIN, security questions, settings, and locked sites |
| `tabs` | Showing the lock screen in every window and guarding tabs while locked |
| `scripting` | Covering pages that loaded before TouchLock started |
| `idle` | Locking after a period of inactivity |
| `alarms` | Re-locking a site after the minutes you chose |
| `declarativeNetRequestWithHostAccess` | Sending locked sites to the unlock page before they load |
| `history` *(optional)* | Duress PIN only: erasing chosen sites from history. Requested when you turn it on |
| `browsingData` *(optional)* | Duress PIN only: erasing cookies and site data. Requested when you turn it on |
| `<all_urls>` host access | The lock overlay and site-lock redirects on any page |

## Feedback

Every bug report and feature request is fixed or built within 7 days. Follow progress on the [feedback tracker](https://touchlock.vercel.app/feedback.html), use **Request a Feature** in Settings, or [send feedback on the website](https://touchlock.vercel.app/feedback.html#send).

## Development

To run TouchLock from source:

1. Clone the repository.
2. Open your browser's extensions page and turn on **Developer mode**:
   - Chrome / Edge / Brave: `chrome://extensions`, `edge://extensions`, `brave://extensions` → **Load unpacked** → select the `chrome` folder.
   - Firefox: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `firefox/manifest.json`.

<details>
<summary><strong>Version history</strong></summary>

Full release notes: [touchlock.vercel.app/changelog.html](https://touchlock.vercel.app/changelog.html) · [GitHub Releases](https://github.com/mathinraj/TouchLock/releases)

**v1.9.5**
- Fixes for core locking: tabs are no longer closed when a lock or restore fails, and "Lock tab" only reports success once the tab is actually locked
- Setup is marked complete only after the last step, so an interrupted setup resumes where you left off
- The optional periodic PIN check is off by default. When you turn it on, choose every 24 hours, 2 days or 5 days. It is offered in the fingerprint step of setup
- "Don't ask again for" is now "Remember verification for site changes" (Off, 30 seconds, 1 minute or 5 minutes)
- Settings redesigned with a protection overview, clearer groups and collapsible sections
- Light and dark theme with a sun/moon toggle in Settings

**v1.9.4**
- Fixes for crashes on browsers without window or shortcut APIs (such as Firefox for Android)
- Locking no longer fails when a tab is being dragged

**v1.9.3**
- Guided setup: choose the whole browser or just some sites, then set your PIN, fingerprint (optional) and security questions step by step
- Security questions are part of setup, with 8 more common questions to choose from
- "Forgot PIN?" in every "Confirm it's you" prompt
- Clearer wording for when locked sites ask again, and for unlocking them separately from the browser
- The Settings tour shows PIN, fingerprint and security questions in one step

**v1.9.2**
- Unlock as soon as you finish typing your PIN (optional), with a quick unlock animation
- Introduced periodic PIN checks for biometric unlock (now opt-in)
- Fixed the lock screen staying on sleeping tabs after unlocking, and the in-page lock screen showing the wrong number of PIN digits
- Fixed fingerprint unlock occasionally getting stuck on "Waiting for biometric verification"
- Site locks now apply even while a tab is being dragged

**v1.9.1**
- Lock just the current tab from the popup or with Alt+Shift+L (Ctrl+Shift+L on Mac)
- Export and import settings in Settings → Backup & Sync
- Remove a locked site straight from the popup, and an optional "Don't ask again for" window after entering your PIN
- Unlock locked sites from Settings, with a clear note of what each unlock covers (PRO)
- Help for PCs without a fingerprint reader, and clearer fingerprint registration errors

**v1.8.2**
- The lock screen comes back even if a tab is being dragged
- Only one fingerprint prompt opens at a time
- Welcome, recovery and lock-screen links open reliably, even when no regular window is focused

**v1.8.1**
- Reliability improvements for fingerprint unlock, locked sites and the duress PIN
- New Privacy page, opened from the Settings sidebar, with a privacy policy

**v1.8.0**
- Lock a site every time you open or reload it: unlocking opens it in one tab only (PRO)
- Optionally lock the browser's Extensions, Settings and Passwords pages (PRO)
- "Stay unlocked while watching videos" can skip the sites you list

**v1.7.0**
- Search box in Settings that jumps to any option, including those on the lock, site and duress pages
- Custom idle lock time, from 1 minute to 4 hours
- Update notices now come from GitHub releases

**v1.6.0**
- Duress PIN (PRO): a second PIN that erases chosen browsing data, then unlocks as normal
- Simpler Settings: Lock Behavior shows the basics, with full lock settings, locked sites and Duress PIN on their own pages
- Fullscreen lock no longer pulls the browser in front of other apps; it applies only when you switch to the browser

**v1.5.4**
- Redesigned toolbar popup; extra links behind a ⋯ button next to the featured app
- Update notices show a one-line summary, match each browser's store version, and are checked daily

**v1.5.3**
- Fixed the "PIN" toolbar badge staying after you pin TouchLock
- Settings opens in grid view; Security Questions is collapsed until needed
- Fullscreen lock now warns that it can make some browsers stop responding
- Popup Bug button opens the feedback page; uninstall feedback includes version, browser and OS details
- Redesigned welcome page

**v1.5.2**
- Idle lock waits while a video is playing (any site, or only the sites you choose), then locks after your usual idle time
- Optional: count music and podcasts too, and a 1–4 hour safety limit
- Pause auto-lock for 1 hour from the toolbar popup

**v1.5.1**
- Stricter lock: while locked, websites and browser pages are sent to the lock screen before they open, and return after unlock
- Esc no longer exits the fullscreen lock; closing the browser while locked keeps it locked on restart

**v1.5.0**
- Require PIN every 1, 4, 6, 12, or 24 hours: after that, biometrics stop working until you unlock once with your PIN

**v1.4.1**
- Fixed the browser staying in fullscreen after unlocking; fullscreen lock is now off by default
- Fixed biometric registration in Firefox ("The operation is insecure"); requires Firefox 150+
- Clearer message when Firefox blocks registration because website access is off

**v1.4.0**
- Lock Specific Sites, with re-lock timing, subdomain, and browser-unlock options
- PIN or fingerprint required for sensitive settings changes and Reset All
- Cleaner popup with a current-site card and Settings gear icon
- Feedback tracker, 7-day fix promise, and optional email follow-up
- Firefox minimum version raised to 115

**v1.3.6**
- Fixed the missing logo in store builds

**v1.3.5**
- Guided tour, fullscreen lock screen, and auto-saving lock settings
- Redesigned settings page with sidebar navigation, setup progress, and grid / list views

**v1.2.1**
- Store-specific builds, update notifications, rating prompt, and uninstall feedback page

**v1.2.0**
- 4–10 digit PINs with a strength indicator
- Customizable lock shortcut (Alt+L), auto-applied in Firefox

**v1.1.0**
- First public release: biometric unlock, PIN, security questions, auto-lock, and tab guards

</details>

---

<div align="center">

Made by [Mathinraj](https://mathinraj.is-a.dev/) · If TouchLock helps you, [support the project](https://mathinraj.is-a.dev/contribute/) or leave a review ⭐

</div>
