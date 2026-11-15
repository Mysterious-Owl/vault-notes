// Vault Notes — DOM event wiring for the home page, note dialog and global keyboard shortcuts.

import { $, $$ } from '../util.js';
import { S, prefs, search } from './state.js';
import { lock } from './vault.js';
import { saveNow, setStatus } from './store.js';
import { columnCount, renderList, scheduleList, setLayout } from './grid.js';
import { closeNote, deleteCurrent, editAtPoint, keepCaretVisible, markDirty, newNote, openNote, recordHistory, scheduleMeta, setMode, syncMirror, toggleInfo, undoRedo, updateMeta } from './editor.js';
import { applyMd, handleListEnter, insertText } from './mdtools.js';
import { doExport } from './export.js';

// ---------- app wiring ----------
export function wireApp() {
  const dlg = $('#dlg-note');

  // top bar: logo locks; floating + creates a note; layout lives in Settings
  $('#btn-brand').addEventListener('click', () => lock());
  $('#btn-fab').addEventListener('click', () => newNote());
  for (const b of $$('#set-layout [data-layout]')) b.addEventListener('click', () => setLayout(b.dataset.layout));

  // cards: single click = view, double click = edit
  for (const grid of [$('#grid-pinned'), $('#grid-others')]) {
    grid.addEventListener('click', (e) => {
      const card = e.target.closest('.card-note');
      if (!card) return;
      clearTimeout(S.clickTimer);
      if (e.detail >= 2) { openNote(card.dataset.id, 'edit'); return; }
      S.clickTimer = setTimeout(() => openNote(card.dataset.id, 'view'), 220);
    });
    grid.addEventListener('keydown', (e) => {
      const card = e.target.closest('.card-note');
      if (!card) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNote(card.dataset.id, e.shiftKey ? 'edit' : 'view'); }
    });
  }
  // re-flow the masonry when the column count changes
  let lastCols = 0;
  new ResizeObserver(() => {
    const cols = columnCount($('#grid-others'));
    if (cols !== lastCols) { lastCols = cols; if (S.key) renderList(); }
  }).observe($('#home'));

  // note dialog
  $('#btn-close').addEventListener('click', closeNote);
  $('#btn-delete').addEventListener('click', deleteCurrent);
  $('#btn-export-note').addEventListener('click', () => doExport('note-md'));
  $('#btn-mode').addEventListener('click', () => {
    setMode(S.mode === 'edit' ? 'view' : 'edit');
    if (S.mode === 'edit') $('#note-body').focus();
  });
  // ⓘ info panel: the button toggles it; a click elsewhere in the note or Esc closes it first
  $('#btn-info').addEventListener('click', (e) => { e.stopPropagation(); toggleInfo(); });
  $('#note-info').addEventListener('click', (e) => e.stopPropagation());
  dlg.addEventListener('click', () => { if (!$('#note-info').hidden) toggleInfo(false); });

  dlg.addEventListener('cancel', (e) => { // Esc
    e.preventDefault();
    if (!$('#note-info').hidden) toggleInfo(false);
    else closeNote();
  });
  dlg.addEventListener('close', () => { if (S.currentId) closeNote(); });     // closed any other way
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeNote(); }); // backdrop
  $('#preview').addEventListener('dblclick', (e) => {
    if (e.target.closest('a, button, input, .secret')) return;
    editAtPoint(e);
  });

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
    scheduleList();
    updateMeta(); // refresh the info panel (Pinned)
  });

  $('#note-title').addEventListener('input', (e) => {
    const n = S.notes.get(S.currentId);
    if (!n) return;
    n.title = e.target.value;
    markDirty();
    recordHistory();
  });
  $('#note-title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (S.mode !== 'edit') setMode('edit');
      $('#note-body').focus();
    }
  });

  const body = $('#note-body');
  body.addEventListener('input', () => {
    const n = S.notes.get(S.currentId);
    if (!n) return;
    n.body = body.value;
    syncMirror();
    markDirty();
    recordHistory();
    search?.bodyEdited(); // keep editor highlights aligned while typing
    keepCaretVisible();
  });
  body.addEventListener('keyup', (e) => {
    if (/^(Arrow|Page|Home|End|Enter)/.test(e.key)) keepCaretVisible();
  });

  // Undo / redo: our own per-note history replaces the textarea's native one, so
  // checkbox ticks, toolbar actions and remote updates are undoable too.
  $('#btn-undo').addEventListener('click', () => undoRedo(false));
  $('#btn-redo').addEventListener('click', () => undoRedo(true));
  for (const el of [body, $('#note-title')]) {
    el.addEventListener('beforeinput', (e) => { // e.g. mobile keyboards, context menu
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault();
        undoRedo(e.inputType === 'historyRedo');
      }
    });
  }

  // Selection → "Selected N chars · M words" in the footer
  document.addEventListener('selectionchange', () => { if (dlg.open) scheduleMeta(); });
  for (const el of [body, $('#note-title')]) {
    for (const ev of ['select', 'selectionchange', 'keyup', 'mouseup', 'blur']) el.addEventListener(ev, () => scheduleMeta());
  }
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

  // global shortcuts
  document.addEventListener('keydown', (e) => {
    if (!S.key) return;
    const mod = e.ctrlKey || e.metaKey;
    const alt = e.altKey && !mod && !e.shiftKey;

    // Esc on the home page locks (Esc inside the note dialog closes it — see 'cancel').
    if (e.key === 'Escape' && !e.defaultPrevented && !mod && !e.altKey) {
      if ($$('dialog[open]').length) return;
      const a = document.activeElement;
      if (a && a.id === 'search') { a.blur(); return; } // first Esc leaves the search box
      e.preventDefault();
      lock();
      return;
    }
    if (alt && e.code === 'KeyL') { e.preventDefault(); lock(); return; }
    // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y inside an open note (not when another dialog is on top)
    if (mod && !e.altKey && dlg.open && $$('dialog[open]').length === 1
      && (e.code === 'KeyZ' || (e.code === 'KeyY' && !e.shiftKey))) {
      e.preventDefault(); // also suppresses the textarea's native undo
      undoRedo(e.code === 'KeyY' || e.shiftKey);
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && e.code === 'KeyS') { e.preventDefault(); saveNow(); return; }
    if (alt && e.code === 'KeyP' && S.currentId) {
      e.preventDefault();
      setMode(S.mode === 'edit' ? 'view' : 'edit');
      if (S.mode === 'edit') $('#note-body').focus();
      return;
    }
    if (alt && e.code === 'KeyN') { e.preventDefault(); if (!$$('dialog[open]:not(#dlg-note)').length) newNote(); return; }
    if (alt && e.code === 'KeyS' && dlg.open) closeNote(); // leave the note to search
    // Search: Alt+S focus, Alt+I case, Alt+W word, Alt+R regex,
    // Alt+C copy matches, Alt+↓/↑ next/previous match in the open note
    if (alt && search?.shortcut(e.code)) e.preventDefault();
  });

  window.addEventListener('online', () => { if (S.pending) setStatus('saving'); });
  window.addEventListener('offline', () => { if (S.pending || S.dirty) setStatus('saving'); });

  setLayout(prefs.layout);

  // refresh relative times
  setInterval(() => { if (S.key) { if (!dlg.open) scheduleList(); updateMeta(); } }, 60_000);
}

