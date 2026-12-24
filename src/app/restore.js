// Vault Notes — Restore from an encrypted backup (see doExport('encrypted') in export.js).
//
// Restoring only ever adds: notes that are missing come back, notes you already have are never
// changed or deleted. Everything is re-encrypted with this vault's key, so a backup also restores
// into a new vault or account. The file is decrypted in this tab and never uploaded.

import { doc, getDocs } from 'firebase/firestore';
import { decryptJson, noteAad, unlockVault } from '../crypto.js';
import { S } from './state.js';
import { notesCol } from './auth.js';
import { noteFields, payloadOf, queueWrite } from './store.js';
import { isEmptyNote } from './grid.js';

const fail = (message, code) => Object.assign(new Error(message), { code });
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Read and check the backup file's outer (unencrypted) structure. */
export async function readBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { /* not JSON: reported below */ }
  if (data?.format !== 'vault-notes-encrypted-backup') throw fail('This is not a Vault Notes encrypted backup.');
  if (data.version !== 1) throw fail('This backup was made by a newer version of the app.');
  if (typeof data.uid !== 'string' || !data.vault || !Array.isArray(data.notes)) throw fail('This backup file is damaged.');
  if (!data.notes.length) throw fail('This backup has no notes in it.');
  return data;
}

/** Decrypt every note; unreadable ones come back as null. */
const decryptAll = (key, { uid, notes }) => Promise.all(notes.map(async (x) => {
  try {
    if (!ID_RE.test(x.id)) return null;
    const plain = await decryptJson(key, x, noteAad(uid, x.id));
    const date = (v) => { const d = new Date(v); return Number.isNaN(+d) ? new Date() : d; };
    return { id: x.id, ...noteFields(plain, { createdAt: date(x.createdAt), updatedAt: date(x.updatedAt) }) };
  } catch {
    return null;
  }
}));

async function openBackup(data, passphrase) {
  // A backup of this same vault opens with the key already in memory, even if the
  // passphrase was changed since. Any other backup needs the passphrase it was made with.
  if (data.uid === S.user.uid) {
    const notes = await decryptAll(S.key, data);
    if (notes.some(Boolean)) return notes;
  }
  if (!passphrase) throw fail('Enter the vault passphrase this backup was made with.', 'need-passphrase');
  let key;
  try {
    key = await unlockVault(passphrase, data.vault, data.uid);
  } catch (err) {
    if (err?.name === 'OperationError') throw fail('That passphrase does not open this backup.', 'need-passphrase');
    throw fail('This backup file is damaged.');
  }
  const notes = await decryptAll(key, data);
  if (!notes.some(Boolean)) throw fail('None of the notes in this backup could be decrypted. The file may be damaged.');
  return notes;
}

const contentKey = (n) => JSON.stringify([n.title, n.body, n.tags || [], n.item || null]);

/**
 * @param {object} data        from readBackup()
 * @param {{passphrase?: string, copies?: boolean}} opts
 *   copies = also add the backup's version of notes that have changed since, as separate notes
 * @returns counts: added, copied, same, changed (differ, left alone), unreadable, failed
 */
export async function restoreBackup(data, { passphrase = '', copies = false } = {}) {
  if (!navigator.onLine) throw fail('Connect to the internet first, then restore.');
  const epoch = S.epoch;
  const locked = () => fail('The vault was locked. Nothing was restored.');
  const notes = await openBackup(data, passphrase);
  if (epoch !== S.epoch) throw locked();

  // Compare against the complete set of notes, not a list that is still loading.
  await S.saveChain;
  const snap = await getDocs(notesCol());
  await S.snapQueue;
  if (epoch !== S.epoch) throw locked();
  if (snap.docs.some((d) => !S.notes.has(d.id))) throw fail('Your notes are still loading. Try again in a moment.');

  const res = { added: 0, copied: 0, same: 0, changed: 0, unreadable: 0, failed: 0 };
  const known = new Set([...S.notes.values()].filter((n) => !n.broken).map(contentKey));
  const seen = new Set();
  const writes = [];
  const add = (n, id, kind) => writes.push(queueWrite(id, payloadOf(n), true).then(
    () => { res[kind]++; },
    (err) => { console.error(err); res.failed++; },
  ));
  for (const n of notes) {
    if (!n) { res.unreadable++; continue; }
    if (seen.has(n.id) || isEmptyNote(n)) continue;
    seen.add(n.id);
    const mine = S.notes.get(n.id);
    if (!mine) { add(n, n.id, 'added'); continue; }
    if (known.has(contentKey(n))) { res.same++; continue; }
    // The vault's own copy can't be decrypted: bring the note back next to it.
    if (mine.broken) { add(n, doc(notesCol()).id, 'added'); continue; }
    const copy = { ...n, title: `${n.title.trim()} (backup)`.trim() };
    if (known.has(contentKey(copy))) res.same++; // copied by an earlier restore
    else if (copies) add(copy, doc(notesCol()).id, 'copied');
    else res.changed++;
  }
  await Promise.all(writes);
  return res;
}

/** One-line result for the settings dialog. */
export function restoreSummary(r) {
  const notes = (n) => `${n} note${n === 1 ? '' : 's'}`;
  return [
    r.added ? `${notes(r.added)} restored.` : 'No missing notes to restore.',
    r.copied && `${notes(r.copied)} added as “(backup)” copies.`,
    r.same && `${notes(r.same)} already here.`,
    r.changed && `${notes(r.changed)} changed since the backup and left as is.`,
    r.unreadable && `${notes(r.unreadable)} in the file could not be read.`,
    r.failed && `${notes(r.failed)} could not be saved. Try again.`,
  ].filter(Boolean).join(' ');
}
