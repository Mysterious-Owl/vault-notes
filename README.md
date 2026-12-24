# Vault Notes

A personal, **end-to-end encrypted** Markdown notes app on Firebase's free Spark plan.
Your notes are encrypted in the browser with a vault passphrase that never leaves your device,
so Firebase only ever stores ciphertext. See [PLAN.md](PLAN.md) for the design and threat model.

## One-time setup (about 10 minutes)

### 1. Create the Firebase project
1. Go to <https://console.firebase.google.com> → **Add project**. Analytics isn't needed, so turn it off.
2. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable.**
   Leave "Email link" off.
3. Authentication → **Settings**:
   - **User account linking / enumeration protection**: make sure *Email enumeration protection* is ON.
   - **Password policy** (if shown): require at least 12 characters. Enforce it.
   - **Authorized domains**: keep only `localhost`, `<project>.web.app`, `<project>.firebaseapp.com`.
4. **Build → Firestore Database → Create database** → *Production mode* → pick a region near you.
5. **Project settings (gear) → Your apps → Web (`</>`)** → register an app. Do **not** tick "Firebase Hosting" setup.
   Copy the config values.

### 2. Configure locally
```powershell
cd q:\Scripts\notes
copy .env.example .env.local      # then fill in the 4 VITE_FIREBASE_* values
```
Edit `.firebaserc` so `"default"` is your project ID (this repo is set up for `vault-notes-6b4f98`).
`firebase.json` also enables the Email/Password provider (`firebase deploy --only auth`) and puts
Firestore in `asia-south1`. Change the location before the first deploy if you're elsewhere.

### 3. Run locally (optional)
```powershell
npm install
npm run dev        # http://localhost:5173
```
The dev server doesn't send the strict security headers. Those are applied by Firebase Hosting.

### 4. Deploy
```powershell
firebase login
npm run deploy     # builds, then deploys hosting + Firestore rules + indexes
```
Open `https://<project-id>.web.app`.

### 5. First use, then lock it down 🔒
1. **Create account** → click the link in the verification email → **I've verified**.
2. Create your **vault passphrase**. Use 4–6 random words. **Write it down offline.** It cannot be recovered.
3. Lock the backend to just you:
   - Firebase console → Authentication → Users → copy your **User UID**.
   - In `firestore.rules`, change `isAllowedUser()` to
     `return request.auth.uid in ['YOUR_UID'];`
   - In `.env.local`, set `VITE_ALLOW_SIGNUP=false`.
   - Run `npm run deploy` again.
   - Optional: if your console shows Authentication → Settings → **User actions**, untick *Enable create (sign-up)*.
4. **Restrict the API key.** In Google Cloud Console → APIs & Services → Credentials → the "Browser key":
   - Application restrictions: **HTTP referrers**: `https://<project-id>.web.app/*`,
     `https://<project-id>.firebaseapp.com/*` (add `http://localhost:5173/*` if you develop locally).
   - API restrictions: **Identity Toolkit API**, **Token Service API**, **Cloud Firestore API**.
5. Turn on **2-Step Verification for your Google account**. Whoever controls the Firebase project can deploy new code.
6. Check your headers at <https://securityheaders.com> (it should score A+).

## Using it

The home page shows all notes as cards (Pinned first, then Others). Grid / list layout: Settings → Appearance.

