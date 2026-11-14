import './styles.css';
import {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut,
  reauthenticateWithCredential, EmailAuthProvider,
  applyActionCode, verifyPasswordResetCode, confirmPasswordReset,
} from 'firebase/auth';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection,
  query, orderBy, onSnapshot, serverTimestamp,
} from 'firebase/firestore';
import { getServices } from './firebase.js';
import { createVault, unlockVault, rewrapVault, encryptJson, decryptJson, noteAad } from './crypto.js';
import { renderMarkdown, snippet } from './markdown.js';
import { decodeFile, parseOnePlusExport } from './importer.js';
import { $, $$, h, sleep, toast, copySensitive, strength, bindMeter, fmtDate, fmtFull, download, slug, today } from './util.js';
import { icon, mountIcons } from './icons.js';

const ALLOW_SIGNUP = import.meta.env.VITE_ALLOW_SIGNUP !== 'false';
const SCREENS = ['loading', 'error', 'action', 'auth', 'verify', 'vault', 'app'];
const MAX_CT = 880_000; // keep under the 900 KB rule limit
const VIEWS = ['edit', 'split', 'preview'];

let auth, db;

// ---------- preferences (UI only — never note data) ----------
const prefs = (() => {
  const d = { view: 'edit', autolock: 5 };
  try { return { ...d, ...JSON.parse(localStorage.getItem('vn-prefs') || '{}') }; } catch { return d; }
})();
const savePrefs = () => { try { localStorage.setItem('vn-prefs', JSON.stringify({ view: prefs.view, autolock: prefs.autolock })); } catch { /* ignore */ } };

// ---------- state ----------
const S = {
  user: null,
  vault: null,       // vault record (salt, iter, wrapped key)
  key: null,         // non-extractable AES-GCM CryptoKey (only while unlocked)
  epoch: 0,          // bumps on lock; stale async work checks it
  notes: new Map(),  // id -> {id,title,body,pinned,createdAt,updatedAt,broken?}
  currentId: null,
  dirty: false,
  saveTimer: null,
  saveChain: Promise.resolve(),
  pending: 0,
  unsub: null,
  snapQueue: Promise.resolve(),
  lastActivity: Date.now(),
  idleTimer: null,
  failedUnlocks: 0,
  pendingAuthMsg: null,
  listRaf: 0,
  previewRaf: 0,
};

// ---------- boot ----------
main();

function main() {
  mountIcons(document);
  try {
    ({ auth, db } = getServices());
  } catch (e) {
    $('#error-text').textContent = e.message;
    showScreen('error');
    return;
  }
  wireCommon();
  wireAuth();
  wireVault();
  wireApp();
  wireSettings();
  wireImport();
  const action = readActionLink();
  if (action) handleAction(action).catch(fatal);
  onAuthStateChanged(auth, (user) => route(user).catch(fatal));
}

// ---------- email action links (?mode=verifyEmail|resetPassword&oobCode=…) ----------
function readActionLink() {
  const params = new URLSearchParams(location.search);
  // Tolerate links mangled by email clients/scanners ("&amp;oobCode=…").
  const get = (k) => params.get(k) ?? params.get(`amp;${k}`);
  const mode = get('mode');
  const code = get('oobCode');
  if (!mode && !code) return null;
  // Remove the one-time code from the address bar and history right away.
  history.replaceState(null, '', location.pathname);
  return { mode, code };
}

function actionView({ title, text = '', kind = 'info', cont = false }) {
  $('#action-title').textContent = title;
  $('#action-text').textContent = text;
  $('#action-status').dataset.kind = kind;
  $('#btn-action-continue').hidden = !cont;
}

async function handleAction({ mode, code }) {
  S.inAction = true;
  showScreen('action');
  const linkError = (e) => {
    const expired = ['auth/expired-action-code', 'auth/invalid-action-code'].includes(e?.code);
    actionView({
      title: 'Link not valid',
      text: expired ? 'This link has expired or was already used. Request a new one from the app.' : authError(e),
      kind: 'error',
      cont: true,
    });
  };
  if (!code || !['verifyEmail', 'resetPassword'].includes(mode)) {
    return actionView({ title: 'Link not valid', text: 'This link is incomplete or not supported. Request a new one from the app.', kind: 'error', cont: true });
  }

  if (mode === 'verifyEmail') {
    try {
      await applyActionCode(auth, code);
      if (auth.currentUser) {
        await auth.currentUser.reload();
        await auth.currentUser.getIdToken(true);
      }
      actionView({
        title: 'Email verified ✓',
        text: 'You can continue here, or go back to the tab where you signed up and click “I’ve verified my email”.',
        kind: 'ok',
        cont: true,
      });
    } catch (e) {
      linkError(e);
    }
    return;
  }

  // resetPassword
  let email;
  try {
    email = await verifyPasswordResetCode(auth, code);
  } catch (e) {
    return linkError(e);
  }
  actionView({ title: 'Reset account password' });
  $('#reset-email').textContent = email;
  const form = $('#form-reset');
  form.hidden = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const m = $('#action-msg');
    const pw = form.password.value;
    if (pw.length < 12) return msg(m, 'Use at least 12 characters.');
    if (strength(pw).score < 2) return msg(m, 'That password is too easy to guess.');
    if (pw !== form.confirm.value) return msg(m, 'Passwords do not match.');
    const btn = form.querySelector('[type=submit]');
    busy(btn, true, 'Saving…');
    try {
      await confirmPasswordReset(auth, code, pw);
      form.reset();
      form.hidden = true;
      msg(m, '');
      actionView({ title: 'Password changed ✓', text: 'Sign in with your new account password. Your vault passphrase is unchanged.', kind: 'ok', cont: true });
    } catch (err) {
      if (['auth/expired-action-code', 'auth/invalid-action-code'].includes(err?.code)) { form.hidden = true; linkError(err); }
      else msg(m, authError(err));
    } finally {
      busy(btn, false, 'Saving…');
    }
  };
}

function fatal(err) {
  console.error(err);
  $('#error-text').textContent = 'Unexpected error. Please reload the page.';
  showScreen('error');
}

