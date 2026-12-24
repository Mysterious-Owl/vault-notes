// Vault Notes — After copying or sharing gift cards to pass them on: when you come back to the app, ask once
// whether they are used, and mark them all together with one comment.

import { markUsed, setUsedWhere } from '../items.js';
import { $, h, toast } from '../util.js';
import { S, search } from './state.js';
import { displayTitle, renderList } from './grid.js';
import { payloadOf, queueWrite } from './store.js';

const dlg = () => $('#dlg-used');
const openGift = (id) => { const n = S.notes.get(id); return n?.item?.type === 'gift' && !n.item.usedAt ? n : null; };

/**
 * Gift cards were copied or shared: ask about them on the next return to the app (`left` = it was left
 * already). Only their ids are kept, in memory.
 */
export function handedOut(notes, left = false) {
  S.handed = { ids: notes.map((n) => n.id), left };
}

/** Ask, if copied gift cards are waiting for it and the app was left since. Also called after unlocking. */
export function askUsed(tries = 40) {
  if (!S.handed?.left || !S.key || dlg().open || $('#dlg-share').open) return;
  const notes = S.handed.ids.map(openGift).filter(Boolean);
  if (!notes.length) { // just unlocked: the notes are still being loaded
    if (tries && !S.notes.size) setTimeout(askUsed, 300, tries - 1);
    else S.handed = null;
    return;
  }
  S.handed = null;
  $('#used-list').replaceChildren(...notes.map((n) => {
    const box = h('input', { type: 'checkbox', value: n.id });
    box.checked = true;
    return h('li', null, h('label', null, box, h('span', null, displayTitle(n)), h('small', null, n.item.amount)));
  }));
  $('#used-comment').value = '';
  dlg().showModal();
  $('#used-ok').focus();
}

function markAll() {
  const comment = $('#used-comment').value;
  const now = Date.now();
  const notes = [...dlg().querySelectorAll('input:checked')].map((x) => openGift(x.value)).filter(Boolean);
  dlg().close();
  if (!notes.length) return;
  for (const n of notes) {
    n.item = markUsed(n.item, true, now);
    if (comment.trim()) n.item = setUsedWhere(n.item, comment);
    n.pinned = false; // used cards move to the end of the list
    n.updatedAt = new Date(now);
  }
  renderList();
  search?.notesChanged();
  toast(`${notes.length} gift card${notes.length === 1 ? '' : 's'} marked as used.`, 'ok');
  Promise.allSettled(notes.map((n) => queueWrite(n.id, payloadOf(n), false))).then((results) => {
    const failed = results.filter((r) => r.status === 'rejected');
    if (!failed.length) return;
    console.error(failed.map((r) => r.reason));
    toast(`Could not save ${failed.length} of them on the server. Check your connection.`, 'error', 6000);
  });
}

export function wireUsed() {
  const left = () => { if (S.handed) S.handed.left = true; };
  const back = () => { if (document.visibilityState === 'visible') askUsed(); };
  window.addEventListener('blur', left);
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') left(); else back(); });
  $('#used-ok').addEventListener('click', markAll);
  $('#used-no').addEventListener('click', () => dlg().close());
  $('#used-comment').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); markAll(); } });
  dlg().addEventListener('close', () => { $('#used-list').replaceChildren(); $('#used-comment').value = ''; });
}