| Action | How |
|---|---|
| New note | The floating **+** button (bottom right), or <kbd>Alt</kbd>+<kbd>N</kbd>. Empty notes are never saved |
| View a note | **Single-click** a card (or <kbd>Enter</kbd>). Markdown is rendered; tap anywhere on a checklist line to tick it. Opening a note to view never pops up the keyboard |
| Edit a note | **Double-click** a card (or <kbd>Shift</kbd>+<kbd>Enter</kbd>), double-click inside a viewed note, or **Edit** / <kbd>Alt</kbd>+<kbd>P</kbd> |
| Close a note | <kbd>Esc</kbd>, **Close**, or click outside; on a phone, the system **Back** gesture. A note you emptied is deleted (with **Undo**) |
| Delete | Trash icon in the note. Instant, with **Undo** |
| Select several notes | The **✓** on a card (shown on hover), <kbd>Ctrl</kbd>+click, <kbd>Shift</kbd>+click for a range, **long-press** on a phone, <kbd>X</kbd> on a focused card, or <kbd>Ctrl</kbd>+<kbd>A</kbd> on the home page for all shown notes. While selecting, a click/tap toggles. The bar on top can **copy** them as one plain-text block (clipboard clears after 30 s) or **share** them as text to another app. Bank cards give one line each: bank, number, expiry, CVV; gift cards only brand, code, PIN, balance and expiry. Text you share stays in the other app, **pin / unpin**, **export** (encrypted backup, .md, .json) or **delete** (with **Undo**) them. <kbd>Esc</kbd> clears the selection. A search narrows the selection to the matches |
| Select text | <kbd>Ctrl</kbd>+<kbd>A</kbd> in an open note selects only the note's text |
| Lock | Click the **logo**, press <kbd>Esc</kbd> on the home page, or <kbd>Alt</kbd>+<kbd>L</kbd> |
| Hide a sensitive value | `||4111 1111 1111 1111||` or select text → **Secret** (<kbd>Alt</kbd>+<kbd>H</kbd>) |
| Reveal / copy a secret | Click it to reveal. Use the copy icon to copy (the clipboard clears after 30 s) |
| Bold / italic / link | <kbd>Ctrl</kbd>+<kbd>B</kbd> / <kbd>Ctrl</kbd>+<kbd>I</kbd> / <kbd>Alt</kbd>+<kbd>K</kbd> |
| Undo / redo | <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Ctrl</kbd>+<kbd>Y</kbd>, or the ↶ ↷ buttons. Covers typing, formatting, ticked checkboxes and title changes. History lives in memory for this session only (never stored, never synced) and is wiped on lock |
| Character / word count | Footer of the open note; select text to also see the selection's count |
| Tags | In the note's **ⓘ** panel → **Add tag**: Enter, comma or Tab adds one (a leading # is dropped), Backspace on an empty box removes the last, ✕ removes any. Suggestions come from tags you already use (prefix matches first, then most used). Tags are encrypted with the note, shown on its card, and found by search |
| Note info | ⓘ in the note's footer: created, last edited, characters, words, lines, reading time, checklist progress, hidden secrets, links, tags, pinned, encrypted size |
| Auto-lock | Settings → 1 to 30 minutes of inactivity (default 5) |
| Export | Download icon in a note (that note as `.md`), or Settings → **Export & backup** (all `.md`, all `.json`, **Encrypted backup**) |
| Restore | Settings → **Export & backup** → choose an encrypted backup → **Restore missing notes**. See *Backups* below |
| Change passphrase | Settings (needs your account password and the current passphrase) |

### Cards, gift cards and passwords

Add one with the **card button** above **+** (or **+** while *Cards*, *Gift cards* or *Passwords* is showing).
The buttons at the top of the home page show everything or only one kind.

- Tap the heading of a new one (*New card*) to change it to a gift card or a password.
- **Paste to fill in**: paste a message or card details at the top of the form, or tap **Paste** there. The app works out what it is
  (card, gift card or password) and fills in the fields, also when the number is split over two lines or the number,
  expiry and CVV are stuck together. The text is then shown in pieces: tap one or more, then tap what they are, to
  correct a field. The pasted text itself isn't saved.
- **Credit / debit cards**: type, bank, card name, number, network, expiry, network type (e.g. Visa Signature),
  CVV, PIN, name, notes, and for credit cards the bill date and due date (a day of the month); fill in only what you want. The network is worked out from
  the number unless you pick one. A mistyped number is pointed out.
- **Card viewer**: an opened card looks like the real one. Tap it, or **Show card details**, to see the number and
  CVV on it together.
- **Gift cards**: store, code, PIN, balance, valid-until date, source (where you got it),
  cost price, paid by (type to pick one of your saved cards) and notes. **Mark as used**
  greys the card out, moves it to the end (tap again to undo) and asks where you used it (optional). The **History**
  shows when the card was added, used (and where) and marked as not used. After copying gift cards (select them, then
  the copy or share button) the app asks when you come back whether to mark them all as used, with one comment for all. "Expires soon" appears 30 days ahead.
- **Passwords**: site, username, password, website and notes, with a strength rating and a generator
  for strong random passwords. There is no autofill: copy the username and password from here. Check
  the site's address yourself first, since the app can't warn you about a look-alike site.
- Tap a card to open it. Number, code, CVV, PIN and password stay hidden until you tap the eye; the copy button
  works without showing them, and the clipboard clears after 30 s. Browsers only allow that while the
  app is in front, so if you've switched apps it clears when you come back.
- **Convert an existing note**: open it and tap the card icon in its footer. The form is filled in with
  what was recognised (tap the heading to switch between card, gift card and password); check it and tap **Save**. Tags,
  pin and creation date are kept, and **Undo** turns it back. Until you save, the note is unchanged.
  Only the first card in a note is picked up; the rest of the text stays in the card's notes.
- Leaving the form saves it, like a note; **Discard** / **Cancel** doesn't.
- Everything is encrypted like a note. Search finds cards by name, bank, network, last 4 digits,
  username, website or "used", never by the full number, code, CVV, PIN or password. Backup, restore, select, pin and delete work too.

### Sharing from other apps (Android)

With the app installed (see below), select text or tap **Share** in any app and choose **Vault Notes**.
A shared picture (e.g. a screenshot of a voucher) is shown next to the form so you can type from it; the app can't
read text in pictures, and doesn't save them.
Unlock, then save it as a note, a card, a gift card or a password; the likely one is highlighted and the form is
filled in with what was recognised (number, code, PIN, amount, date…). Check it before saving.
The text is caught on the phone and kept in memory until you save it, never written to disk unencrypted.
If you installed the app before this feature, open it once after updating; Android can take a day or so
to list it, and reinstalling usually speeds that up. iPhones don't offer this to web apps.

### Search

Click the search bar (<kbd>Alt</kbd>+<kbd>S</kbd>): it widens and a second line with the options below appears (on phones the logo and settings slide away so search gets the full width). Cards are filtered as you type, with matches highlighted. Search covers titles, text and tags. On a phone, **Back** leaves search (from a note opened out of the results, Back returns to the results first).

| Control | What it does |
|---|---|
| **Aa** (<kbd>Alt</kbd>+<kbd>I</kbd>) | Match case |
| **ab** (<kbd>Alt</kbd>+<kbd>W</kbd>) | Whole word |
| **.\*** (<kbd>Alt</kbd>+<kbd>R</kbd>) | Regular expression (JavaScript syntax, `g`+`m` flags: `^`/`$` match per line). The box turns red on an invalid pattern |
| Copy icon (<kbd>Alt</kbd>+<kbd>C</kbd>) | Copy every match, one per line (clipboard clears after 30 s) |
| <kbd>Enter</kbd> / <kbd>Shift</kbd>+<kbd>Enter</kbd> | Open the next / previous matching note |
| <kbd>Alt</kbd>+<kbd>↓</kbd> / <kbd>Alt</kbd>+<kbd>↑</kbd> | Next / previous match inside the open note (also the arrows in its find bar). Matches in secrets are revealed when you jump to them |
| ✕ / <kbd>Esc</kbd> | Clear the search; on an empty box ✕ (or Esc again) leaves search |

Search runs in a background worker that is stopped after 1.5 s, so a runaway pattern such as
`(a+)+$` can't freeze the app. Search terms are never stored.

### Phone app (PWA) & fingerprint unlock

1. On your phone, open the site in **Chrome** (Android) or **Safari** (iPhone).
2. Install it: Chrome menu → **Install app** / **Add to Home screen** (Safari: Share → **Add to Home Screen**).
3. Open it, sign in, unlock, then **Settings → Fingerprint unlock → Enable on this device** (enter your passphrase once and touch the sensor).

From then on the app opens straight to a fingerprint prompt. How it works: a passkey on the phone
(WebAuthn + PRF extension) produces a secret only after biometric verification; that secret
decrypts a copy of your vault key that is stored **only on that device**. Your passphrase is never
stored, and the server still only sees ciphertext. That device stays signed in to your account
(other devices keep session-only sign-in). Turn it off any time in Settings.

**Offline access:** Settings → **Offline access → Turn on for this device**, then reopen the app once.
After that it opens, unlocks (passphrase or fingerprint), searches and edits with no connection;
changes made offline sync automatically when you're back online. What it keeps on the device:
the app's own files (via a service worker) and your notes **still encrypted** (Firestore's
IndexedDB cache), and the device stays signed in. Turning it off (needs a connection, so offline
edits can sync first) removes all of that. Devices without it keep nothing on disk.

**Updates:** the installed app always loads the latest deployed version when it starts online (with
offline access on, the page is fetched fresh first and the saved copy is only used when offline).
If it's open in the background, swipe it away and reopen to update.

Markdown supported: headings, **bold**, *italic*, ~~strike~~, `inline code`, fenced code blocks,
bullet/numbered/task lists (nested), quotes, links, horizontal rules. Images are intentionally
**not** supported, so nothing in a note can load external content.

**Backups:** download an *Encrypted backup* regularly and keep it somewhere safe. It's useless
without your passphrase. The file includes the full decryption scheme, so it can be restored
independently of this app.

**Restoring:** Settings → **Export & backup** → choose the backup file → **Restore missing notes**.
It only adds: notes missing from your vault come back, and nothing you have now is changed or deleted.
Notes that changed since the backup are left as they are; tick the option to also get the backup's
version as a separate “(backup)” copy. It also works in a new vault or account, where it asks for
the passphrase the backup was made with. The `.md` and `.json` exports can't be restored.

## Security summary

**Quantum computers:** notes are protected with symmetric encryption only (AES-256, keys from
PBKDF2-SHA256). Quantum attacks on that are not practical (Grover's algorithm at best halves the
strength, leaving about 128 bits), and "post-quantum" algorithms such as ML-KEM replace public-key
encryption, which the vault doesn't use. What matters is a long, random passphrase.


- **AES-256-GCM** per note, random IV, AAD bound to `uid` + `noteId`, and length padding.
- **PBKDF2-SHA256, 600k iterations** turns the passphrase into a key-encryption key that wraps a random data key.
  The session key is **non-extractable**.
- **Firestore rules**: owner-only, verified email, password provider, strict schema, server timestamps.
  Passphrase changes require a login within the last 10 minutes. Default deny.
- **Hosting headers**: strict CSP (`script-src 'self'`, no inline code, connections only to Firebase,
  `worker-src 'self'`, Trusted Types limited to the two named policies the app uses), HSTS preload,
  no framing, no referrer, COOP/CORP/COEP (cross-origin isolation), and a
  Permissions-Policy that disables everything except WebAuthn (for fingerprint unlock) and reading the clipboard (only when you tap **Paste**; the browser asks first).