function showScreen(name) {
  for (const s of SCREENS) $(`#screen-${s}`).hidden = s !== name;
}

function msg(el, text, kind = 'error') {
  el.textContent = text || '';
  el.dataset.kind = kind;
}

function busy(btn, on, label) {
  if (on) {
    btn.dataset.label = btn.textContent;
    btn.disabled = true;
    btn.classList.add('busy');
    if (label) btn.lastChild.textContent = label;
  } else {
    btn.disabled = false;
    btn.classList.remove('busy');
    if (btn.dataset.label && label) btn.lastChild.textContent = btn.dataset.label;
  }
}

// ---------- routing ----------
async function route(user) {
  if (S.key) await lock(null, true);
  S.user = user;
  S.vault = null;
  if (S.inAction) return; // an email-link screen is showing; "Continue" resumes routing

  if (!user) {
    resetForms();
    showScreen('auth');
    if (S.pendingAuthMsg) { msg($('#auth-msg'), S.pendingAuthMsg); S.pendingAuthMsg = null; }
    return;
  }

  if (!user.emailVerified) {
    $('#verify-email').textContent = user.email;
    msg($('#verify-msg'), '');
    showScreen('verify');
    return;
  }

  showScreen('loading');
  // Make sure the ID token carries email_verified=true (required by the rules).
  const tok = await user.getIdTokenResult();
  if (tok.claims.email_verified !== true) await user.getIdToken(true);

  let snap;
  try {
    snap = await getDoc(vaultRef());
  } catch (e) {
    if (e.code === 'permission-denied') {
      S.pendingAuthMsg = 'This account is not authorized to use this vault.';
      await signOut(auth);
      return;
    }
    throw e;
  }

  $('#vault-email').textContent = user.email;
  if (snap.exists()) {
    S.vault = snap.data();
    showVault('unlock');
  } else {
    showVault('setup');
  }
}

const vaultRef = () => doc(db, 'users', S.user.uid);
const notesCol = () => collection(db, 'users', S.user.uid, 'notes');
const noteRef = (id) => doc(db, 'users', S.user.uid, 'notes', id);

function resetForms() {
  for (const f of $$('form')) f.reset();
  for (const m of $$('.form-msg')) msg(m, '');
  for (const m of $$('.meter')) { m.dataset.score = '0'; m.querySelector('.meter-label').textContent = ''; }
}

// ---------- common UI wiring ----------
function wireCommon() {
  // show/hide password toggles
  for (const btn of $$('.pw-toggle')) {
    btn.addEventListener('click', () => {
      const input = btn.parentElement.querySelector('input');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
      btn.setAttribute('aria-label', show ? 'Hide' : 'Show');
    });
  }
  bindMeter($('#form-signup [name=password]'), $('#signup-meter'));
  bindMeter($('#form-setup [name=passphrase]'), $('#setup-meter'));
  bindMeter($('#form-passphrase [name=next]'), $('#change-meter'));
  bindMeter($('#form-reset [name=password]'), $('#reset-meter'));
  $('#btn-action-continue').addEventListener('click', () => {
    S.inAction = false;
    route(auth.currentUser).catch(fatal);
  });
}

// ---------- auth ----------
function authError(e) {
  switch (e?.code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'Email or password is incorrect.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a while and try again.';
    case 'auth/email-already-in-use':
      return 'Could not create the account. Try signing in instead.';
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return 'That password does not meet the requirements.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection.';
    case 'auth/user-disabled':
      return 'This account is disabled.';
    case 'auth/admin-restricted-operation':
    case 'auth/operation-not-allowed':
      return 'Sign-up is disabled for this app.';
    default:
      console.error(e);
      return 'Something went wrong. Please try again.';
  }
}

function wireAuth() {
  const tabs = $$('#auth-tabs .tab');
  if (!ALLOW_SIGNUP) $('#auth-tabs').hidden = true;
  for (const t of tabs) {
    t.addEventListener('click', () => {
      for (const o of tabs) {
        const on = o === t;
        o.classList.toggle('active', on);
        o.setAttribute('aria-selected', String(on));
      }
      $('#form-signin').hidden = t.dataset.tab !== 'signin';
      $('#form-signup').hidden = t.dataset.tab !== 'signup';
      msg($('#auth-msg'), '');
    });
  }

  $('#form-signin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const email = f.email.value.trim();
    const password = f.password.value;
    if (!email || !password) return msg($('#auth-msg'), 'Enter your email and password.');
    const btn = f.querySelector('[type=submit]');
    busy(btn, true, 'Signing in…');
    msg($('#auth-msg'), '');
    try {
      await signInWithEmailAndPassword(auth, email, password);
      f.password.value = '';
    } catch (err) {
      msg($('#auth-msg'), authError(err));
    } finally {
      busy(btn, false, 'Signing in…');
    }
  });

  $('#form-signup').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ALLOW_SIGNUP) return;
    const f = e.currentTarget;
    const email = f.email.value.trim();
    const pw = f.password.value;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return msg($('#auth-msg'), 'Enter a valid email address.');
    if (pw.length < 12) return msg($('#auth-msg'), 'Use at least 12 characters.');
    if (strength(pw).score < 2) return msg($('#auth-msg'), 'That password is too easy to guess.');
    if (pw !== f.confirm.value) return msg($('#auth-msg'), 'Passwords do not match.');
    const btn = f.querySelector('[type=submit]');
    busy(btn, true, 'Creating…');
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, pw);
      await sendEmailVerification(cred.user);
      f.reset();
    } catch (err) {
      msg($('#auth-msg'), authError(err));
    } finally {
      busy(btn, false, 'Creating…');
    }
  });

  $('#btn-forgot').addEventListener('click', async () => {
    const email = $('#form-signin [name=email]').value.trim();
    if (!email) return msg($('#auth-msg'), 'Enter your email above first.');
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      if (err?.code === 'auth/network-request-failed') return msg($('#auth-msg'), authError(err));
    }
    msg($('#auth-msg'), 'If an account exists for that email, a reset link is on its way. (This resets your account password only — not your vault passphrase.)', 'ok');
  });

  // verify screen
  $('#btn-verified').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    busy(btn, true, 'Checking…');
    try {
      await auth.currentUser.reload();
      if (auth.currentUser.emailVerified) {
        await auth.currentUser.getIdToken(true);
        await route(auth.currentUser);
      } else {
        msg($('#verify-msg'), 'Not verified yet. Click the link in the email, then try again.');
      }
    } catch (err) {
      msg($('#verify-msg'), authError(err));
    } finally {
      busy(btn, false, 'Checking…');
    }
  });
  $('#form-paste-link').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = e.currentTarget.link.value;
    const code = raw.match(/oobCode(?:=|%3D)([A-Za-z0-9_-]{10,})/)?.[1];
    e.currentTarget.reset();
    if (!code) return msg($('#verify-msg'), 'That doesn’t look like a verification link.');
    handleAction({ mode: 'verifyEmail', code }).catch(fatal);
  });

  $('#btn-resend').addEventListener('click', async () => {
    try {
      await sendEmailVerification(auth.currentUser);
      msg($('#verify-msg'), 'Verification email sent.', 'ok');
    } catch (err) {
      msg($('#verify-msg'), authError(err));
    }
  });
  $('#btn-verify-signout').addEventListener('click', () => signOut(auth));
}

