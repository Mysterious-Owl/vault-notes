# Vault Notes — Plan

A personal, end-to-end encrypted notes app. Hosted for free on Firebase (Spark plan).
Goal: safe enough to store card numbers, passwords, and recovery codes.

---

## 1. Core principle: zero-knowledge

Firebase (Google), anyone with database access, and anyone who steals your Firebase
login **only ever see ciphertext**. Notes are encrypted and decrypted **in the browser**.

Two separate secrets:

| Secret | What it does | Who sees it |
|---|---|---|
| **Account password** | Signs you in to Firebase Auth | Firebase |
| **Vault passphrase** | Derives the key that decrypts your notes | **Nobody. It never leaves the device** |

> ⚠️ If you forget the vault passphrase, your notes are gone for good. That is the price
> of real zero-knowledge. Keep an encrypted backup and write the passphrase down somewhere safe.

---

## 2. Crypto design (Web Crypto API, no third-party crypto)

```
vault passphrase ──PBKDF2-SHA256 (600,000 iters, 16-byte random salt)──► KEK (AES-256)
random 256-bit DEK ──AES-256-GCM wrap with KEK (AAD = uid)──────────────► wrappedKey (stored)
note {title, body, pinned, tags?, item? (card / gift card), created, modified}
        ──pad to 256 B──AES-256-GCM(DEK, random 96-bit IV, AAD = uid + noteId)──► ciphertext (stored)

optional, per device (fingerprint unlock):
passkey ──WebAuthn PRF(salt), after biometric──► 32 bytes ──HKDF──► device KEK
DEK ──AES-256-GCM wrap with device KEK──► stored in that device's localStorage only
```

- **DEK / KEK split**: changing the passphrase only re-wraps one key. Notes aren't re-encrypted.
- **DEK held as a non-extractable `CryptoKey`** in memory. Page JS can't read the raw key bytes.
- **AAD binding**: a note's ciphertext is tied to its owner and note ID, so the server
  can't swap or replay notes between slots without decryption failing.
- **Length padding**: plaintext is padded to 256-byte blocks so stored sizes reveal less about content.
- **GCM auth tag**: a wrong passphrase or tampered data fails loudly. Nothing is silently corrupted.
- **Note dates live inside the ciphertext** (`created` / `modified`). The server's own
  `createdAt` / `updatedAt` are just write times.

## 3. Authentication

- Firebase Auth with **email + password** only. No popups or iframes, so the CSP can stay tight.
- **Email verification is required**. Firestore rules reject unverified tokens.
- **Session-only persistence**: closing the tab signs you out. Exception: a device where you
  turn on **fingerprint unlock** stays signed in (notes still need the fingerprint to decrypt).
- **Fingerprint / face unlock** (opt-in, per device): WebAuthn passkey + PRF extension, see §2.
  The passphrase is never stored; it keeps working everywhere.
- **Re-authentication** with the account password is required to change the vault passphrase.
  Rules enforce a login within the last 10 minutes.
- Generic error messages (no account enumeration). Firebase throttles brute-force attempts.
- Unlock attempts back off exponentially on the client.
- Optional **single-user lock**: put your UID in the Firestore rules allowlist, and nobody
  else can use the backend even if they sign up.
- `VITE_ALLOW_SIGNUP=false` hides the sign-up UI after your account exists.

## 4. Firestore security rules

```
/users/{uid}                 vault record (salt, iterations, wrapped key)
/users/{uid}/notes/{noteId}  { v, iv, ct, createdAt, updatedAt }
```

- Only the verified owner, signed in with the password provider, can read or write their own path.
- Strict schema: exact keys, types, base64 sizes, ciphertext ≤ 900 KB.
- `updatedAt` must equal server time. `createdAt` can't change after creation.
- The vault doc can't be deleted or listed. Updates need a recent login.
- Everything else is denied by default.
- `ct`/`iv` are excluded from indexing.

## 5. Hosting hardening (firebase.json headers)

- **CSP**: `default-src 'none'`, `script-src 'self'`, `style-src 'self'`. No inline scripts or styles.
  Network access is allowed only to the Firebase Auth and Firestore endpoints.
  Also `frame-ancestors 'none'`, `form-action 'none'`, `base-uri 'none'`, `object-src 'none'`,
  `worker-src 'self'` (the search worker), and **Trusted Types** required with only two named
  policies allowed (`vn-search-worker` and `vn-sw`, which accept exactly the search worker's and
  the service worker's URL).
  `connect-src` lists only the three Firebase endpoints.
- HSTS with preload (Firebase Hosting caps `max-age` at 1 year), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP/CORP same-origin + COEP `require-corp`
  (cross-origin isolated: a separate process, no cross-origin embeds), and a
  locked-down `Permissions-Policy` (everything off except WebAuthn and, for the Paste button, clipboard reading).
- The Firebase SDK is **bundled and self-hosted**, so no third-party scripts load at runtime.
- `index.html` is never cached. Hashed assets (`/assets/`) are immutable. The search worker lives in
  `/worker/` with `no-cache`: under COEP a worker must carry the *current* headers, so a cached
  copy from before a header change must never be reused (it would fail to load).

## 6. App-level protections

- **No `innerHTML` anywhere**. The Markdown renderer builds DOM nodes directly, so stored XSS is impossible by construction.
- Links allow only `http`, `https` and `mailto`, and open with `noopener noreferrer`. No images, so nothing can phone home.
- **`||secret||` syntax**: the value is blurred until you click it. One-click copy, and the **clipboard auto-clears after 30 s**.
  Secrets stay blurred on the home cards and are masked (`••••`) in search snippets.
- **Auto-lock** after inactivity (default 5 min, configurable). Manual lock: click the logo, Esc on
  the home page, or Alt+L. Locking wipes the key, decrypted notes, cards, editor DOM and the search worker.
- **Search** runs in a Web Worker that is killed after 1.5 s, so a catastrophic regex can't freeze the app.
  Search terms are never stored.
- Browser **spellcheck is disabled** in the editor, because Chrome's "enhanced spellcheck" sends text to Google.
- Plaintext exports need an explicit confirmation.
- localStorage holds only UI preferences (layout, auto-lock time, search toggles) and, on devices with
  fingerprint unlock, the passkey-wrapped vault key. Never note data or search terms.
- **Shared text stays on the device**: Android hands it over as a POST to `/share`. A tiny service worker (`/share-sw.js`, scope `/share` only, on every device) answers it, holds the text in memory for up to a minute and caches nothing. Without that worker (e.g. site data cleared, then shared before opening the app) the browser would send that one text to the web host over HTTPS.
- Any website can post text to `/share`, so shared text is never saved without you choosing to.
- **Offline service worker only when asked**: by default nothing is cached, so the PWA always loads the latest deployed code. With *Offline access* on, /sw.js (generated at build time with the exact file list) caches the app files, serves the page network-first (cached copy only when offline), and Firestore keeps encrypted documents in IndexedDB.

---

## 7. Features — v1 (now)

- [x] Sign up / sign in / verify email / reset account password / sign out
- [x] Create vault passphrase (strength meter) / unlock / lock / change passphrase
- [x] Session undo/redo per note (memory only, wiped on lock); character/word count incl. selection
- [x] Add (floating **+**), edit (autosave), pin and delete notes. Delete is instant with **Undo**;
      empty / whitespace-only notes are never saved
- [x] Home grid of note cards (masonry; grid or list in Settings); click = view (tick checkboxes),
      double-click = edit; Esc closes a note, Esc on the home page locks
- [x] Search: plain / whole word / regex, case, clear (✕), highlights, match navigation,
      copy matches (worker with 1.5 s timeout); compact bar that expands with an options line
- [x] Markdown: headings, bold, italic, strikethrough, inline/fenced code, lists, task lists
      (clickable checkboxes), quotes, links, horizontal rules, `||secrets||`
- [x] Export: note → `.md`, all → `.md`, all → `.json`, **encrypted backup** → `.json`
- [x] Restore from an encrypted backup (adds missing notes, never overwrites; works across vaults)
- [x] Passwords (generator, strength); convert existing notes to a card, gift card or password
- [x] Credit / debit cards and gift cards (balance, expiry, mark as used), filters on the home page
- [x] Share text from other Android apps into a note, card or gift card
- [x] Tags with suggestions, encrypted with the note and searchable
- [x] Installable PWA + fingerprint/face unlock per device (WebAuthn passkeys + PRF)
- [x] Live sync across devices (Firestore listeners)
- [x] Responsive (2-column grid on phones), dark/light theme

## 8. Roadmap — later

- [ ] Import `.md` files
- [ ] Folders, trash
- [ ] Argon2id KDF (WASM, self-hosted) as an option alongside PBKDF2
- [ ] Recovery key (a second wrap of the DEK, printed once)
- [ ] TOTP MFA (needs the Identity Platform upgrade; check the free-tier terms)
- [x] Optional offline mode (service worker + Firestore IndexedDB cache), per device in Settings
- [ ] Native Android app (Capacitor) only if the PWA falls short
- [ ] Optional App Check (would need a reCAPTCHA script, which loosens the CSP)

---

## 9. Stack & files

| Path | Purpose |
|---|---|
| `index.html` | App shell (all screens and dialogs, no inline JS/CSS) |
| `src/main.js` | Entry point: boot + module overview |
| `src/app/*.js` | App modules: `state`, `ui`, `auth`, `vault`, `store` (sync/saving), `grid` (home), `editor` (note dialog, undo/redo), `mdtools`, `select`, `tags`, `items` + `item-view` + `item-form`, `share`, `export`, `restore`, `wire` (events/shortcuts), `settings` |
| `src/crypto.js` | Key derivation, key wrapping, note encryption |
| `src/biometric.js` | Fingerprint unlock: passkey + PRF → device key wrapping the vault key |
| `src/history.js` | Per-note undo/redo for the session (memory only) |
| `src/search.js` | Search UI, highlights (CSS Custom Highlight API), match navigation |
| `src/searchcore.js` | Pure matching helpers (shared with the worker) |
| `src/search.worker.js` | Runs searches off the main thread (killed after 1.5 s) |
| `src/markdown.js` | Safe DOM-based Markdown renderer |
| `src/firebase.js` | Firebase init (session or per-device persistence, memory-only Firestore cache) |
| `src/items.js` | Item types (card, gift card, password) and their rules (no DOM) |
| `src/parse.js` | Recognising cards, gift cards and passwords in pasted or shared text (no DOM) |
| `public/share-sw.js` | Share receiver: keeps shared text on the device |
| `src/offline.js`, `src/sw.template.js` | Offline access: service worker setup and the worker itself |
| `src/util.js`, `src/icons.js` | DOM helpers, toasts, password strength, SVG icons |
| `src/styles.css` | UI |
| `public/` | Favicon, PWA manifest and icons |
| `firestore.rules` | Server-side access control and schema validation |
| `firebase.json` | Hosting config, security headers, auth provider, Firestore location |

Stack: Vite (build), Firebase JS SDK (bundled), vanilla JS. No UI framework, which keeps the attack surface small.

## 10. Performance

- The Firebase SDK is its own long-cached file (~170 KB gzip); the app code is ~25 KB gzip, so a
  deploy only re-downloads the small part.
- Unlock decrypts all notes in parallel (Web Crypto runs off the main thread).
- The home grid caches each card's DOM and measured height; new cards are measured in one layout pass, and only cards that change place are moved.
- A note's own save coming back from the server doesn't redraw anything; word counts of long notes wait for a pause in typing.
- Search runs in a worker; the open note re-renders once per change.

## 11. Free-tier fit (Spark)

Hosting: 10 GB storage, 360 MB/day transfer. Firestore: 1 GiB storage, 50k reads and 20k writes per day.
Auth: email/password is free. Personal use stays far below these limits.

## 12. Deploy steps (summary; details in README)

1. Create a Firebase project. Enable **Email/Password** auth. Create a **Firestore** database (production mode).
2. Add a Web App, then copy its config into `.env.local`.
3. `npm run deploy` (builds, then deploys hosting + Firestore rules/indexes).
4. Sign up, verify email, and create the vault passphrase.
5. Lock it down: add your UID to the rules allowlist, set `VITE_ALLOW_SIGNUP=false`, redeploy.
6. Restrict the API key to your hosting domain in Google Cloud Console.

## 13. Honest limits (threat model)

Protects against: a database leak, a Firebase/Google insider, a stolen Firebase login,
network snooping, XSS through note content, and casual shoulder-surfing (`||secrets||`).

Does **not** protect against:
- A compromised device: malware, keyloggers, or malicious browser extensions.
- Someone who controls your Firebase project and **deploys modified JS**.
  Guard your Google account with 2FA.
- A weak vault passphrase. An attacker with the ciphertext can try guesses offline. Use 4 or more random words.
- Metadata: the number of notes, when they were written, and their approximate sizes are visible to the server.
- An unlocked phone in someone else's hands while the vault is unlocked (auto-lock limits the window).
