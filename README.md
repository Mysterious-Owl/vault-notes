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
Edit `.firebaserc` and replace `YOUR_FIREBASE_PROJECT_ID` with your project ID.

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

| Action | How |
|---|---|
| New note | **New** button or <kbd>Alt</kbd>+<kbd>N</kbd> |
| Hide a sensitive value | `||4111 1111 1111 1111||` or select text → **Secret** (<kbd>Alt</kbd>+<kbd>H</kbd>) |
| Reveal / copy a secret | Click it to reveal. Use the copy icon to copy (the clipboard clears after 30 s) |
| Edit / Split / Preview | Toolbar toggle or <kbd>Alt</kbd>+<kbd>P</kbd> |
| Bold / italic / link | <kbd>Ctrl</kbd>+<kbd>B</kbd> / <kbd>Ctrl</kbd>+<kbd>I</kbd> / <kbd>Alt</kbd>+<kbd>K</kbd> |
| Checklists | `- [ ] item`. Click checkboxes in preview to tick them |
| Lock now | Lock icon or <kbd>Alt</kbd>+<kbd>L</kbd> |
| Auto-lock | Settings → 1 to 30 minutes of inactivity (default 5) |
| Export | Download icon → this note `.md`, all `.md`, all `.json`, or **Encrypted backup** |
| Import old notes | Settings → **Import** → choose the OnePlus Notes CSV/TSV export → review → Import (one-time; re-running skips already-imported notes) |
| Change passphrase | Settings (needs your account password and the current passphrase) |

Markdown supported: headings, **bold**, *italic*, ~~strike~~, `inline code`, fenced code blocks,
bullet/numbered/task lists (nested), quotes, links, horizontal rules. Images are intentionally
**not** supported, so nothing in a note can load external content.

**Backups:** download an *Encrypted backup* regularly and keep it somewhere safe. It's useless
without your passphrase. The file includes the full decryption scheme, so it can be restored
independently of this app.

## Security summary

- **AES-256-GCM** per note, random IV, AAD bound to `uid` + `noteId`, and length padding.
- **PBKDF2-SHA256, 600k iterations** turns the passphrase into a key-encryption key that wraps a random data key.
  The session key is **non-extractable**.
- **Firestore rules**: owner-only, verified email, password provider, strict schema, server timestamps.
  Passphrase changes require a login within the last 10 minutes. Default deny.
- **Hosting headers**: strict CSP (`script-src 'self'`, no inline code, connections only to Firebase, Trusted Types),
  HSTS preload, no framing, no referrer, locked Permissions-Policy, COOP/CORP.
- **App**: no `innerHTML` anywhere (the Markdown is rendered to DOM nodes), session-only login,
  memory-only Firestore cache, spellcheck off (cloud spellcheckers can't see notes), auto-lock,
  clipboard auto-clear, and plaintext exports must be confirmed.

**Not covered:** a compromised device or malicious browser extension, a weak passphrase,
or someone who takes over your Google/Firebase account and deploys modified code.
Use a clean browser profile with no extensions for this site if you store card numbers.

## Project layout

```
index.html            app shell (no inline JS/CSS)
src/main.js           app logic
src/crypto.js         encryption
src/markdown.js       safe Markdown renderer
src/firebase.js       Firebase init
src/util.js, icons.js helpers
src/styles.css        UI
firestore.rules       server-side security
firebase.json         hosting + security headers
```

## Roadmap

See [PLAN.md](PLAN.md#8-roadmap--later): import/restore, tags, Argon2id, recovery key, PWA, and
an Android app via Capacitor (reusing this code).