// ---------- vault ----------
function showVault(mode) {
  $('#form-unlock').hidden = mode !== 'unlock';
  $('#form-setup').hidden = mode !== 'setup';
  showScreen('vault');
  setTimeout(() => $(mode === 'unlock' ? '#form-unlock [name=passphrase]' : '#form-setup [name=passphrase]').focus(), 50);
}

function wireVault() {
  $('#form-unlock').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const pass = f.passphrase.value;
    if (!pass) return;
    const btn = f.querySelector('[type=submit]');
    busy(btn, true, 'Unlocking…');
    msg($('#vault-msg'), '');
    try {
      const key = await unlockVault(pass, S.vault, S.user.uid);
      f.reset();
      S.failedUnlocks = 0;
      enterApp(key);
    } catch (err) {
      S.failedUnlocks++;
      const wait = Math.min(500 * 2 ** (S.failedUnlocks - 1), 30_000);
      msg($('#vault-msg'), err?.name === 'OperationError' ? 'Incorrect passphrase.' : (err.message || 'Could not unlock.'));
      f.passphrase.select();
      f.classList.add('shake');
      setTimeout(() => f.classList.remove('shake'), 400);
      await sleep(wait);
    } finally {
      busy(btn, false, 'Unlocking…');
    }
  });

  $('#form-setup').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const pass = f.passphrase.value;
    const m = $('#vault-msg');
    if (pass.length < 12) return msg(m, 'Use at least 12 characters (longer is better).');
    if (strength(pass).score < 3) return msg(m, 'Too weak. Try 4–6 random words, or add length and variety.');
    if (pass !== f.confirm.value) return msg(m, 'Passphrases do not match.');
    if (!f.ack.checked) return msg(m, 'Please confirm you understand it cannot be recovered.');
    const btn = f.querySelector('[type=submit]');
    busy(btn, true, 'Creating vault…');
    msg(m, '');
    try {
      // Guard against overwriting an existing vault from another tab/device.
      const existing = await getDoc(vaultRef());
      if (existing.exists()) {
        S.vault = existing.data();
        f.reset();
        showVault('unlock');
        return msg(m, 'A vault already exists for this account. Unlock it with its passphrase.');
      }
      const { record, key } = await createVault(pass, S.user.uid);
      await setDoc(vaultRef(), { ...record, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      S.vault = record;
      f.reset();
      enterApp(key);
      toast('Vault created. Remember your passphrase!', 'ok', 5000);
    } catch (err) {
      console.error(err);
      msg(m, 'Could not create the vault. Please try again.');
    } finally {
      busy(btn, false, 'Creating vault…');
    }
  });

  $('#btn-vault-signout').addEventListener('click', () => signOut(auth));
}

function enterApp(key) {
  S.key = key;
  S.epoch++;
  S.notes.clear();
  S.currentId = null;
  msg($('#vault-msg'), '');
  closeEditor(true);
  setView(prefs.view);
  showScreen('app');
  startSync();
  startIdle();
}

async function lock(message, silent = false) {
  if (!S.key) return;
  saveNow();
  await Promise.race([S.saveChain, sleep(2500)]);
  S.epoch++;
  S.unsub?.();
  S.unsub = null;
  S.key = null;
  S.notes.clear();
  S.currentId = null;
  S.dirty = false;
  clearTimeout(S.saveTimer);
  stopIdle();
  // wipe decrypted content from the DOM
  $('#note-list').replaceChildren();
  $('#preview').replaceChildren();
  $('#note-title').value = '';
  $('#note-body').value = '';
  $('#search').value = '';
  for (const d of $$('dialog[open]')) d.close();
  $('#export-menu').hidden = true;
  closeEditor(true);
  if (!silent) {
    showVault('unlock');
    if (message) msg($('#vault-msg'), message, 'info');
  }
}

// ---------- sync ----------
function toDate(ts) {
  return ts && typeof ts.toDate === 'function' ? ts.toDate() : new Date();
}

function startSync() {
  const epoch = S.epoch;
  const key = S.key;
  const uid = S.user.uid;
  const q = query(notesCol(), orderBy('updatedAt', 'desc'));
  S.unsub = onSnapshot(q, (snap) => {
    const changes = snap.docChanges().map((c) => ({
      type: c.type,
      id: c.doc.id,
      data: c.doc.data({ serverTimestamps: 'estimate' }),
      pending: c.doc.metadata.hasPendingWrites,
    }));
    S.snapQueue = S.snapQueue.then(() => applyChanges(changes, epoch, key, uid)).catch(console.error);
  }, (err) => {
    console.error(err);
    toast(err.code === 'permission-denied' ? 'Access denied by server rules.' : 'Sync error — check your connection.', 'error', 6000);
  });
}

