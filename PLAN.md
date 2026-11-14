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
note {title, body, pinned} ──pad to 256 B──AES-256-GCM(DEK, random 96-bit IV,
                                            AAD = uid + noteId)──────────► ciphertext (stored)
```

- **DEK / KEK split**: changing the passphrase only re-wraps one key. Notes aren't re-encrypted.
- **DEK held as a non-extractable `CryptoKey`** in memory. Page JS can't read the raw key bytes.
- **AAD binding**: a note's ciphertext is tied to its owner and note ID, so the server
  can't swap or replay notes between slots without decryption failing.
- **Length padding**: plaintext is padded to 256-byte blocks so stored sizes reveal less about content.
- **GCM auth tag**: a wrong passphrase or tampered data fails loudly. Nothing is silently corrupted.

## 3. Authentication

- Firebase Auth with **email + password** only. No popups or iframes, so the CSP can stay tight.
- **Email verification is required**. Firestore rules reject unverified tokens.
- **Session-only persistence**: closing the tab signs you out.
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
  and **Trusted Types** required.
- HSTS (2 years, preload), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, a locked-down `Permissions-Policy`, COOP/CORP same-origin.
- The Firebase SDK is **bundled and self-hosted**, so no third-party scripts load at runtime.
- `index.html` is never cached. Hashed assets are immutable.

## 6. App-level protections

- **No `innerHTML` anywhere**. The Markdown renderer builds DOM nodes directly, so stored XSS is impossible by construction.
- Links allow only `http`, `https` and `mailto`, and open with `noopener noreferrer`. No images, so nothing can phone home.
- **`||secret||` syntax**: the value is blurred until you click it. One-click copy, and the **clipboard auto-clears after 30 s**.
  Secrets are masked in the note list previews.
- **Auto-lock** after inactivity (default 5 min, configurable). Also a manual lock (Alt+L).
  Locking wipes the key, the decrypted notes and the editor DOM.
- Browser **spellcheck is disabled** in the editor, because Chrome's "enhanced spellcheck" sends text to Google.
- Plaintext exports need an explicit confirmation.
- localStorage holds only UI preferences (view mode, auto-lock time). Never note data.

---

## 7. Features — v1 (now)

- [x] Sign up / sign in / verify email / reset account password / sign out
- [x] Create vault passphrase (strength meter) / unlock / lock / change passphrase
- [x] Add, edit (autosave), delete (with confirmation), and pin notes
- [x] Search: plain / whole word / regex, case, secret scope, highlights, match navigation, copy matches (worker with 1.5 s timeout)
- [x] Markdown: headings, bold, italic, strikethrough, inline/fenced code, lists, task lists
      (clickable checkboxes), quotes, links, horizontal rules, `||secrets||`
- [x] Home grid of note cards; click = view (tick checkboxes), double-click = edit; Esc closes, Esc on home locks; empty notes never saved; delete with Undo
- [x] Export: note → `.md`, all → `.md`, all → `.json`, **encrypted backup** → `.json`
- [x] Live sync across devices (Firestore listeners)
- [x] Responsive, dark/light theme

## 8. Roadmap — later

- [ ] Import (encrypted backup restore, `.md` files)
- [ ] Tags / folders, trash with undo
- [ ] Argon2id KDF (WASM, self-hosted) as an option alongside PBKDF2
- [ ] Recovery key (a second wrap of the DEK, printed once)
- [ ] TOTP MFA (needs the Identity Platform upgrade; check the free-tier terms)
- [x] PWA (installable) + fingerprint unlock via passkeys (WebAuthn PRF), per device
- [ ] Android app with **Capacitor**, wrapping this same codebase, plus biometric unlock
- [ ] Optional App Check (would need a reCAPTCHA script, which loosens the CSP)

---

## 9. Stack & files

| Path | Purpose |
|---|---|
| `index.html` | App shell (all screens, no inline JS/CSS) |
| `src/main.js` | App logic: auth flow, vault, notes, sync, export, auto-lock |
| `src/crypto.js` | Key derivation, wrapping, note encryption |
| `src/markdown.js` | Safe DOM-based Markdown renderer |
| `src/firebase.js` | Firebase init (session auth, memory-only Firestore cache) |
| `src/util.js`, `src/icons.js` | DOM helpers, toasts, password strength, SVG icons |
| `src/styles.css` | UI |
| `firestore.rules` | Server-side access control and schema validation |
| `firebase.json` | Hosting config and security headers |

Stack: Vite (build), Firebase JS SDK (bundled), vanilla JS. No UI framework, which keeps the attack surface small.

## 10. Free-tier fit (Spark)

Hosting: 10 GB storage, 360 MB/day transfer. Firestore: 1 GiB storage, 50k reads and 20k writes per day.
Auth: email/password is free. Personal use stays far below these limits.

## 11. Deploy steps (summary; details in README)

1. Create a Firebase project. Enable **Email/Password** auth. Create a **Firestore** database (production mode).
2. Add a Web App, then copy its config into `.env.local`.
3. `npm run build`, then `firebase deploy --only hosting,firestore`.
4. Sign up, verify email, and create the vault passphrase.
5. Lock it down: add your UID to the rules allowlist, set `VITE_ALLOW_SIGNUP=false`, redeploy.
6. Restrict the API key to your hosting domain in Google Cloud Console.

## 12. Honest limits (threat model)

Protects against: a database leak, a Firebase/Google insider, a stolen Firebase login,
network snooping, XSS through note content, and casual shoulder-surfing (`||secrets||`).

Does **not** protect against:
- A compromised device: malware, keyloggers, or malicious browser extensions.
- Someone who controls your Firebase project and **deploys modified JS**.
  Guard your Google account with 2FA.
- A weak vault passphrase. An attacker with the ciphertext can try guesses offline. Use 4 or more random words.
- Metadata: the number of notes, their timestamps, and their approximate sizes are visible to the server.
