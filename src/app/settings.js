// Vault Notes — Settings dialog: auto-lock, layout, fingerprint unlock, passphrase change, exports, restore, account.

import { EmailAuthProvider, reauthenticateWithCredential, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { serverTimestamp, updateDoc } from 'firebase/firestore';
import { offlineCacheActive, offlineEnabled, setOffline, setRememberDevice } from '../firebase.js';
import { registerOffline, unregisterOffline } from '../offline.js';
import { bioRecord, clearBio, enableBio, platformAuthenticatorAvailable } from '../biometric.js';
import { rewrapVault, unlockVault } from '../crypto.js';
import { $, $$, strength, toast } from '../util.js';
import { S, auth, prefs, savePrefs } from './state.js';
import { busy, confirmDialog, msg } from './ui.js';
import { authError, vaultRef } from './auth.js';
import { lock } from './vault.js';
import { doExport } from './export.js';
import { readBackup, restoreBackup, restoreSummary } from './restore.js';

// ---------- settings ----------
export function wireSettings() {
  const dlg = $('#dlg-settings');
  $('#btn-settings').addEventListener('click', () => {
    $('#set-email').textContent = S.user?.email || '';
    $('#set-autolock').value = String(prefs.autolock);
    $('#form-passphrase').reset();
    msg($('#passphrase-msg'), '');
    resetRestore();
    renderBioSettings();
    renderOfflineSettings();
    dlg.showModal();
  });

  // ----- fingerprint unlock (this device only) -----
  async function renderBioSettings() {
    const status = $('#bio-status');
    const form = $('#form-bio');
    const off = $('#btn-bio-off');
    form.reset();
    msg($('#bio-msg'), '');
    const enabled = !!(S.user && bioRecord(S.user.uid));
    off.hidden = !enabled;
    form.hidden = true;
    if (enabled) {
      status.textContent = 'On for this device. Unlock with your fingerprint; this device stays signed in. Your passphrase still works everywhere.';
      return;
    }
    if (!(await platformAuthenticatorAvailable())) {
      status.textContent = 'Not available here: this browser/device has no fingerprint, face or screen-lock authenticator. Try it on your phone (Chrome on Android or Safari on iPhone).';
      return;
    }
    status.textContent = 'Unlock with your fingerprint or face instead of typing your passphrase — on this device only. The device will stay signed in to your account; notes stay encrypted until your fingerprint unlocks them.';
    form.hidden = false;
  }

  $('#form-bio').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const m = $('#bio-msg');
    if (!f.pass.value) return msg(m, 'Enter your vault passphrase.');
    const btn = f.querySelector('[type=submit]');
    busy(btn, true, 'Follow the prompt…');
    msg(m, '');
    try {
      let dek;
      try {
        dek = await unlockVault(f.pass.value, S.vault, S.user.uid, true); // extractable, only for wrapping
      } catch {
        return msg(m, 'Incorrect vault passphrase.');
      }
      await enableBio({ uid: S.user.uid, email: S.user.email, dek });
      await setRememberDevice(true);
      f.reset();
      await renderBioSettings();
      msg(m, 'Fingerprint unlock is on for this device.', 'ok');
    } catch (err) {
      console.error(err);
      clearBio(S.user.uid);
      msg(m, err?.name === 'NotAllowedError' ? 'Cancelled.' : (err?.message || 'Could not set up fingerprint unlock.'));
    } finally {
      busy(btn, false, 'Follow the prompt…');
    }
  });

  $('#btn-bio-off').addEventListener('click', async () => {
    clearBio(S.user.uid);
    await setRememberDevice(false).catch(console.error);
    await renderBioSettings();
    msg($('#bio-msg'), 'Turned off. You can also delete the “Vault Notes” passkey from your password manager.', 'ok');
  });
  // ----- offline access (this device only) -----
  function renderOfflineSettings(note = '') {
    const on = offlineEnabled();
    $('#btn-offline-on').hidden = on || !('serviceWorker' in navigator);
    $('#btn-offline-off').hidden = !on;
    msg($('#offline-msg'), note, 'ok');
    $('#offline-status').textContent = !('serviceWorker' in navigator)
      ? 'Not available in this browser.'
      : on
        ? `On for this device: the app opens and unlocks without internet, and changes made offline sync when you're back online.${offlineCacheActive ? '' : ' Your notes are stored for offline use the next time you open the app.'}`
        : 'Open and unlock the app without internet on this device. The app and your notes are kept on this device, still encrypted — your passphrase or fingerprint is needed as always. This device stays signed in.';
  }

  $('#btn-offline-on').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    busy(btn, true, 'Saving the app…');
    try {
      await setOffline(true);
      if (!(await registerOffline())) throw new Error('This browser can’t keep the app for offline use.');
      renderOfflineSettings(offlineCacheActive ? 'Offline access is on.' : 'Offline access is on. Reopen the app once to store your notes on this device.');
      if (!offlineCacheActive) toast('Offline access is on — reopen the app to finish.', 'ok', 8000, { label: 'Reopen now', fn: () => location.reload() });
    } catch (err) {
      console.error(err);
      await setOffline(false, { wipe: false }).catch(() => {});
      await unregisterOffline().catch(() => {});
      msg($('#offline-msg'), err?.message || 'Could not turn on offline access.');
    } finally {
      busy(btn, false, 'Saving the app…');
    }
  });

  $('#btn-offline-off').addEventListener('click', async () => {
    if (!navigator.onLine) {
      msg($('#offline-msg'), 'Connect to the internet first, so changes made offline can sync before they are removed from this device.');
      return;
    }
    const ok = await confirmDialog({
      title: 'Turn off offline access?',
      body: 'This removes the saved app and your encrypted notes from this device and restarts the app. Your notes stay safe in your account.',
      confirmText: 'Turn off and restart',
      danger: true,
    });
    if (!ok) return;
    dlg.close();
    await lock(null, true);
    try {
      await setOffline(false);
      await unregisterOffline();
    } catch (err) {
      console.error(err);
    }
    location.reload();
  });

  $('#settings-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  for (const b of $$('#dlg-settings [data-export]')) {
    b.addEventListener('click', () => { dlg.close(); doExport(b.dataset.export); });
  }

  // ----- restore from an encrypted backup -----
  function resetRestore() {
    $('#form-restore').reset();
    $('#restore-pass').hidden = true; // only asked for when the backup needs it
    msg($('#restore-msg'), '');
  }
  dlg.addEventListener('close', resetRestore); // don't leave a passphrase in the page
  $('#form-restore [name=file]').addEventListener('change', () => {
    $('#form-restore [name=pass]').value = '';
    $('#restore-pass').hidden = true;
    msg($('#restore-msg'), '');
  });
  $('#form-restore').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const m = $('#restore-msg');
    const file = f.file.files[0];
    if (!file) return msg(m, 'Choose your encrypted backup file (.json) first.');
    const btn = f.querySelector('[type=submit]');
    busy(btn, true, 'Restoring…');
    msg(m, '');
    try {
      const res = await restoreBackup(await readBackup(file), { passphrase: f.pass.value, copies: f.copies.checked });
      resetRestore();
      msg(m, restoreSummary(res), res.failed || res.unreadable ? 'error' : 'ok');
    } catch (err) {
      if (err.code === 'need-passphrase') {
        $('#restore-pass').hidden = false;
        f.pass.focus();
        f.pass.select();
      } else if (err.code) console.error(err); // Firestore error
      msg(m, err.code && err.code !== 'need-passphrase' ? 'Could not restore. Check your connection and try again.' : err.message);
    } finally {
      busy(btn, false, 'Restoring…');
    }
  });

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

