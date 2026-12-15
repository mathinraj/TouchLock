# Account sign-in & settings sync (not built yet)

Requested in a store review: "Creation of a TouchLock account with premium users having the
ability to sync settings across different browsers by signing into the TouchLock account."

## What ships today (1.8.3)

- **Export / import** in Settings › Backup & Sync (`src/scripts/backup.js`). Moves locked sites,
  site-lock settings, startup/idle lock, video idle settings, fullscreen, the quick-lock shortcut
  and "Require PIN every…" as a JSON file. Imported sites are merged into the list.
- **"Account sign-in is on the way" card** with a Yes / No question, in the same section.
  - The answer is stored locally as `syncInterest: { answer: 'yes' | 'no', at }`.
  - Each answer (or change of answer) sends the PostHog event `sync_interest`, with properties:
    - `answer`: `yes` / `no`
    - `changed`: true when the user switched answers
    - `from`: `settings`
  - Votes only arrive from users with usage reports on (the default; they can turn them off in
    Settings › Privacy), so treat the count as a lower bound.

## Decision gate

Build accounts only if `sync_interest` shows clear demand. Read it in PostHog as unique
`distinct_id`s per `answer`, and take only the latest answer per user, since `changed: true`
events replace earlier ones. Filter out `sample = true` (test events).

## What to sync / never sync

| Sync | Never sync |
| --- | --- |
| Locked sites list | `pinHash` / `pinSalt` (a 4–10 digit PIN hash is cracked in seconds) |
| `siteLockSettings` | Security question answers |
| Lock behaviour, idle, fullscreen, shortcut | WebAuthn credential (device-bound anyway) |
| | Duress PIN config (holds a hash, needs per-browser permissions) |

Each browser keeps its own PIN and fingerprint. The sync payload is exactly what export writes,
so `buildImport()` in `backup.js` can be reused to apply a synced copy safely.

## Building it later

1. **Auth and storage**: a hosted backend (e.g. Supabase or Firebase) with email magic-link or
   Google sign-in through `chrome.identity.launchWebAuthFlow` (Firefox: `browser.identity`).
2. **Payments**: a Stripe-backed service for the Pro tier. Sync is Pro-only.
3. **Sync model**: last-write-wins on the whole settings document, plus a per-document
   `updatedAt`. Merge locked sites by host, like import.
4. **Store and privacy**: update `docs/privacy.html` ("TouchLock has no accounts" changes), the
   Chrome Web Store data-use disclosures, and the AMO data collection permissions.
5. **UI**: swap the teaser card for a Sign in / Signed in as … card in Backup & Sync.
