// npm run test:rules: check firestore.rules in the local Firestore emulator (never the real project).
// Needs the Firebase CLI and Java 21+; Android Studio's bundled Java is used if none is on PATH.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const PROJECT = 'demo-vault-notes'; // "demo-" projects can't reach real Firebase resources

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const env = { ...process.env };
  if (spawnSync('java', ['-version']).error) {
    const jbr = [
      'C:/Program Files/Android/Android Studio/jbr/bin',
      '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin',
    ].find((d) => fs.existsSync(d));
    if (!jbr) { console.error('Java 21+ is needed for the Firestore emulator. Install it and try again.'); process.exit(1); }
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    env[key] = jbr + path.delimiter + (env[key] || '');
  }
  const r = spawnSync(`firebase emulators:exec --only firestore --project ${PROJECT} "node tests/rules.cjs"`, { cwd: root, env, stdio: 'inherit', shell: true });
  process.exit(r.status ?? 1);
}

const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, setLogLevel, Timestamp, updateDoc } = require('firebase/firestore');

let pass = 0, fail = 0;
const test = async (name, promise) => {
  try { await promise; pass++; console.log(`PASS ${name}`); } catch (e) { fail++; console.log(`FAIL ${name} — ${e.message}`); }
};
const ok = (name, p) => test(name, assertSucceeds(p));
const no = (name, p) => test(name, assertFails(p));

(async () => {
  setLogLevel('silent'); // denied requests are expected here
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const uid = rules.replace(/\/\/.*$/gm, '').match(/request\.auth\.uid in \['([^']+)'\]/)?.[1];
  if (!uid) throw new Error('No allowed UID found in firestore.rules: the single-user lock is off.');
  const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules } });

  const now = Math.floor(Date.now() / 1000);
  const as = (id, { verified = true, provider = 'password', loginAgo = 10 } = {}) => env.authenticatedContext(id, {
    email_verified: verified, auth_time: now - loginAgo, firebase: { sign_in_provider: provider },
  }).firestore();
  const me = as(uid);
  const strangers = {
    'signed-out visitor': env.unauthenticatedContext().firestore(),
    'another account': as('someone-else'),
    'unverified email': as(uid, { verified: false }),
    'other sign-in provider': as(uid, { provider: 'google.com' }),
  };

  const ts = serverTimestamp();
  const old = Timestamp.fromMillis(1_600_000_000_000);
  const vault = { v: 1, kdf: 'PBKDF2-SHA256', iter: 600000, salt: 'A'.repeat(24), wrapIv: 'A'.repeat(16), wrappedKey: 'A'.repeat(64), createdAt: ts, updatedAt: ts };
  const note = { v: 1, iv: 'A'.repeat(16), ct: 'A'.repeat(400), createdAt: ts, updatedAt: ts };
  const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
  const V = (db, id = uid) => doc(db, 'users', id);
  const N = (db, n, id = uid) => doc(db, 'users', id, 'notes', n);

  // ----- vault record -----
  for (const [name, change] of Object.entries({
    'extra field': { hint: 'x' }, 'too few KDF rounds': { iter: 1000 }, 'unknown KDF': { kdf: 'MD5' },
    'salt that is not base64': { salt: '!'.repeat(24) }, 'client-made date': { createdAt: old },
  })) await no(`vault refused: ${name}`, setDoc(V(me), { ...vault, ...change }));
  await no('vault refused: missing field', setDoc(V(me), without(vault, 'salt')));
  await ok('owner creates the vault', setDoc(V(me), vault));
  await ok('owner reads the vault', getDoc(V(me)));
  const rewrap = { salt: 'B'.repeat(24), updatedAt: ts };
  await ok('passphrase change after a recent login', updateDoc(V(me), rewrap));
  await no('passphrase change with an old login', updateDoc(V(as(uid, { loginAgo: 3600 })), rewrap));
  await no('vault creation date is fixed', updateDoc(V(me), { ...rewrap, createdAt: ts }));
  await no('vault cannot be deleted', deleteDoc(V(me)));
  await no('vaults cannot be listed', getDocs(collection(me, 'users')));

  // ----- notes -----
  await ok('owner creates a note', setDoc(N(me, 'n1'), note));
  await ok('owner reads a note', getDoc(N(me, 'n1')));
  await ok('owner lists notes', getDocs(collection(me, 'users', uid, 'notes')));
  await ok('owner edits a note (even long after login)', updateDoc(N(as(uid, { loginAgo: 86400 }), 'n1'), { ct: 'B'.repeat(400), updatedAt: ts }));
  await ok('largest note the app sends is accepted', setDoc(N(me, 'big'), { ...note, ct: 'A'.repeat(880000) }));
  for (const [name, change] of Object.entries({
    'plaintext field': { title: 'hi' }, 'wrong version': { v: 2 }, 'bad IV size': { iv: 'AAAA' },
    'too large': { ct: 'A'.repeat(900001) }, 'client-made date': { createdAt: old },
  })) await no(`note refused: ${name}`, setDoc(N(me, 'x'), { ...note, ...change }));
  await no('note refused: missing field', setDoc(N(me, 'x'), without(note, 'iv')));
  await no('note refused: id too long', setDoc(N(me, 'x'.repeat(65)), note));
  await no('note creation date is fixed', updateDoc(N(me, 'n1'), { createdAt: ts, updatedAt: ts }));
  await no('note edit needs the server time', updateDoc(N(me, 'n1'), { ct: 'C'.repeat(400) }));

  // ----- everyone else -----
  for (const [who, db] of Object.entries(strangers)) {
    await no(`${who}: read vault`, getDoc(V(db)));
    await no(`${who}: list notes`, getDocs(collection(db, 'users', uid, 'notes')));
    await no(`${who}: write note`, setDoc(N(db, 'evil'), note));
    await no(`${who}: delete note`, deleteDoc(N(db, 'n1')));
  }
  await no('another account cannot create its own vault', setDoc(V(strangers['another account'], 'someone-else'), vault));
  await no('other collections are closed', setDoc(doc(me, 'other', 'x'), { a: 1 }));

  await ok('owner deletes a note', deleteDoc(N(me, 'n1')));

  await env.cleanup();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
