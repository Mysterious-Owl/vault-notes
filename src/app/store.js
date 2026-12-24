// Vault Notes — Notes data: live sync (decrypt), saving (encrypt → Firestore, serialized), deletes.

import { deleteDoc, doc, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { decryptJson, encryptJson, noteAad } from '../crypto.js';
import { $, toast } from '../util.js';
import { offlineCacheActive } from '../firebase.js';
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
  let firstLoad = true;
  S.unsub = onSnapshot(q, (snap) => {
    const first = firstLoad;
    firstLoad = false;
    const changes = snap.docChanges().map((c) => ({
      type: c.type,
      id: c.doc.id,
      data: c.doc.data({ serverTimestamps: 'estimate' }),
      pending: c.doc.metadata.hasPendingWrites,
    }));
    S.snapQueue = S.snapQueue.then(() => applyChanges(changes, epoch, key, uid, first)).catch(console.error);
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
  const { title, body, pinned, tags, item, created, modified, ...extra } = plain; // eslint-disable-line no-unused-vars
  const known = cleanItem(item);
  if (item && !known) extra.item = item;
  const itemExtra = known ? Object.fromEntries(Object.entries(item).filter(([k]) => !Object.hasOwn(known, k))) : {};
  return {
    extra, // written by a newer version of the app: kept as is, so saving here doesn't erase it
    itemExtra, // the same for fields inside the item
    title: typeof plain.title === 'string' ? plain.title : '',
    body: typeof plain.body === 'string' ? plain.body : '',
    pinned: !!plain.pinned,
    tags: cleanTags(plain.tags),
    item: known, // a card or gift card; null for a plain note
    createdAt: validMs(plain.created) ? new Date(plain.created) : ts.createdAt,
    updatedAt: validMs(plain.modified) ? new Date(plain.modified) : ts.updatedAt,
  };
}

/** Everything the user can see or edit, for telling whether a synced version differs. */
const fingerprint = (n) => JSON.stringify([n.broken, payloadOf(n)]);

/**
 * Apply a batch of Firestore changes. All notes in the batch are decrypted in
 * parallel (Web Crypto runs off the main thread), then applied in order, so
 * unlocking a vault with hundreds of notes doesn't decrypt them one by one.
 */
export async function applyChanges(changes, epoch, key, uid, firstLoad = false) {
  const plains = await Promise.all(changes.map((c) => {
    if (c.type === 'removed' || (c.pending && S.notes.has(c.id))) return null;
    return decryptJson(key, c.data, noteAad(uid, c.id)).catch(() => BROKEN);
  }));
  if (epoch !== S.epoch) return;

  let refreshCurrent = false;
  let changedAny = false;
  changes.forEach((c, i) => {
    if (c.type === 'removed') {
      changedAny = S.notes.delete(c.id) || changedAny;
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
    const existing = S.notes.get(c.id);
    const isCurrent = S.currentId === c.id;
    // This note has local changes that aren't on the server yet: they are newer.
    if (existing && (S.writes.has(c.id) || (isCurrent && S.dirty))) return;
    if (plain === BROKEN) {
      changedAny = true;
      S.notes.set(c.id, { id: c.id, ...ts, title: '', body: '', pinned: false, tags: [], broken: true });
      return;
    }
    const next = { ...noteFields(plain, ts), broken: false };
    if (existing && fingerprint({ ...existing, broken: !!existing.broken }) === fingerprint(next)) return; // e.g. our own save coming back
    changedAny = true;
    S.notes.set(c.id, Object.assign(existing || { id: c.id }, next));
    if (isCurrent) refreshCurrent = true;
  });
  if (!changedAny && !firstLoad) return;
  if (refreshCurrent) fillEditor(true);
  renderList();
  updateMeta();
  itemsSynced();
  search?.notesChanged();
}

// ---------- saving ----------
/** Plaintext that gets encrypted for a note (dates live inside the ciphertext). */
export const payloadOf = (n) => ({
  ...n.extra,
  title: n.title,
  body: n.body,
  pinned: !!n.pinned,
  ...(n.tags?.length ? { tags: n.tags } : {}), // only stored when there are any
  ...(n.item ? { item: { ...n.itemExtra, ...n.item } } : {}),
  created: n.createdAt.getTime(),
  modified: n.updatedAt.getTime(),
});

/**
 * Run one write or delete after the ones before it. `start` prepares it and returns { write }, the
 * promise of the server's confirmation; the next one doesn't wait for that, so offline edits never
 * block the queue (Firestore applies them in call order).
 */
function enqueue(id, start) {
  S.writes.set(id, (S.writes.get(id) || 0) + 1);
  S.encrypting++;
  const step = S.saveChain.then(start).finally(() => { S.encrypting--; });
  S.saveChain = step.then(() => {}, () => {});
  return step.then(({ write }) => write).finally(() => {
    const left = S.writes.get(id) - 1;
    if (left) S.writes.set(id, left);
    else S.writes.delete(id);
  });
}

export function queueWrite(id, payload, create) {
  const key = S.key;
  const uid = S.user.uid;
  return enqueue(id, async () => {
    const { iv, ct } = await encryptJson(key, payload, noteAad(uid, id));
    if (ct.length > MAX_CT) {
      const err = new Error('This note is too large to save (limit ≈ 600 KB).');
      err.code = 'too-large';
      throw err;
    }
    const ref = doc(db, 'users', uid, 'notes', id);
    const write = create
      ? setDoc(ref, { v: 1, iv, ct, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
      : updateDoc(ref, { v: 1, iv, ct, updatedAt: serverTimestamp() });
    return { write };
  });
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
      if (S.currentId === id && !S.dirty && !S.writes.has(id)) setStatus('saved');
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
  // With offline access on, Firestore keeps unconfirmed writes on the device: no need to warn.
  const unconfirmed = S.encrypting > 0 || (S.writes.size > 0 && !offlineCacheActive);
  if (unconfirmed || itemDirty() || (S.dirty && !emptyDraft)) {
    saveItem();
    saveNow();
    e.preventDefault();
    e.returnValue = '';
  }
});

export function queueDelete(id) {
  const uid = S.user.uid;
  enqueue(id, () => ({ write: deleteDoc(doc(db, 'users', uid, 'notes', id)) })).catch((err) => {
    console.error(err);
    toast('Could not delete the note on the server.', 'error');
  });
}

