// Vault Notes — Vault: unlock (passphrase or fingerprint), create, enter the app, lock, idle auto-lock.

import { signOut } from 'firebase/auth';
import { getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { bioRecord, unlockWithBio } from '../biometric.js';
import { createVault, unlockVault } from '../crypto.js';
import { $, $$, resetStats, sleep, strength, toast } from '../util.js';
import { S, auth, prefs, search, noteHistory } from './state.js';
import { busy, msg, showScreen } from './ui.js';
import { vaultRef } from './auth.js';
import { saveNow, startSync } from './store.js';
import { cardCache, renderList } from './grid.js';
import { clearSelection } from './select.js';
import { resetEditor } from './editor.js';
import { resetItem, saveItem } from './items.js';
import { resetShare, showShare } from './share.js';
import { askUsed } from './used.js';

// ---------- vault ----------
export function showVault(mode) {
  $('#form-unlock').hidden = mode !== 'unlock';
  $('#form-setup').hidden = mode !== 'setup';
  const bio = mode === 'unlock' && S.user && !!bioRecord(S.user.uid);
  $('#btn-bio-unlock').hidden = !bio;
  $('#bio-or').hidden = !bio;
  const passBtn = $('#form-unlock [type=submit]');
  passBtn.classList.toggle('primary', !bio); // one clear primary action
  passBtn.classList.toggle('ghost', bio);
  showScreen('vault');
  if (bio && S.autoBio) {
    // App just opened on a device with fingerprint unlock: prompt right away.
    S.autoBio = false;
    setTimeout(() => bioUnlock({ auto: true }), 250);
  } else if (!bio || window.innerWidth > 720) {
    setTimeout(() => $(mode === 'unlock' ? '#form-unlock [name=passphrase]' : '#form-setup [name=passphrase]').focus(), 50);
  }
}

export async function bioUnlock({ auto = false } = {}) {
  const btn = $('#btn-bio-unlock');
  if (btn.disabled || !S.user) return;
  busy(btn, true, 'Waiting for fingerprint…');
  msg($('#vault-msg'), '');
  try {
    const key = await unlockWithBio(S.user.uid);
    $('#form-unlock').reset();
    S.failedUnlocks = 0;
    enterApp(key);
  } catch (err) {
    if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
      if (!auto) msg($('#vault-msg'), 'Fingerprint cancelled or not recognized.');
    } else {
      console.error(err);
      msg($('#vault-msg'), err?.message || 'Fingerprint unlock failed. Use your passphrase.');
    }
  } finally {
    busy(btn, false, 'Waiting for fingerprint…');
  }
}

export function wireVault() {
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
  $('#btn-bio-unlock').addEventListener('click', () => bioUnlock());
}

export function enterApp(key) {
  S.key = key;
  S.epoch++;
  S.notes.clear();
  S.currentId = null;
  msg($('#vault-msg'), '');
  resetEditor();
  showScreen('app');
  renderList();
  startSync();
  startIdle();
  search?.warm(); // load the search worker now, not on the first search
  showShare(); // text shared from another app was waiting for the unlock
  askUsed(); // copied gift cards were waiting for an answer
}

/**
 * Lock: flush pending saves (briefly), then forget the key, stop sync and wipe every
 * piece of decrypted content from memory and the DOM. `silent` skips the unlock screen
 * (used when signing out).
 */
export async function lock(message, silent = false) {
  if (!S.key || S.locking) return;
  S.locking = true;
  try {
    saveItem();
    saveNow();
    await Promise.race([S.saveChain, sleep(2500)]);
  } finally {
    S.locking = false;
  }
  if (!S.key) return; // locked meanwhile (e.g. signed out)
  S.epoch++;
  S.unsub?.();
  S.unsub = null;
  S.key = null;
  S.notes.clear();
  S.currentId = null;
  S.dirty = false;
  clearTimeout(S.saveTimer);
  stopIdle();
  S.openSnapshot = null;
  // wipe decrypted content from the DOM
  resetItem();
  resetShare();
  resetStats();
  for (const d of $$('dialog[open]')) d.close(); // S.currentId is already null: no save/delete
  $('#grid-pinned').replaceChildren();
  $('#grid-others').replaceChildren();
  cardCache.clear();
  noteHistory.clear(); // undo history holds old note versions
  clearSelection();
  resetEditor();
  search?.reset(); // also terminates the worker holding decrypted text
  if (!silent) {
    showVault('unlock');
    if (message) msg($('#vault-msg'), message, 'info');
  }
}

// ---------- idle auto-lock ----------
export const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
export const bump = () => { S.lastActivity = Date.now(); };

export function startIdle() {
  bump();
  for (const ev of ACTIVITY) window.addEventListener(ev, bump, { passive: true });
  clearInterval(S.idleTimer);
  S.idleTimer = setInterval(checkIdle, 5000);
}
export function stopIdle() {
  for (const ev of ACTIVITY) window.removeEventListener(ev, bump);
  clearInterval(S.idleTimer);
  S.idleTimer = null;
}
export function checkIdle() {
  if (S.key && Date.now() - S.lastActivity > prefs.autolock * 60_000) lock('Locked after inactivity.');
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });

