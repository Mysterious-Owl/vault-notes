// Vault Notes — Notes data: live sync (decrypt), saving (encrypt → Firestore, serialized), deletes.

import { deleteDoc, doc, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { decryptJson, encryptJson, noteAad } from '../crypto.js';
import { $, toast } from '../util.js';
import { MAX_CT, S, db, search } from './state.js';
import { notesCol } from './auth.js';
import { isEmptyNote, renderList, scheduleList } from './grid.js';
import { fillEditor, resetEditor, updateMeta } from './editor.js';
import { cleanTags } from './tags.js';
import { itemDirty, itemsSynced, saveItem } from './items.js';
import { cleanItem } from '../items.js';

// ---------- sync ----------
export function toDate(ts) {
  return ts && typeof ts.toDate === 'function' ? ts.toDate() : new Date();
}

export function startSync() {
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

const BROKEN = Symbol('broken');

/**
 * Decrypted payload → clean note fields (the reverse of payloadOf). Dates live inside the
 * encrypted payload; older notes without them fall back to `ts`, the server's write times.
 */
export function noteFields(plain, ts) {
  const validMs = (v) => Number.isFinite(v) && v > 0;
  return {
    title: typeof plain.title === 'string' ? plain.title : '',
    body: typeof plain.body === 'string' ? plain.body : '',
    pinned: !!plain.pinned,
    tags: cleanTags(plain.tags),
    item: cleanItem(plain.item), // a card or gift card; null for a plain note
    createdAt: validMs(plain.created) ? new Date(plain.created) : ts.createdAt,
    updatedAt: validMs(plain.modified) ? new Date(plain.modified) : ts.updatedAt,
  };
}

/**
 * Apply a batch of Firestore changes. All notes in the batch are decrypted in
 * parallel (Web Crypto runs off the main thread), then applied in order, so
 * unlocking a vault with hundreds of notes doesn't decrypt them one by one.
 */
export async function applyChanges(changes, epoch, key, uid) {
  const plains = await Promise.all(changes.map((c) => {
    if (c.type === 'removed' || (c.pending && S.notes.has(c.id))) return null;
    return decryptJson(key, c.data, noteAad(uid, c.id)).catch(() => BROKEN);
  }));
  if (epoch !== S.epoch) return;

  let refreshCurrent = false;
  changes.forEach((c, i) => {
    if (c.type === 'removed') {
      S.notes.delete(c.id);
      if (S.currentId === c.id) {
        S.currentId = null;
        S.dirty = false;
        $('#dlg-note').close();
        resetEditor();
        toast('This note was deleted on another device.');
      }
      return;
    }
    const plain = plains[i];
    if (plain === null) return; // our own in-flight write: the local copy (incl. dates) is authoritative
    const ts = { createdAt: toDate(c.data.createdAt), updatedAt: toDate(c.data.updatedAt) };
    if (plain === BROKEN) {
      S.notes.set(c.id, { id: c.id, ...ts, title: '', body: '', pinned: false, tags: [], broken: true });
      return;
    }
    const existing = S.notes.get(c.id);
    const isCurrent = S.currentId === c.id;
    // Local edits (unsaved or still being written) always win over older snapshots.
    if (isCurrent && (S.dirty || S.pending > 0) && existing) return;

    const next = noteFields(plain, ts);
    const note = existing || { id: c.id };
    const changed = !existing || note.title !== next.title || note.body !== next.body || note.pinned !== next.pinned
      || (note.tags || []).join('\n') !== next.tags.join('\n');
    Object.assign(note, next, { broken: false });
    S.notes.set(c.id, note);
    if (isCurrent && changed) refreshCurrent = true;
  });
  if (refreshCurrent) fillEditor(true);
  renderList();
  updateMeta();
  itemsSynced();
  search?.notesChanged();
}

// ---------- saving ----------
/** Plaintext that gets encrypted for a note (dates live inside the ciphertext). */
export const payloadOf = (n) => ({
  title: n.title,
  body: n.body,
  pinned: !!n.pinned,
  ...(n.tags?.length ? { tags: n.tags } : {}), // only stored when there are any
  ...(n.item ? { item: n.item } : {}),
  created: n.createdAt.getTime(),
  modified: n.updatedAt.getTime(),
});

export function queueWrite(id, payload, create) {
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

export function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(saveNow, 900);
}

export function saveNow() {
  clearTimeout(S.saveTimer);
  S.saveTimer = null;
  const id = S.currentId;
  if (!id || !S.dirty || !S.key) return S.saveChain;
  const n = S.notes.get(id);
  if (!n) return S.saveChain;
  S.dirty = false;
  // A new note is only created on the server once it has real content.
  let create = false;
  if (n.unsaved) {
    if (isEmptyNote(n)) { setStatus('empty'); return S.saveChain; }
    n.unsaved = false;
    create = true;
  }
  setStatus('saving');
  queueWrite(id, payloadOf(n), create)
    .then(() => {
      if (S.currentId === id && !S.dirty && S.pending === 0) setStatus('saved');
      if (create) scheduleList();
    })
    .catch((err) => {
      console.error(err);
      if (create) n.unsaved = true; // retry the create on the next save
      if (S.currentId === id) { S.dirty = true; setStatus('error'); }
      toast(err.code === 'too-large' ? err.message : 'Could not save the note. Check your connection.', 'error', 6000);
    });
  return S.saveChain;
}

export function setStatus(state) {
  const el = $('#save-status');
  el.dataset.state = state;
  el.querySelector('.txt').textContent = {
    saved: 'Encrypted · saved',
    saving: navigator.onLine ? 'Encrypting & saving…' : 'Offline — will sync when online',
    unsaved: 'Unsaved changes',
    empty: 'Empty notes aren’t saved',
    error: 'Save failed — edit to retry',
  }[state];
}

window.addEventListener('beforeunload', (e) => {
  const n = S.notes.get(S.currentId);
  const emptyDraft = n?.unsaved && isEmptyNote(n);
  if (S.pending > 0 || itemDirty() || (S.dirty && !emptyDraft)) {
    saveItem();
    saveNow();
    e.preventDefault();
    e.returnValue = '';
  }
});

export function queueDelete(id) {
  const uid = S.user.uid;
  const step = S.saveChain.then(() => ({ write: deleteDoc(doc(db, 'users', uid, 'notes', id)) }));
  S.saveChain = step.then(() => {}, () => {});
  step.then(({ write }) => write).catch((err) => {
    console.error(err);
    toast('Could not delete the note on the server.', 'error');
  });
}

