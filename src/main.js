// Vault Notes — entry point.
//
// Screens: loading → auth → verify-email → vault (unlock / create) → app (home grid).
// The note editor is a <dialog> on top of the home grid (view = rendered Markdown,
// edit = textarea). All note content is encrypted/decrypted in this tab (crypto.js);
// Firestore only ever receives ciphertext.
//
// Modules (src/app/):
//   state.js     shared state, preferences, services, session undo history
//   ui.js        screens, form messages, busy buttons, confirm dialog
//   auth.js      email links, routing, sign-in / sign-up / verify
//   vault.js     unlock (passphrase / fingerprint), create, lock, idle auto-lock
//   store.js     live sync (decrypt) and saving (encrypt → Firestore)
//   grid.js      home page cards (masonry)
//   editor.js    note dialog: view/edit, preview, counts, undo/redo
//   mdtools.js   Markdown toolbar + list continuation
//   select.js    multi-select on the home page
//   tags.js      tags on a note, with suggestions
//   export.js    exports and encrypted backup
//   restore.js   restore from an encrypted backup
//   wire.js      DOM events for home, note dialog and global shortcuts
//   settings.js  settings dialog

import './styles.css';
import { onAuthStateChanged } from 'firebase/auth';
import { getServices, offlineEnabled } from './firebase.js';
import { registerOffline, unregisterOffline } from './offline.js';
import { createSearch } from './search.js';
import { $, copySensitive } from './util.js';
import { mountIcons } from './icons.js';
import { S, auth, prefs, savePrefs, setSearch, setServices } from './app/state.js';
import { fatal, showScreen } from './app/ui.js';
import { handleAction, readActionLink, route, wireAuth, wireCommon } from './app/auth.js';
import { wireVault } from './app/vault.js';
import { renderList, sortedNotes } from './app/grid.js';
import { openNote } from './app/editor.js';
import { wireApp } from './app/wire.js';
import { wireSettings } from './app/settings.js';

main();

function main() {
  mountIcons(document);
  try {
    setServices(getServices());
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
  setSearch(createSearch({
    prefs,
    savePrefs,
    notes: () => [...S.notes.values()].filter((n) => !n.unsaved),
    note: (id) => S.notes.get(id),
    current: () => S.notes.get(S.currentId) || null,
    view: () => (S.mode === 'edit' ? 'edit' : 'preview'),
    orderedIds: () => sortedNotes().map((n) => n.id),
    open: (id) => openNote(id),
    onResults: renderList,
    copy: copySensitive,
  }));
  const action = readActionLink();
  if (action) handleAction(action).catch(fatal);
  onAuthStateChanged(auth, (user) => route(user).catch(fatal));
  // Offline access: install/update the app shell, or remove one left behind.
  if (offlineEnabled()) registerOffline().catch((e) => console.warn('Offline app shell unavailable:', e));
  else if (navigator.serviceWorker?.controller) unregisterOffline().catch(() => {});
}
