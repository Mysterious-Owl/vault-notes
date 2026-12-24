// Vault Notes — Note dialog: view/edit modes, preview, counts, undo/redo, create / close / delete.

import { doc } from 'firebase/firestore';
import { renderMarkdown } from '../markdown.js';
import { secretSpans } from '../searchcore.js';
import { $, copySensitive, fmtNum, h, plural, textStats, toast } from '../util.js';
import { fmtDate, fmtFull } from '../dates.js';
import { icon } from '../icons.js';
import { S, search, noteHistory } from './state.js';
import { showPinned } from './ui.js';
import { notesCol } from './auth.js';
import { payloadOf, queueDelete, queueWrite, saveNow, scheduleSave, setStatus } from './store.js';
import { isEmptyNote, renderList, scheduleList } from './grid.js';
import { renderTags, resetTags } from './tags.js';
import { openItem } from './items.js';

// ---------- note dialog ----------
export function syncMirror() {
  const n = S.notes.get(S.currentId);
  // The mirror sizes the auto-growing editor and carries search highlights.
  $('#note-mirror').textContent = `${n ? n.body : ''}\n`;
}

/** The editor auto-grows inside the dialog's scroller, so scroll that to follow the caret. */
export function keepCaretVisible() {
  const ta = $('#note-body');
  const node = $('#note-mirror').firstChild;
  if (!node || document.activeElement !== ta || S.mode !== 'edit') return;
  const pos = Math.min(ta.selectionEnd, node.length - 1);
  if (pos < 0) return;
  const r = new Range();
  r.setStart(node, pos);
  r.setEnd(node, pos + 1);
  const rect = r.getBoundingClientRect();
  if (!rect.height) return;
  const sc = $('#note-scroll');
  const box = sc.getBoundingClientRect();
  if (rect.bottom > box.bottom - 12) sc.scrollTop += rect.bottom - box.bottom + 40;
  else if (rect.top < box.top + 8) sc.scrollTop -= box.top - rect.top + 40;
}

// ---------- Back gesture ----------
// Phones (and the installed app) close a note with the system Back gesture: opening a note
// adds a history entry (unless one is still there) and Back pops it → closeNote. Chrome may
// deliver Back to the dialog as 'cancel' instead, which also closes it. Closing another way
// leaves the entry for the next note (no async history.back() that could race a reopen).
export function pushNoteEntry() { if (!history.state?.vnNote) history.pushState({ vnNote: true }, ''); }

/** Switch the open note between 'view' (rendered Markdown) and 'edit' (textarea). */
export function setMode(mode, { render = true } = {}) {
  S.mode = mode === 'edit' ? 'edit' : 'view';
  $('#panes').dataset.view = S.mode === 'edit' ? 'edit' : 'preview';
  $('#dlg-note').dataset.mode = S.mode;
  const btn = $('#btn-mode');
  const label = S.mode === 'edit' ? 'View' : 'Edit';
  btn.replaceChildren(icon(S.mode === 'edit' ? 'eye' : 'pen'));
  btn.title = `${label} (Alt+P)`;
  btn.setAttribute('aria-label', label);
  $('#toolbar').hidden = S.mode !== 'edit';
  if (render) renderPreview();
}

export function openNote(id, mode = 'view') {
  const n = S.notes.get(id);
  if (!n) return;
  if (n.broken) { toast('This note cannot be decrypted with your key.', 'error'); return; }
  if (n.item) { openItem(id, mode); return; } // cards and gift cards have their own dialog
  if (S.currentId && S.currentId !== id) closeNote();
  S.currentId = id;
  S.dirty = false;
  S.openSnapshot = { title: n.title, body: n.body, pinned: n.pinned };
  const dlg = $('#dlg-note');
  setMode(mode, { render: false });
  fillEditor(false); // renders the preview once for the chosen mode
  noteHistory.open(id, editorState(n));
  updateHistoryButtons();
  if (!dlg.open) dlg.showModal();
  pushNoteEntry();
  $('#note-scroll').scrollTop = 0;
  setStatus(n.unsaved ? 'empty' : 'saved');
  if (mode === 'edit') {
    const ta = $('#note-body');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  } else {
    // Viewing: focus a button, never the title — on phones that would pop up the keyboard.
    $('#btn-mode').focus({ preventScroll: true });
  }
  search?.refreshNote({ keep: false, scroll: true }); // jump to the first match
}

