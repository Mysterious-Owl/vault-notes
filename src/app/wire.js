// Vault Notes — DOM event wiring for the home page, note dialog and global keyboard shortcuts.

import { $, $$ } from '../util.js';
import { S, prefs, search } from './state.js';
import { lock } from './vault.js';
import { saveNow, setStatus } from './store.js';
import { columnCount, renderList, scheduleList, setLayout } from './grid.js';
import { closeNote, deleteCurrent, editAtPoint, keepCaretVisible, markDirty, newNote, openNote, recordHistory, scheduleMeta, setMode, syncMirror, toggleInfo, undoRedo, updateMeta } from './editor.js';
import { applyMd, handleListEnter, insertText } from './mdtools.js';
import { doExport } from './export.js';
import { wireTags } from './tags.js';
import { convertNote, newItem, wireItems } from './items.js';
import { wireShare } from './share.js';
import { clearSelection, closeMenu, selectAll, selectRange, selecting, toggleSelect, wireSelection } from './select.js';

// ---------- app wiring ----------
export function wireApp() {
  const dlg = $('#dlg-note');

  // top bar: logo locks; floating + creates a note; layout lives in Settings
  $('#btn-brand').addEventListener('click', () => lock());
  const addShown = () => (['card', 'gift', 'login'].includes(S.filter) ? newItem(S.filter) : newNote());
  $('#btn-fab').addEventListener('click', () => { if (search?.filtering()) newNote(); else addShown(); });
  $('#btn-fab-card').addEventListener('click', () => newItem('card'));
  for (const b of $$('#type-filter [data-type]')) {
    b.addEventListener('click', () => { S.filter = b.dataset.type; $('#home').scrollTop = 0; renderList(); });
  }
  wireItems();
  wireShare();
  for (const b of $$('#set-layout [data-layout]')) b.addEventListener('click', () => setLayout(b.dataset.layout));

  // cards: single click = view, double click = edit.
  // Selecting: the ✓ on a card, Ctrl/⌘+click, Shift+click (range) or a long-press on touch;
  // while anything is selected, a click/tap toggles instead of opening.
  wireSelection();
  let press = null; // pending long-press {x, y, timer}
  const cancelPress = () => { if (press) { clearTimeout(press.timer); press = null; } };
  for (const grid of [$('#grid-pinned'), $('#grid-others')]) {
    grid.addEventListener('click', (e) => {
      const card = e.target.closest('.card-note');
      if (!card) return;
      const id = card.dataset.id;
      clearTimeout(S.clickTimer);
      if (Date.now() < S.lpUntil) { S.lpUntil = 0; return; } // the long-press already selected it
      if (e.shiftKey && (selecting() || S.selAnchor)) { selectRange(id); return; }
      if (selecting() || e.ctrlKey || e.metaKey || e.target.closest('.cn-check')) { toggleSelect(id); return; }
      if (e.detail >= 2) { openNote(id, 'edit'); return; }
      S.clickTimer = setTimeout(() => openNote(id, 'view'), 220);
    });
    grid.addEventListener('keydown', (e) => {
      const card = e.target.closest('.card-note');
      if (!card) return;
      const id = card.dataset.id;
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (plain && (e.key === 'x' || (selecting() && (e.key === 'Enter' || e.key === ' ')))) {
        e.preventDefault();
        if (e.shiftKey && e.key !== 'x') selectRange(id); else toggleSelect(id);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNote(id, e.shiftKey ? 'edit' : 'view'); }
    });
    // long-press (touch / pen) selects a note
    grid.addEventListener('pointerdown', (e) => {
      cancelPress();
      const card = e.target.closest('.card-note');
      if (!card || e.pointerType === 'mouse') return;
      press = {
        x: e.clientX, y: e.clientY,
        timer: setTimeout(() => {
          press = null;
          clearTimeout(S.clickTimer);
          S.lpUntil = Date.now() + 700;
          toggleSelect(card.dataset.id);
        }, 450),
      };
    });
    grid.addEventListener('pointermove', (e) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress();
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) grid.addEventListener(ev, cancelPress);
    grid.addEventListener('contextmenu', (e) => { // no "copy/share" menu on long-press
      if (press || Date.now() < S.lpUntil) e.preventDefault();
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
  $('#btn-convert').addEventListener('click', convertNote);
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
  window.addEventListener('popstate', () => { // Back gesture / button while a note is open
    if (dlg.open && !history.state?.vnNote) closeNote();
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeNote(); }); // backdrop
  $('#preview').addEventListener('dblclick', (e) => {
    if (e.target.closest('a, button, input, .secret, li.task')) return; // a task line toggles instead
    editAtPoint(e);
  });
  // Tapping anywhere on a checklist line ticks it (not only the small box).
  $('#preview').addEventListener('click', (e) => {
    if (e.target.closest('a, button, input, .secret, code, pre')) return;
    const li = e.target.closest('li');
    if (!li || !li.classList.contains('task')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && li.contains(sel.anchorNode)) return; // selecting text, not ticking
    li.querySelector(':scope > input[type=checkbox]')?.click();
  });
  wireTags();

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
  // A phone's "Select all" (or a drag past the note) would select the whole page: keep the
  // selection inside the note text while a note is being viewed.
  document.addEventListener('selectionchange', () => {
    if (!dlg.open || S.mode !== 'view') return;
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const preview = $('#preview');
    const r = sel.getRangeAt(0);
    if (preview.contains(r.commonAncestorContainer) || !r.intersectsNode(preview)) return;
    const inside = document.createRange();
    inside.selectNodeContents(preview);
    if (r.compareBoundaryPoints(Range.START_TO_START, inside) < 0) r.setStart(inside.startContainer, inside.startOffset);
    if (r.compareBoundaryPoints(Range.END_TO_END, inside) > 0) r.setEnd(inside.endContainer, inside.endOffset);
    sel.removeAllRanges();
    sel.addRange(r);
  });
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
      if (selecting()) { // first Esc closes the export menu, then clears the selection
        e.preventDefault();
        if (!closeMenu()) clearSelection();
        return;
      }
      const a = document.activeElement;
      if (a && a.id === 'search') { a.blur(); return; } // first Esc leaves the search box
      e.preventDefault();
      lock();
      return;
    }
    // Ctrl+A: only the note's text (not the whole page); on the home page, every shown note.
    if (mod && !e.shiftKey && !e.altKey && e.code === 'KeyA') {
      const a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return; // that field only (native)
      e.preventDefault();
      const open = $$('dialog[open]');
      if (!open.length) { selectAll(); return; }
      const top = open[open.length - 1];
      if (top === dlg && S.mode === 'edit') { const ta = $('#note-body'); ta.focus(); ta.select(); return; }
      const range = document.createRange();
      range.selectNodeContents(top === dlg ? $('#preview') : top);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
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

  // Phones: the on-screen keyboard shrinks only the *visual* viewport (iOS, older Android),
  // which would leave the bottom of a full-screen note hidden behind it with no way to
  // scroll there. Size the dialog to the visible area and keep the caret in view.
  const vv = window.visualViewport;
  if (vv) {
    let raf = 0;
    let full = { w: 0, h: 0 }; // tallest visible height seen at this width = keyboard closed
    const fit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const root = document.documentElement;
        root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
        root.style.setProperty('--vvtop', `${Math.round(vv.offsetTop)}px`);
        if (Math.round(vv.width) !== full.w) full = { w: Math.round(vv.width), h: vv.height };
        full.h = Math.max(full.h, vv.height);
        const a = document.activeElement;
        const typing = !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'checkbox'));
        // keyboard open: hide the "Encrypted · saved" line so the note gets the room
        root.classList.toggle('kb-open', typing && full.h - vv.height > 120);
        if (dlg.open) keepCaretVisible();
      });
    };
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    document.addEventListener('focusin', fit);
    document.addEventListener('focusout', fit);
    fit();
  }

  window.addEventListener('online', () => { if (S.pending) setStatus('saving'); });
  window.addEventListener('offline', () => { if (S.pending || S.dirty) setStatus('saving'); });

  setLayout(prefs.layout);

  // refresh relative times
  setInterval(() => { if (S.key) { if (!dlg.open) scheduleList(); updateMeta(); } }, 60_000);
}