async function applyChanges(changes, epoch, key, uid) {
  let refreshCurrent = false;
  for (const c of changes) {
    if (epoch !== S.epoch) return;
    if (c.type === 'removed') {
      S.notes.delete(c.id);
      if (S.currentId === c.id) { closeEditor(true); toast('This note was deleted on another device.'); }
      continue;
    }
    const ts = { createdAt: toDate(c.data.createdAt), updatedAt: toDate(c.data.updatedAt) };
    const existing = S.notes.get(c.id);
    // Our own in-flight write: local copy (incl. its dates) is authoritative.
    if (c.pending && existing) continue;

    let plain;
    try {
      plain = await decryptJson(key, c.data, noteAad(uid, c.id));
    } catch {
      if (epoch !== S.epoch) return;
      S.notes.set(c.id, { id: c.id, ...ts, title: '', body: '', pinned: false, broken: true });
      continue;
    }
    if (epoch !== S.epoch) return;

    const isCurrent = S.currentId === c.id;
    // Local edits (unsaved or still being written) always win over older snapshots.
    if (isCurrent && (S.dirty || S.pending > 0) && existing) continue;

    // Dates live inside the encrypted payload (keeps imported dates; hides real
    // edit times from the server). Older notes fall back to server timestamps.
    const validMs = (v) => Number.isFinite(v) && v > 0;
    const next = {
      title: typeof plain.title === 'string' ? plain.title : '',
      body: typeof plain.body === 'string' ? plain.body : '',
      pinned: !!plain.pinned,
      src: typeof plain.src === 'string' ? plain.src : undefined,
      createdAt: validMs(plain.created) ? new Date(plain.created) : ts.createdAt,
      updatedAt: validMs(plain.modified) ? new Date(plain.modified) : ts.updatedAt,
    };
    const note = existing || { id: c.id };
    const changed = !existing || note.title !== next.title || note.body !== next.body || note.pinned !== next.pinned;
    Object.assign(note, next, { broken: false });
    S.notes.set(c.id, note);
    if (isCurrent && changed) refreshCurrent = true;
  }
  if (epoch !== S.epoch) return;
  if (refreshCurrent) fillEditor(true);
  renderList();
  updateMeta();
}

// ---------- saving ----------
const payloadOf = (n) => {
  const p = {
    title: n.title,
    body: n.body,
    pinned: !!n.pinned,
    created: n.createdAt.getTime(),
    modified: n.updatedAt.getTime(),
  };
  if (n.src) p.src = n.src;
  return p;
};