/** Wipe the editor DOM (decrypted text) — used on close and lock. */
export function resetEditor() {
  $('#note-title').value = '';
  $('#note-body').value = '';
  $('#note-mirror').textContent = '';
  $('#preview').replaceChildren();
  $('#note-stats').replaceChildren();
  $('#note-edited').textContent = '';
  $('#note-info-list').replaceChildren();
  resetTags();
  toggleInfo(false);
}

/** Close the dialog: save, or discard/delete the note if it's empty. */
export function closeNote() {
  const id = S.currentId;
  const n = S.notes.get(id);
  if (n) {
    if (isEmptyNote(n)) {
      clearTimeout(S.saveTimer);
      S.dirty = false;
      if (n.unsaved) S.notes.delete(id);
      else removeNote(id, { message: 'Empty note deleted.', restore: S.openSnapshot });
    } else {
      saveNow();
    }
  }
  S.currentId = null;
  S.dirty = false;
  S.openSnapshot = null;
  const dlg = $('#dlg-note');
  if (dlg.open) dlg.close();
  resetEditor();
  search?.refreshNote();
  renderList();
}

export function fillEditor(fromRemote) {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const title = $('#note-title');
  const body = $('#note-body');
  if (fromRemote) {
    const { selectionStart: s, selectionEnd: e } = body;
    title.value = n.title;
    body.value = n.body;
    body.setSelectionRange(Math.min(s, body.value.length), Math.min(e, body.value.length));
    S.discreteNext = true;
    recordHistory(); // the remote version is its own undo step
    toast('Updated from another device.');
  } else {
    title.value = n.title;
    body.value = n.body;
  }
  syncMirror();
  renderTags();
  showPinned($('#btn-pin'), n.pinned);
  renderPreview();
  updateMeta();
}

/** Text currently selected in the open note (editor, title or rendered view), else ''. */
export function selectedText() {
  const a = document.activeElement;
  if (a === $('#note-body') || a === $('#note-title')) return a.value.slice(a.selectionStart, a.selectionEnd);
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && $('#preview').contains(sel.anchorNode)) return sel.toString();
  return '';
}

/** Footer: "1,234 chars · 210 words", plus "Selected 45 chars · 8 words of" when text is selected. */
export function updateMeta() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const all = textStats(n.body);
  const sel = selectedText();
  const parts = [`${plural(all.chars, 'char')} · ${plural(all.words, 'word')}`];
  if (sel) {
    const s = textStats(sel);
    parts.unshift(h('strong', { class: 'sel-stats' }, `Selected ${plural(s.chars, 'char')} · ${plural(s.words, 'word')}`), ' of ');
  }
  $('#note-stats').replaceChildren(...parts);
  $('#note-edited').textContent = ` · Edited ${fmtDate(n.updatedAt)}`;
  $('#note-meta').title = `Created ${fmtFull(n.createdAt)}\nEdited ${fmtFull(n.updatedAt)}`;
  if (!$('#note-info').hidden) renderInfo();
}

// ---------- note info panel (ⓘ) ----------
const TASK_RE = /^\s*[-*+] \[( |x|X)\]/gm;
const LINK_RE = /\bhttps?:\/\/[^\s<>()]+/g;

/** Approximate size of the note as stored on the server (padded, encrypted, base64). */
function encryptedSize(n) {
  const bytes = new TextEncoder().encode(JSON.stringify(payloadOf(n))).length;
  const sealed = Math.ceil((bytes + 1) / 256) * 256 + 16; // 256-byte padding + GCM tag
  return 4 * Math.ceil(sealed / 3);
}

const fmtSize = (b) => (b < 1024 ? `${b} B` : `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`);

