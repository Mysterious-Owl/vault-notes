// Vault Notes — Exports: one note / all notes as Markdown or JSON, encrypted backup.

import { getDocs } from 'firebase/firestore';
import { download, slug, toast } from '../util.js';
import { isoDay } from '../dates.js';
import { S } from './state.js';
import { confirmDialog } from './ui.js';
import { notesCol } from './auth.js';
import { saveNow, toDate } from './store.js';
import { displayTitle, sortedNotes } from './grid.js';
import { itemRows } from '../items.js';

// ---------- export ----------
export function noteToMd(n) {
  const title = n.title.trim();
  const tags = n.tags?.length ? `Tags: ${n.tags.map((t) => `#${t.replace(/\s+/g, '-')}`).join(' ')}\n\n` : '';
  const fields = n.item ? `${itemRows(n.item).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\n\n` : '';
  return `${title ? `# ${title}\n\n` : ''}${tags}${fields}${n.body}`.trimEnd() + '\n';
}

export async function confirmPlaintext() {
  return confirmDialog({
    title: 'Export unencrypted?',
    body: 'The exported file will contain your notes in PLAIN TEXT, including any card numbers or passwords. Store it somewhere safe and delete it when done. For backups, prefer “Encrypted backup”.',
    confirmText: 'Export plain text',
    danger: true,
  });
}

/**
 * kind: 'encrypted' | 'all-md' | 'all-json' | 'note-md' (the open note).
 * ids: limit to these notes (multi-select); otherwise every note.
 */
export async function doExport(kind, { ids = null } = {}) {
  saveNow();
  const only = ids ? new Set(ids) : null;
  const notes = sortedNotes().filter((n) => !n.broken && (!only || only.has(n.id)));
  const base = only ? `vault-notes-${notes.length}-selected-${isoDay()}` : `vault-notes-${isoDay()}`;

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
          notes: 'AES-256-GCM decrypt(ct, iv, aad="vault-notes:note:v1:{uid}:{id}") -> JSON {title, body, pinned, tags?, item?, created, modified (epoch ms)} (space-padded)',
        },
        notes: snap.docs.filter((d) => !only || only.has(d.id)).map((d) => {
          const x = d.data();
          return { id: d.id, v: x.v, iv: x.iv, ct: x.ct, createdAt: toDate(x.createdAt).toISOString(), updatedAt: toDate(x.updatedAt).toISOString() };
        }),
      };
      download(only ? `${base}-encrypted.json` : `vault-notes-encrypted-${isoDay()}.json`, JSON.stringify(out, null, 2), 'application/json');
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
    if (only && notes.length === 1) download(`${slug(displayTitle(notes[0]))}.md`, noteToMd(notes[0]), 'text/markdown;charset=utf-8');
    else download(`${base}.md`, notes.map(noteToMd).join('\n---\n\n'), 'text/markdown;charset=utf-8');
  } else if (kind === 'all-json') {
    const out = notes.map((n) => ({
      id: n.id, title: n.title, body: n.body, pinned: n.pinned, tags: n.tags || [], ...(n.item ? { item: n.item } : {}),
      createdAt: n.createdAt.toISOString(), updatedAt: n.updatedAt.toISOString(),
    }));
    download(`${base}.json`, JSON.stringify(out, null, 2), 'application/json');
  }
}