function queueWrite(id, payload, create) {
  const key = S.key;
  const uid = S.user.uid;
  S.pending++;
  const step = S.saveChain.then(async () => {
    const { iv, ct } = await encryptJson(key, payload, noteAad(uid, id));
    if (ct.length > MAX_CT) {
      const err = new Error('This note is too large to save (limit ≈ 600 KB).');
      err.code = 'too-large';
      throw err;
    }
    const ref = doc(db, 'users', uid, 'notes', id);
    // Firestore applies writes in call order; we don't wait for the server here,
    // so offline edits never block the queue.
    const write = create
      ? setDoc(ref, { v: 1, iv, ct, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
      : updateDoc(ref, { v: 1, iv, ct, updatedAt: serverTimestamp() });
    return { write };
  });
  S.saveChain = step.then(() => {}, () => {});
  return step.then(({ write }) => write).finally(() => { S.pending--; });
}

function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(saveNow, 900);
}

function saveNow() {
  clearTimeout(S.saveTimer);
  S.saveTimer = null;
  const id = S.currentId;
  if (!id || !S.dirty || !S.key) return S.saveChain;
  const n = S.notes.get(id);
  if (!n) return S.saveChain;
  S.dirty = false;
  setStatus('saving');
  queueWrite(id, payloadOf(n), false)
    .then(() => {
      if (S.currentId === id && !S.dirty && S.pending === 0) setStatus('saved');
    })
    .catch((err) => {
      console.error(err);
      if (S.currentId === id) { S.dirty = true; setStatus('error'); }
      toast(err.code === 'too-large' ? err.message : 'Could not save the note. Check your connection.', 'error', 6000);
    });
  return S.saveChain;
}

function setStatus(state) {
  const el = $('#save-status');
  el.dataset.state = state;
  el.querySelector('.txt').textContent = {
    saved: 'Encrypted · saved',
    saving: navigator.onLine ? 'Encrypting & saving…' : 'Offline — will sync when online',
    unsaved: 'Unsaved changes',
    error: 'Save failed — edit to retry',
  }[state];
}

window.addEventListener('beforeunload', (e) => {
  if (S.dirty || S.pending > 0) {
    saveNow();
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------- list ----------
function sortedNotes() {
  return [...S.notes.values()].sort((a, b) =>
    (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
}

const displayTitle = (n) => n.title.trim() || n.body.trim().split('\n')[0].replace(/^#+\s*/, '').replace(/\|\|[^|\n]+?\|\|/g, '••••').slice(0, 80) || 'Untitled';

function scheduleList() {
  cancelAnimationFrame(S.listRaf);
  S.listRaf = requestAnimationFrame(renderList);
}

function renderList() {
  const list = $('#note-list');
  const q = $('#search').value.trim().toLowerCase();
  const all = sortedNotes();
  const shown = q ? all.filter((n) => !n.broken && (n.title + '\n' + n.body).toLowerCase().includes(q)) : all;

  $('#note-count').textContent = `${all.length} note${all.length === 1 ? '' : 's'}`;

  if (!shown.length) {
    list.replaceChildren(h('li', { class: 'list-empty' }, q ? 'No matching notes.' : 'No notes yet.'));
    return;
  }

  list.replaceChildren(...shown.map((n) => {
    const active = n.id === S.currentId;
    const open = () => openNote(n.id);
    return h('li', {
      class: `note-item${active ? ' active' : ''}${n.broken ? ' broken' : ''}`,
      role: 'option',
      tabindex: '0',
      'aria-selected': String(active),
      onclick: open,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } },
    },
      h('div', { class: 'ni-top' },
        n.pinned ? icon('pin', 'ni-pin') : null,
        h('span', { class: 'ni-title' }, n.broken ? '⚠ Cannot decrypt' : displayTitle(n)),
        h('time', { class: 'ni-date', datetime: n.updatedAt.toISOString() }, fmtDate(n.updatedAt)),
      ),
      h('div', { class: 'ni-snippet' }, n.broken ? 'This note was encrypted with a different key or is corrupted.' : (snippet(n.body) || 'Empty note')),
    );
  }));
}

// ---------- editor ----------
function openNote(id) {
  if (S.currentId && S.currentId !== id) saveNow();
  const n = S.notes.get(id);
  if (!n) return;
  if (n.broken) { toast('This note cannot be decrypted with your key.', 'error'); return; }
  S.currentId = id;
  S.dirty = false;
  fillEditor(false);
  $('#empty-state').hidden = true;
  $('#editor').hidden = false;
  $('#screen-app').classList.add('show-editor');
  setStatus('saved');
  renderList();
}

function closeEditor(silent) {
  if (!silent) saveNow();
  S.currentId = null;
  S.dirty = false;
  $('#editor').hidden = true;
  $('#empty-state').hidden = false;
  $('#screen-app').classList.remove('show-editor');
  $('#note-title').value = '';
  $('#note-body').value = '';
  $('#preview').replaceChildren();
}

function fillEditor(fromRemote) {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const title = $('#note-title');
  const body = $('#note-body');
  if (fromRemote) {
    const { selectionStart: s, selectionEnd: e } = body;
    title.value = n.title;
    body.value = n.body;
    body.setSelectionRange(Math.min(s, body.value.length), Math.min(e, body.value.length));
    toast('Updated from another device.');
  } else {
    title.value = n.title;
    body.value = n.body;
    body.scrollTop = 0;
  }
  const pin = $('#btn-pin');
  pin.classList.toggle('on', n.pinned);
  pin.setAttribute('aria-pressed', String(n.pinned));
  pin.title = n.pinned ? 'Unpin' : 'Pin';
  renderPreview();
  updateMeta();
}

function updateMeta() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const words = (n.body.match(/\S+/g) || []).length;
  $('#note-meta').textContent = `${words} word${words === 1 ? '' : 's'} · edited ${fmtDate(n.updatedAt)} · created ${fmtFull(n.createdAt)}`;
}

function renderPreview() {
  if (prefs.view === 'edit') return;
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const pv = $('#preview');
  if (!n.body.trim()) {
    pv.replaceChildren(h('p', { class: 'muted' }, 'Nothing to preview yet.'));
    return;
  }
  pv.replaceChildren(renderMarkdown(n.body, { onToggleTask: toggleTask, onCopy: copySensitive }));
}

function schedulePreview() {
  cancelAnimationFrame(S.previewRaf);
  S.previewRaf = requestAnimationFrame(renderPreview);
}

function toggleTask(lineNo, checked) {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const lines = n.body.split('\n');
  if (lineNo >= lines.length) return;
  lines[lineNo] = lines[lineNo].replace(/\[( |x|X)\]/, checked ? '[x]' : '[ ]');
  n.body = lines.join('\n');
  $('#note-body').value = n.body;
  markDirty();
  renderPreview();
}

function markDirty() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  n.updatedAt = new Date();
  S.dirty = true;
  setStatus('unsaved');
  scheduleSave();
  scheduleList();
}

function setView(v) {
  if (!VIEWS.includes(v)) v = 'edit';
  if (v === 'split' && matchMedia('(max-width: 900px)').matches) v = 'preview';
  prefs.view = v;
  savePrefs();
  $('#panes').dataset.view = v;
  for (const b of $$('.seg [data-view]')) {
    const on = b.dataset.view === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  $('#toolbar').classList.toggle('disabled', v === 'preview');
  renderPreview();
}

async function newNote() {
  if (!S.key) return;
  saveNow();
  const id = doc(notesCol()).id;
  const now = new Date();
  const note = { id, title: '', body: '', pinned: false, createdAt: now, updatedAt: now };
  S.notes.set(id, note);
  queueWrite(id, payloadOf(note), true).catch((err) => {
    console.error(err);
    toast('Could not create the note.', 'error');
  });
  $('#search').value = '';
  if (prefs.view === 'preview') setView('edit');
  openNote(id);
  $('#note-title').focus();
}

async function deleteCurrent() {
  const id = S.currentId;
  const n = S.notes.get(id);
  if (!n) return;
  const ok = await confirmDialog({
    title: 'Delete this note?',
    body: `“${displayTitle(n)}” will be permanently deleted from all your devices. This cannot be undone.`,
    confirmText: 'Delete',
    danger: true,
  });
  if (!ok || S.currentId !== id) return;
  clearTimeout(S.saveTimer);
  S.dirty = false;
  closeEditor(true);
  S.notes.delete(id);
  renderList();
  // Wait for any queued write of this note to be issued first, so the delete lands last.
  await S.saveChain;
  try {
    await deleteDoc(noteRef(id));
    toast('Note deleted.');
  } catch (err) {
    console.error(err);
    toast('Could not delete the note on the server.', 'error');
  }
}

// ---------- markdown toolbar ----------
function insertText(ta, text) {
  ta.focus();
  // execCommand keeps the browser's undo stack intact.
  const ok = document.execCommand && document.execCommand('insertText', false, text);
  if (!ok) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function wrap(before, after = before, placeholder = 'text') {
  const ta = $('#note-body');
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e);
  // toggle off if already wrapped
  if (sel && value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after) {
    ta.setSelectionRange(s - before.length, e + after.length);
    insertText(ta, sel);
    ta.setSelectionRange(s - before.length, e - before.length);
    return;
  }
  const inner = sel || placeholder;
  ta.setSelectionRange(s, e);
  insertText(ta, before + inner + after);
  ta.setSelectionRange(s + before.length, s + before.length + inner.length);
}

function prefixLines(prefix, numbered = false) {
  const ta = $('#note-body');
  const { value } = ta;
  const s = value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  let e = value.indexOf('\n', ta.selectionEnd);
  if (e === -1) e = value.length;
  const lines = value.slice(s, e).split('\n');
  const re = numbered ? /^\d+\.\s/ : new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const allHave = lines.every((l) => re.test(l));
  const out = lines.map((l, i) => allHave ? l.replace(re, '') : (numbered ? `${i + 1}. ` : prefix) + l).join('\n');
  ta.setSelectionRange(s, e);
  insertText(ta, out);
  ta.setSelectionRange(s, s + out.length);
}

function applyMd(kind) {
  if (prefs.view === 'preview') return;
  const ta = $('#note-body');
  switch (kind) {
    case 'bold': return wrap('**');
    case 'italic': return wrap('*');
    case 'strike': return wrap('~~');
    case 'secret': return wrap('||', '||', 'secret');
    case 'code': {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      return sel.includes('\n') ? wrap('```\n', '\n```', 'code') : wrap('`', '`', 'code');
    }
    case 'link': {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      if (/^https?:\/\/\S+$/.test(sel)) return wrap('[', `](${sel})`, 'link');
      const s = ta.selectionStart;
      const label = sel || 'link text';
      insertText(ta, `[${label}](https://)`);
      ta.setSelectionRange(s + label.length + 3, s + label.length + 11);
      return;
    }
    case 'heading': return prefixLines('## ');
    case 'ul': return prefixLines('- ');
    case 'ol': return prefixLines('', true);
    case 'task': return prefixLines('- [ ] ');
    case 'quote': return prefixLines('> ');
    case 'hr': {
      const before = ta.value.slice(0, ta.selectionStart);
      return insertText(ta, `${before && !before.endsWith('\n') ? '\n' : ''}\n---\n\n`);
    }
  }
}

// Continue lists when pressing Enter
function handleListEnter(e) {
  const ta = e.currentTarget;
  if (ta.selectionStart !== ta.selectionEnd) return;
  const pos = ta.selectionStart;
  const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
  const line = ta.value.slice(lineStart, pos);
  const m = line.match(/^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)\. |> )(.*)$/);
  if (!m) return;
  e.preventDefault();
  if (!m[4].trim()) {
    // empty item: end the list
    ta.setSelectionRange(lineStart, pos);
    insertText(ta, '');
    insertText(ta, '\n');
    return;
  }
  let marker = m[2];
  if (m[3]) marker = `${parseInt(m[3], 10) + 1}. `;
  else if (/\[[ xX]\]/.test(marker)) marker = marker.replace(/\[[ xX]\]/, '[ ]');
  insertText(ta, `\n${m[1]}${marker}`);
}

// ---------- export ----------
function noteToMd(n) {
  const title = n.title.trim();
  return `${title ? `# ${title}\n\n` : ''}${n.body}`.trimEnd() + '\n';
}

async function confirmPlaintext() {
  return confirmDialog({
    title: 'Export unencrypted?',
    body: 'The exported file will contain your notes in PLAIN TEXT, including any card numbers or passwords. Store it somewhere safe and delete it when done. For backups, prefer “Encrypted backup”.',
    confirmText: 'Export plain text',
    danger: true,
  });
}

async function doExport(kind) {
  $('#export-menu').hidden = true;
  $('#btn-export').setAttribute('aria-expanded', 'false');
  saveNow();
  const notes = sortedNotes().filter((n) => !n.broken);

  if (kind === 'encrypted') {
    try {
      await S.saveChain;
      const snap = await getDocs(notesCol());
      const { v, kdf, iter, salt, wrapIv, wrappedKey } = S.vault;
      const out = {
        format: 'vault-notes-encrypted-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        uid: S.user.uid,
        vault: { v, kdf, iter, salt, wrapIv, wrappedKey },
        scheme: {
          kek: 'PBKDF2-SHA256(passphrase.normalize("NFKC"), salt, iter) -> AES-256',
          dek: 'AES-256-GCM unwrap(wrappedKey, iv=wrapIv, aad="vault-notes:vault:v1:{uid}")',
          notes: 'AES-256-GCM decrypt(ct, iv, aad="vault-notes:note:v1:{uid}:{id}") -> JSON {title, body, pinned, created, modified (epoch ms), src?} (space-padded)',
        },
        notes: snap.docs.map((d) => {
          const x = d.data();
          return { id: d.id, v: x.v, iv: x.iv, ct: x.ct, createdAt: toDate(x.createdAt).toISOString(), updatedAt: toDate(x.updatedAt).toISOString() };
        }),
      };
      download(`vault-notes-encrypted-${today()}.json`, JSON.stringify(out, null, 2), 'application/json');
      toast('Encrypted backup downloaded.', 'ok');
    } catch (err) {
      console.error(err);
      toast('Backup failed. Check your connection.', 'error');
    }
    return;
  }

  if (!(await confirmPlaintext())) return;

  if (kind === 'note-md') {
    const n = S.notes.get(S.currentId);
    if (!n) return;
    download(`${slug(displayTitle(n))}.md`, noteToMd(n), 'text/markdown;charset=utf-8');
  } else if (kind === 'all-md') {
    download(`vault-notes-${today()}.md`, notes.map(noteToMd).join('\n---\n\n'), 'text/markdown;charset=utf-8');
  } else if (kind === 'all-json') {
    const out = notes.map((n) => ({
      id: n.id, title: n.title, body: n.body, pinned: n.pinned,
      createdAt: n.createdAt.toISOString(), updatedAt: n.updatedAt.toISOString(),
    }));
    download(`vault-notes-${today()}.json`, JSON.stringify(out, null, 2), 'application/json');
  }
}

// ---------- dialogs ----------
function confirmDialog({ title, body, confirmText = 'Confirm', danger = false }) {
  const dlg = $('#dlg-confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-body').textContent = body;
  const ok = $('#confirm-ok');
  ok.textContent = confirmText;
  ok.classList.toggle('danger', danger);
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      if (dlg.open) dlg.close();
      resolve(v);
    };
    ok.onclick = () => done(true);
    $('#confirm-cancel').onclick = () => done(false);
    dlg.onclose = () => done(false);
    dlg.showModal();
    $('#confirm-cancel').focus();
  });
}

