// Vault Notes — Email action links (verify / reset), routing between screens, sign-in / sign-up / verify UI.

import { applyActionCode, confirmPasswordReset, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, verifyPasswordResetCode } from 'firebase/auth';
import { collection, doc, getDoc, getDocFromCache } from 'firebase/firestore';
import { $, $$, bindMeter, strength } from '../util.js';
import { icon } from '../icons.js';
import { ALLOW_SIGNUP, S, auth, db } from './state.js';
import { busy, fatal, msg, showScreen } from './ui.js';
import { lock, showVault } from './vault.js';

// ---------- email action links (?mode=verifyEmail|resetPassword&oobCode=…) ----------
export function readActionLink() {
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

export function actionView({ title, text = '', kind = 'info', cont = false }) {
  $('#action-title').textContent = title;
  $('#action-text').textContent = text;
  $('#action-status').dataset.kind = kind;
  $('#btn-action-continue').hidden = !cont;
}

export async function handleAction({ mode, code }) {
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

// ---------- routing ----------
export async function route(user) {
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
  // Offline, an expired token can't be refreshed: carry on with the on-device copy.
  const tok = await user.getIdTokenResult().catch(() => null);
  if (tok && tok.claims.email_verified !== true) await user.getIdToken(true).catch(() => {});

  let snap;
  try {
    snap = await getVaultDoc();
  } catch (e) {
    if (e.code === 'permission-denied') {
      S.pendingAuthMsg = 'This account is not authorized to use this vault.';
      await signOut(auth);
      return;
    }
    if (e.code === 'unavailable') {
      $('#error-text').textContent = 'You’re offline, and this vault isn’t saved on this device yet. Connect to the internet and reopen the app (turn on Settings → Offline access to use it without a connection).';
      showScreen('error');
      return;
    }
    throw e;
  }

  $('#vault-email').textContent = user.email;
  if (snap.exists()) {
    S.vault = snap.data();
    S.autoBio = true; // first unlock after opening the app: offer fingerprint immediately
    showVault('unlock');
  } else {
    showVault('setup');
  }
}

/** The vault record — from the on-device copy when offline (with offline access on). */
async function getVaultDoc() {
  if (!navigator.onLine) {
    try { return await getDocFromCache(vaultRef()); } catch { /* not on this device: ask the server */ }
  }
  try {
    return await getDoc(vaultRef());
  } catch (e) {
    if (e.code === 'unavailable') return getDocFromCache(vaultRef()).catch(() => { throw e; });
    throw e;
  }
}

export const vaultRef = () => doc(db, 'users', S.user.uid);
export const notesCol = () => collection(db, 'users', S.user.uid, 'notes');

export function resetForms() {
  for (const f of $$('form')) f.reset();
  for (const m of $$('.form-msg')) msg(m, '');
  for (const m of $$('.meter')) { m.dataset.score = '0'; m.querySelector('.meter-label').textContent = ''; }
}

// ---------- common UI wiring ----------
export function wireCommon() {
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
export function authError(e) {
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

export function wireAuth() {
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