export function renderInfo() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const { chars, words } = textStats(n.body);
  const lines = n.body ? n.body.split('\n').length : 0;
  const tasks = [...n.body.matchAll(TASK_RE)];
  const done = tasks.filter((m) => m[1].toLowerCase() === 'x').length;
  const secrets = secretSpans(n.body).length;
  const links = (n.body.match(LINK_RE) || []).length;
  const minutes = Math.max(1, Math.round(words / 220));
  const rows = [
    ['Created', `${fmtFull(n.createdAt)} (${fmtDate(n.createdAt)})`],
    ['Last edited', `${fmtFull(n.updatedAt)} (${fmtDate(n.updatedAt)})`],
    ['Characters', fmtNum(chars)],
    ['Words', fmtNum(words)],
    ['Lines', fmtNum(lines)],
    ['Reading time', words ? `~${minutes} min` : '—'],
    ['Checklist', tasks.length ? `${done} of ${tasks.length} done` : '—'],
    ['Hidden secrets', secrets ? String(secrets) : '—'],
    ['Links', links ? String(links) : '—'],
    ['Pinned', n.pinned ? 'Yes' : 'No'],
    ['Stored', n.unsaved ? 'Not saved yet (empty notes aren’t saved)' : `≈ ${fmtSize(encryptedSize(n))}, encrypted`],
  ];
  $('#note-info-list').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
}

export function toggleInfo(show = $('#note-info').hidden) {
  const panel = $('#note-info');
  panel.hidden = !show;
  $('#btn-info').setAttribute('aria-expanded', String(show));
  $('#btn-info').classList.toggle('on', show);
  if (show) renderInfo();
}

/** Refresh the footer soon. Counting words takes a while in a long note, so there it waits for a pause. */
export function scheduleMeta() {
  cancelAnimationFrame(S.metaRaf);
  clearTimeout(S.metaTimer);
  const long = (S.notes.get(S.currentId)?.body.length || 0) > 5000;
  if (long) S.metaTimer = setTimeout(updateMeta, 250);
  else S.metaRaf = requestAnimationFrame(updateMeta);
}

// ---------- undo / redo (session only) ----------
export const editorState = (n) => ({ title: n.title, body: n.body, caret: $('#note-body').selectionEnd });

/** Record the open note's state after a change. */
export function recordHistory() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  noteHistory.record(n.id, editorState(n), { discrete: S.discreteNext });
  S.discreteNext = false;
  updateHistoryButtons();
}

export function updateHistoryButtons() {
  const id = S.currentId;
  $('#btn-undo').disabled = !id || !noteHistory.canUndo(id);
  $('#btn-redo').disabled = !id || !noteHistory.canRedo(id);
}

export function undoRedo(redo) {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const state = redo ? noteHistory.redo(n.id) : noteHistory.undo(n.id);
  if (!state) return;
  n.title = state.title;
  n.body = state.body;
  $('#note-title').value = n.title;
  const ta = $('#note-body');
  ta.value = n.body;
  syncMirror();
  if (S.mode === 'edit') {
    if (document.activeElement !== $('#note-title')) {
      const c = Math.min(state.caret ?? n.body.length, n.body.length);
      ta.focus();
      ta.setSelectionRange(c, c);
      keepCaretVisible();
    }
  } else {
    renderPreview();
  }
  markDirty(); // saves the restored version like any edit
  search?.bodyEdited();
  updateHistoryButtons();
}

export function renderPreview() {
  const n = S.notes.get(S.currentId);
  if (n && S.mode !== 'edit') {
    const pv = $('#preview');
    if (!n.body.trim()) pv.replaceChildren(h('p', { class: 'muted' }, 'Empty note — double-click to write.'));
    else pv.replaceChildren(renderMarkdown(n.body, { onToggleTask: toggleTask, onCopy: copySensitive }));
  }
  search?.refreshNote({ keep: true, scroll: false });
}