// ---------- idle auto-lock ----------
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
const bump = () => { S.lastActivity = Date.now(); };

function startIdle() {
  bump();
  for (const ev of ACTIVITY) window.addEventListener(ev, bump, { passive: true });
  clearInterval(S.idleTimer);
  S.idleTimer = setInterval(checkIdle, 5000);
}
function stopIdle() {
  for (const ev of ACTIVITY) window.removeEventListener(ev, bump);
  clearInterval(S.idleTimer);
  S.idleTimer = null;
}
function checkIdle() {
  if (S.key && Date.now() - S.lastActivity > prefs.autolock * 60_000) lock('Locked after inactivity.');
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });

// ---------- app wiring ----------
function wireApp() {
  $('#btn-new').addEventListener('click', newNote);
  $('#btn-new-empty').addEventListener('click', newNote);
  $('#btn-lock').addEventListener('click', () => lock());
  $('#btn-back').addEventListener('click', () => { closeEditor(false); renderList(); });
  $('#btn-delete').addEventListener('click', deleteCurrent);
  $('#search').addEventListener('input', scheduleList);

  $('#btn-pin').addEventListener('click', () => {
    const n = S.notes.get(S.currentId);
    if (!n) return;
    n.pinned = !n.pinned;
    const pin = $('#btn-pin');
    pin.classList.toggle('on', n.pinned);
    pin.setAttribute('aria-pressed', String(n.pinned));
    pin.title = n.pinned ? 'Unpin' : 'Pin';
    S.dirty = true;
    saveNow();
    renderList();
  });

  $('#note-title').addEventListener('input', (e) => {
    const n = S.notes.get(S.currentId);
    if (!n) return;
    n.title = e.target.value;
    markDirty();
  });
  $('#note-title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#note-body').focus(); }
  });

  const body = $('#note-body');
  body.addEventListener('input', () => {
    const n = S.notes.get(S.currentId);
    if (!n) return;
    n.body = body.value;
    markDirty();
    schedulePreview();
  });
  body.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey) return handleListEnter(e);
    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      insertText(body, '  ');
      return;
    }
    // Alt+letter for app commands (Chrome leaves these free); e.code keeps it layout/macOS-safe.
    if (e.altKey && !mod && !e.shiftKey) {
      if (e.code === 'KeyK') { e.preventDefault(); applyMd('link'); }
      else if (e.code === 'KeyH') { e.preventDefault(); applyMd('secret'); }
      return;
    }
    if (!mod || e.shiftKey || e.altKey) return;
    if (e.code === 'KeyB') { e.preventDefault(); applyMd('bold'); }
    else if (e.code === 'KeyI') { e.preventDefault(); applyMd('italic'); }
  });

  for (const b of $$('#toolbar [data-md]')) {
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep textarea selection
    b.addEventListener('click', () => applyMd(b.dataset.md));
  }
  for (const b of $$('.seg [data-view]')) b.addEventListener('click', () => setView(b.dataset.view));

  // export menu
  const exportBtn = $('#btn-export');
  const menu = $('#export-menu');
  exportBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    exportBtn.setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden) menu.querySelector('button').focus();
  });
  for (const b of $$('[data-export]', menu)) b.addEventListener('click', () => doExport(b.dataset.export));
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; exportBtn.setAttribute('aria-expanded', 'false'); }
  });

  // global shortcuts
  document.addEventListener('keydown', (e) => {
    if (!S.key) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; exportBtn.focus(); return; }
    if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyL') { e.preventDefault(); lock(); return; }
    if (mod && !e.shiftKey && !e.altKey && e.code === 'KeyS') { e.preventDefault(); saveNow(); return; }
    if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyP' && S.currentId) {
      e.preventDefault();
      const order = matchMedia('(max-width: 900px)').matches ? ['edit', 'preview'] : VIEWS;
      setView(order[(order.indexOf(prefs.view) + 1) % order.length]);
      return;
    }
    if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyN') { e.preventDefault(); newNote(); }
  });

  window.addEventListener('online', () => { if (S.pending) setStatus('saving'); });
  window.addEventListener('offline', () => { if (S.pending || S.dirty) setStatus('saving'); });

  // refresh relative times
  setInterval(() => { if (S.key) { renderListTimesOnly(); updateMeta(); } }, 60_000);
}

