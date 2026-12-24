// Vault Notes — Selecting several notes on the home page and acting on them together
// (pin / unpin, export, delete). Selection lives in memory only and is cleared on lock.

import { $, $$, copySensitive, toast } from '../util.js';
import { S } from './state.js';
import { renderList, sortedNotes } from './grid.js';
import { payloadOf, queueWrite } from './store.js';
import { removeNotes } from './editor.js';
import { doExport, noteToMd } from './export.js';
import { giftText } from '../items.js';
import { handedOut } from './used.js';

/** Notes that can't be decrypted (or were never saved) are not selectable. */
const selectable = (id) => {
  const n = S.notes.get(id);
  return !!n && !n.broken && !n.unsaved;
};

export const selecting = () => S.selected.size > 0;

/**
 * Bring the selection bar and card ticks in line with S.selected. Called after every change
 * and at the end of renderList (cards are cached elements, so their class is set here).
 * Notes that are no longer shown (deleted, or hidden by a search) drop out of the selection,
 * so an action never touches a note you can't see.
 */
export function syncSelection() {
  const shown = new Set(S.shownIds);
  for (const id of S.selected) if (!shown.has(id) || !selectable(id)) S.selected.delete(id);
  const count = S.selected.size;
  const bar = $('#selbar');
  if (count && bar.hidden) {
    bar.hidden = false;
    if (document.activeElement === $('#search')) $('#search').blur();
  } else if (!count && !bar.hidden) {
    const hadFocus = bar.contains(document.activeElement);
    bar.hidden = true;
    closeMenu();
    if (hadFocus) $('#home').focus({ preventScroll: true });
  }
  $('#home').classList.toggle('selecting', count > 0);
  $('#sel-count').textContent = `${count} selected`;
  const allPinned = count > 0 && [...S.selected].every((id) => S.notes.get(id)?.pinned);
  const pin = $('#sel-pin');
  pin.classList.toggle('on', allPinned);
  pin.title = allPinned ? 'Unpin' : 'Pin';
  pin.setAttribute('aria-label', pin.title);
  for (const card of $$('#home .card-note')) {
    const on = S.selected.has(card.dataset.id);
    card.classList.toggle('selected', on);
    if (count) card.setAttribute('aria-pressed', String(on));
    else card.removeAttribute('aria-pressed');
  }
}

export function toggleSelect(id) {
  if (!selectable(id)) return;
  if (S.selected.has(id)) S.selected.delete(id);
  else S.selected.add(id);
  S.selAnchor = id;
  syncSelection();
}

/** Shift+click: select every shown note between the last clicked one and this one. */
export function selectRange(id) {
  const ids = S.shownIds;
  const a = ids.indexOf(S.selAnchor);
  const b = ids.indexOf(id);
  if (a < 0 || b < 0) { toggleSelect(id); return; }
  for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) if (selectable(x)) S.selected.add(x);
  syncSelection();
}

export function selectAll() {
  for (const id of S.shownIds) if (selectable(id)) S.selected.add(id);
  syncSelection();
}

export function clearSelection() {
  S.selected.clear();
  S.selAnchor = null;
  syncSelection();
}

// ---------- export menu ----------
const menu = () => $('#sel-export-menu');
/** Close the export menu; returns true if it was open (Esc closes it first). */
export function closeMenu() {
  if (menu().hidden) return false;
  menu().hidden = true;
  $('#sel-export').setAttribute('aria-expanded', 'false');
  return true;
}
function openMenu() {
  menu().hidden = false;
  $('#sel-export').setAttribute('aria-expanded', 'true');
  menu().querySelector('button').focus();
}

// ---------- actions ----------
async function pinSelected() {
  const notes = [...S.selected].map((id) => S.notes.get(id)).filter(Boolean);
  const pinned = !notes.every((n) => n.pinned);
  const changed = notes.filter((n) => n.pinned !== pinned);
  for (const n of changed) n.pinned = pinned;
  clearSelection();
  renderList();
  const results = await Promise.allSettled(changed.map((n) => queueWrite(n.id, payloadOf(n), false)));
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length) {
    console.error(failed.map((r) => r.reason));
    toast(`Could not ${pinned ? 'pin' : 'unpin'} ${failed.length} note${failed.length === 1 ? '' : 's'}. Check your connection.`, 'error', 6000);
  } else {
    toast(`${notes.length} note${notes.length === 1 ? '' : 's'} ${pinned ? 'pinned' : 'unpinned'}.`, 'ok');
  }
}

function deleteSelected() {
  const ids = [...S.selected];
  clearSelection();
  removeNotes(ids); // Undo toast restores them
}

/**
 * Copy the selected notes (in display order) as one plain-text block; the clipboard clears after 30 s.
 * Gift cards are copied to be used or passed on: without source, history, tags and notes.
 */
async function copySelected() {
  const notes = sortedNotes().filter((n) => S.selected.has(n.id));
  if (!notes.length) return;
  clearSelection();
  const isGift = (n) => n.item?.type === 'gift';
  const allGifts = notes.every(isGift);
  const text = notes.map((n) => (isGift(n) ? giftText(n) + (allGifts ? '' : '\n') : noteToMd(n))).join(allGifts ? '\n\n' : '\n---\n\n');
  const ok = await copySensitive(text, `Copied ${notes.length} ${allGifts ? 'gift card' : 'note'}${notes.length === 1 ? '' : 's'}`);
  const gifts = notes.filter((n) => isGift(n) && !n.item.usedAt);
  if (ok && gifts.length) handedOut(gifts);
}

function exportSelected(kind) {
  const ids = [...S.selected];
  closeMenu();
  clearSelection();
  doExport(kind, { ids });
}

export function wireSelection() {
  $('#sel-clear').addEventListener('click', clearSelection);
  $('#sel-all').addEventListener('click', selectAll);
  $('#sel-copy').addEventListener('click', copySelected);
  $('#sel-pin').addEventListener('click', pinSelected);
  $('#sel-delete').addEventListener('click', deleteSelected);
  $('#sel-export').addEventListener('click', (e) => {
    e.stopPropagation();
    if (!closeMenu()) openMenu();
  });
  for (const b of $$('#sel-export-menu [data-sel-export]')) {
    b.addEventListener('click', () => exportSelected(b.dataset.selExport));
  }
  document.addEventListener('click', (e) => {
    if (!menu().hidden && !e.target.closest('#sel-export-menu')) closeMenu();
  });
}