export function toggleTask(lineNo, checked) {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  const lines = n.body.split('\n');
  if (lineNo >= lines.length) return;
  lines[lineNo] = lines[lineNo].replace(/\[( |x|X)\]/, checked ? '[x]' : '[ ]');
  n.body = lines.join('\n');
  $('#note-body').value = n.body;
  syncMirror();
  markDirty();
  S.discreteNext = true;
  recordHistory();
  renderPreview();
}

export function markDirty() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  n.updatedAt = new Date();
  S.dirty = true;
  setStatus(n.unsaved && isEmptyNote(n) ? 'empty' : 'unsaved');
  scheduleSave();
  scheduleList();
  scheduleMeta();
  search?.notesChanged();
}

/** Double-click in view mode: switch to edit and put the caret near the clicked text. */
export function editAtPoint(e) {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  let caret = n.body.length;
  const pos = document.caretPositionFromPoint?.(e.clientX, e.clientY);
  const r = pos ? null : document.caretRangeFromPoint?.(e.clientX, e.clientY);
  const node = pos ? pos.offsetNode : r?.startContainer;
  const offset = pos ? pos.offset : r?.startOffset;
  if (node && node.nodeType === Node.TEXT_NODE && node.nodeValue.trim()) {
    const idx = n.body.indexOf(node.nodeValue);
    if (idx >= 0) caret = idx + Math.min(offset ?? 0, node.nodeValue.length);
  }
  window.getSelection()?.removeAllRanges();
  setMode('edit');
  const ta = $('#note-body');
  ta.focus();
  ta.setSelectionRange(caret, caret);
  // bring the caret line into view
  const lineFrac = n.body.slice(0, caret).split('\n').length / Math.max(1, n.body.split('\n').length);
  const sc = $('#note-scroll');
  sc.scrollTop = Math.max(0, lineFrac * sc.scrollHeight - sc.clientHeight / 2);
}

export function newNote(initialBody = '', title = '') {
  if (!S.key) return;
  if (S.currentId) closeNote();
  const id = doc(notesCol()).id;
  const now = new Date();
  // Not written to the server until it has content (empty notes are never saved).
  S.notes.set(id, { id, title, body: initialBody, pinned: false, tags: [], createdAt: now, updatedAt: now, unsaved: true });
  search?.clear();
  openNote(id, 'edit');
}

/** Delete one note immediately; Undo re-creates it (we still hold the plaintext in memory). */
export function removeNote(id, { message = 'Note deleted.', restore = null } = {}) {
  removeNotes([id], { message, restore });
}

/** Delete several notes at once (multi-select) with a single Undo. */
export function removeNotes(ids, { message = null, restore = null } = {}) {
  const snapshots = [];
  for (const id of ids) {
    const n = S.notes.get(id);
    if (!n || n.broken) continue;
    snapshots.push({ ...n, ...(restore || {}), unsaved: false });
    S.notes.delete(id);
    queueDelete(id);
  }
  if (!snapshots.length) return;
  renderList();
  const epoch = S.epoch;
  const count = snapshots.length;
  toast(message || (count === 1 ? 'Note deleted.' : `${count} notes deleted.`), 'info', 8000, {
    label: 'Undo',
    fn: () => {
      if (!S.key || epoch !== S.epoch) return;
      for (const snapshot of snapshots) {
        if (isEmptyNote(snapshot)) continue;
        S.notes.set(snapshot.id, snapshot);
        queueWrite(snapshot.id, payloadOf(snapshot), true).catch((err) => {
          console.error(err);
          toast('Could not restore the note.', 'error');
        });
      }
      renderList();
      search?.notesChanged();
    },
  });
}

export function deleteCurrent() {
  const id = S.currentId;
  const n = S.notes.get(id);
  if (!n) return;
  clearTimeout(S.saveTimer);
  S.dirty = false;
  S.currentId = null;
  $('#dlg-note').close();
  resetEditor();
  search?.refreshNote(); // clear highlights/find bar of the closed note
  if (n.unsaved) { S.notes.delete(id); renderList(); return; }
  removeNote(id);
}