function renderListTimesOnly() {
  if (document.activeElement?.closest?.('#note-list')) return;
  scheduleList();
}

// ---------- import (OnePlus Notes export) ----------
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_BODY_CHARS = 500_000;

function wireImport() {
  const dlg = $('#dlg-import');
  const list = $('#import-list');
  const all = $('#import-all');
  const go = $('#import-go');
  let items = [];
  let running = false;

  const selected = () => items.filter((it) => it.checked);
  const refresh = () => {
    const n = selected().length;
    go.textContent = n ? `Import ${n} note${n === 1 ? '' : 's'}` : 'Import';
    go.disabled = running || n === 0;
    all.checked = n > 0 && n === items.length;
    all.indeterminate = n > 0 && n < items.length;
  };

  $('#import-file').addEventListener('change', async (e) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !S.key) return;
    if (file.size > MAX_IMPORT_BYTES) return toast('That file is too large (max 25 MB).', 'error');

    let res;
    try {
      res = parseOnePlusExport(decodeFile(await file.arrayBuffer()));
    } catch (err) {
      return toast(`Could not read the file: ${err.message}`, 'error', 6000);
    }
    if (!res.notes.length) return toast('No notes found in that file.', 'error');

    const known = new Set([...S.notes.values()].map((n) => n.src).filter(Boolean));
    items = res.notes.map((n) => {
      const dup = known.has(n.src);
      const tooBig = n.body.length > MAX_BODY_CHARS;
      return { ...n, dup, tooBig, checked: !dup && !tooBig };
    });

    const dupCount = items.filter((i) => i.dup).length;
    const parts = [`${items.length} note${items.length === 1 ? '' : 's'} found in ${file.name}.`];
    if (dupCount) parts.push(`${dupCount} already imported (unticked).`);
    if (res.skippedEmpty) parts.push(`${res.skippedEmpty} empty skipped.`);
    if (res.approxDates) parts.push(`${res.approxDates} have rounded dates (e.g. 1.79E+12 from Excel), so their times are approximate.`);
    $('#import-summary').textContent = parts.join(' ');

    list.replaceChildren(...items.map((it) => {
      const box = h('input', { type: 'checkbox', checked: it.checked, disabled: it.tooBig, 'aria-label': `Import ${it.title || 'note'}` });
      box.addEventListener('change', () => { it.checked = box.checked; refresh(); });
      const firstLine = it.body.split('\n')[0];
      return h('li', { class: it.dup ? 'dup' : '', onclick: (ev) => { if (ev.target !== box && !box.disabled) { box.checked = !box.checked; box.dispatchEvent(new Event('change')); } } },
        box,
        h('div', { class: 'il-main' },
          h('div', { class: 'il-top' },
            h('span', { class: 'il-title' }, it.title || snippet(firstLine, 80) || 'Untitled'),
            it.dup ? h('span', { class: 'il-tag' }, 'already imported') : null,
            it.tooBig ? h('span', { class: 'il-tag' }, 'too large') : null,
            h('time', { class: 'il-date' }, fmtFull(new Date(it.modified))),
          ),
          h('div', { class: 'il-snip' }, snippet(it.title ? it.body : it.body.slice(firstLine.length), 140)),
        ),
      );
    }));
    $('#import-progress').hidden = true;
    running = false;
    refresh();
    $('#dlg-settings').close();
    dlg.showModal();
  });

  all.addEventListener('change', () => {
    for (const it of items) if (!it.tooBig) it.checked = all.checked;
    for (const [i, li] of [...list.children].entries()) {
      const box = li.querySelector('input');
      if (!items[i].tooBig) box.checked = items[i].checked;
    }
    refresh();
  });

  const close = () => { if (!running) { dlg.close(); items = []; list.replaceChildren(); } };
  $('#import-close').addEventListener('click', close);
  $('#import-cancel').addEventListener('click', close);
  dlg.addEventListener('cancel', (e) => { if (running) e.preventDefault(); else { items = []; list.replaceChildren(); } });

  go.addEventListener('click', async () => {
    const todo = selected();
    if (!todo.length || !S.key) return;
    running = true;
    refresh();
    $('#import-cancel').disabled = true;
    const bar = $('#import-bar');
    const ptext = $('#import-progress-text');
    $('#import-progress').hidden = false;
    let done = 0;
    let failed = 0;
    const tick = () => {
      bar.style.width = `${Math.round(((done + failed) / todo.length) * 100)}%`;
      ptext.textContent = `${done + failed} / ${todo.length}${failed ? ` · ${failed} failed` : ''}`;
    };
    tick();

    const writes = todo.map((it) => {
      const id = doc(notesCol()).id;
      const note = {
        id, title: it.title, body: it.body, pinned: false, src: it.src,
        createdAt: new Date(it.created), updatedAt: new Date(it.modified),
      };
      S.notes.set(id, note);
      return queueWrite(id, payloadOf(note), true)
        .then(() => { done++; tick(); })
        .catch((err) => { console.error(err); failed++; S.notes.delete(id); tick(); });
    });
    renderList();
    await Promise.allSettled(writes);

    running = false;
    $('#import-cancel').disabled = false;
    renderList();
    dlg.close();
    items = [];
    list.replaceChildren();
    toast(failed ? `Imported ${done} notes; ${failed} failed (check your connection and retry — duplicates are skipped).` : `Imported ${done} notes. All encrypted.`, failed ? 'error' : 'ok', 7000);
  });
}