- **App**: no `innerHTML` anywhere (the Markdown is rendered to DOM nodes), session-only login
  (except devices with fingerprint unlock or offline access), memory-only Firestore cache (unless offline access is on: then encrypted documents only), spellcheck off (cloud
  spellcheckers can't see notes), auto-lock, clipboard auto-clear, search in a time-limited worker,
  no stored search terms, and plaintext exports must be confirmed.
- **Fingerprint unlock**: WebAuthn passkey + PRF; the vault key is wrapped by a passkey-derived key
  and stored only on that device. The passphrase is never stored.

**Not covered:** a compromised device or malicious browser extension, a weak passphrase,
or someone who takes over your Google/Firebase account and deploys modified code.
Use a clean browser profile with no extensions for this site if you store card numbers.

## Project layout

```
index.html               app shell: all screens and dialogs (no inline JS/CSS)
src/main.js              entry point: boot + module overview
src/app/state.js         shared state, preferences, services, session undo history
src/app/ui.js            screens, form messages, busy buttons, confirm dialog
src/app/auth.js          email links, routing, sign-in / sign-up / verify
src/app/vault.js         unlock (passphrase / fingerprint), create, lock, auto-lock
src/app/store.js         live sync (parallel decrypt) and saving (encrypt → Firestore)
src/app/grid.js          home page cards (masonry with cached heights)
src/app/editor.js        note dialog: view/edit, preview, counts, undo/redo
src/app/mdtools.js       Markdown toolbar + list continuation
src/app/select.js        multi-select on the home page and its actions
src/app/tags.js          tags on a note, with suggestions
src/app/items.js         cards, gift cards, passwords: the dialog (open, edit, save, convert)
src/app/item-view.js     how they look: coloured card, detail rows, gift card history
src/app/used.js          after copying gift cards: ask whether they are used
src/app/paste-box.js     paste to fill in: recognised text in pieces to tap
src/parse.js             recognising cards, gift cards and passwords in free text
src/app/item-form.js     their form
src/app/share.js         text shared from other apps
src/app/export.js        exports and encrypted backup
src/app/restore.js       restore from an encrypted backup
src/app/wire.js          DOM events + global keyboard shortcuts
src/app/settings.js      settings dialog
src/crypto.js            encryption (PBKDF2 → AES-GCM key wrapping, note encryption)
src/biometric.js         fingerprint unlock (WebAuthn passkey + PRF)
src/history.js           session undo/redo (memory only)
src/search.js            search UI, highlights, match navigation
src/searchcore.js        matching helpers shared with the worker
src/search.worker.js     search worker (killed after 1.5 s)
src/markdown.js          safe Markdown renderer (DOM nodes, no HTML parsing)
src/firebase.js          Firebase init
src/items.js             item types and their rules, recognising shared text
src/dates.js             date formatting
public/share-sw.js       share receiver (service worker for /share only)
src/offline.js           offline access: installs / removes the service worker
src/sw.template.js       the service worker (built into /sw.js by vite.config.js)
src/util.js, icons.js    helpers, SVG icons
src/styles.css           UI
public/                  favicon, PWA manifest + icons
firestore.rules          server-side security
firebase.json            hosting, security headers, auth provider, Firestore location
tests/                   browser test suites (see below)
```

## Tests

```
npm test                    # all suites
npm test -- tags undo       # only some suites
npm run test:rules          # firestore.rules, in the local Firestore emulator
```

`npm test` builds the real app in production mode with Firebase replaced by in-memory fakes
(`tests/fakes/`), serves it on http://localhost:5174 with the exact security headers from
`firebase.json` (CSP, Trusted Types, COOP/COEP), and drives it in headless Chrome with
puppeteer-core. Each run uses a fresh browser profile and never touches the real Firebase
project. Chrome is found automatically; set `CHROME_PATH` to use another Chrome/Chromium.
Screenshots go to `tests/output/` (git-ignored).

Suites (`tests/suites/`): `e2e` (main flows, search, undo, layout, lock), `bio` (fingerprint
unlock with a virtual authenticator), `fallback` (search when the worker can't start),
`info`, `items` (cards and gift cards), `keyboard`, `mobile-search`, `offline` (service worker + cached vault), `phone`,
`restore` (backup restore), `select` (multi-select), `share` (from other apps), `sync` (other devices, unsaved changes), `tags`, `undo`.

The fakes don't apply `firestore.rules`, so `npm run test:rules` (`tests/rules.cjs`) checks those
separately: what the owner may do, what malformed data is refused, and that everyone else is locked
out. It needs the Firebase CLI and Java 21+ (Android Studio's bundled Java is found automatically),
downloads the emulator on first use, and never contacts the real project. Run it before deploying a
rules change.

## Roadmap

See [PLAN.md](PLAN.md#8-roadmap--later): Argon2id, recovery key.