// ---------- settings ----------
function wireSettings() {
  const dlg = $('#dlg-settings');
  $('#btn-settings').addEventListener('click', () => {
    $('#set-email').textContent = S.user?.email || '';
    $('#set-autolock').value = String(prefs.autolock);
    $('#form-passphrase').reset();
    msg($('#passphrase-msg'), '');
    dlg.showModal();
  });
  $('#settings-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  $('#set-autolock').addEventListener('change', (e) => {
    prefs.autolock = Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 5));
    savePrefs();
    toast(`Auto-lock set to ${prefs.autolock} min.`);
  });

  $('#btn-signout').addEventListener('click', async () => {
    dlg.close();
    await lock(null, true);
    await signOut(auth);
  });

  $('#btn-reset-account').addEventListener('click', async () => {
    try {
      await sendPasswordResetEmail(auth, S.user.email);
      toast('Reset link sent to your email.', 'ok');
    } catch (err) {
      toast(authError(err), 'error');
    }
  });

  $('#form-passphrase').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const m = $('#passphrase-msg');
    const next = f.next.value;
    if (!f.account.value || !f.current.value) return msg(m, 'Fill in all fields.');
    if (next.length < 12 || strength(next).score < 3) return msg(m, 'New passphrase is too weak (12+ chars, aim for “Good” or better).');
    if (next !== f.confirm.value) return msg(m, 'New passphrases do not match.');
    if (next === f.current.value) return msg(m, 'New passphrase must be different.');
    const btn = f.querySelector('[type=submit]');
    busy(btn, true, 'Updating…');
    msg(m, '');
    try {
      // 1) verify the current passphrase locally & re-wrap the data key
      let record;
      try {
        record = await rewrapVault(f.current.value, next, S.vault, S.user.uid);
      } catch {
        return msg(m, 'Current vault passphrase is incorrect.');
      }
      // 2) prove account ownership (rules require a login within 10 minutes)
      try {
        await reauthenticateWithCredential(S.user, EmailAuthProvider.credential(S.user.email, f.account.value));
        await S.user.getIdToken(true);
      } catch (err) {
        return msg(m, authError(err));
      }
      // 3) store
      await updateDoc(vaultRef(), { ...record, updatedAt: serverTimestamp() });
      S.vault = record;
      f.reset();
      msg(m, 'Vault passphrase changed. Use the new one next time you unlock.', 'ok');
      toast('Passphrase changed.', 'ok');
    } catch (err) {
      console.error(err);
      msg(m, 'Could not change the passphrase. Nothing was modified.');
    } finally {
      busy(btn, false, 'Updating…');
    }
  });
}
