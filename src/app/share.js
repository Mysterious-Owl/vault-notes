// Vault Notes — Text shared from other apps (Android: Share → Vault Notes).
//
// The share arrives as a POST to /share. public/share-sw.js answers it on the device, so the text
// never goes to a server, and holds it in memory until this page asks for it. It is kept here (in
// memory) while you unlock, then you choose what to save it as.

import { parseShared } from '../items.js';
import { $, $$, toast } from '../util.js';
import { S } from './state.js';
import { markDirty, newNote, recordHistory } from './editor.js';
import { newItem } from './items.js';

const MAX = 100_000;
let parsed = null;

/** At start-up: pick up the shared text, if this launch came from a share. */
export async function receiveShare() {
  if (!new URLSearchParams(location.search).has('shared')) return;
  history.replaceState(null, '', location.pathname);
  const reg = await navigator.serviceWorker?.getRegistration('/share');
  const data = reg?.active && await new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(e.data);
    setTimeout(resolve, 3000, null);
    reg.active.postMessage('take-share', [port2]);
  });
  const str = (v) => (typeof v === 'string' ? v.trim().slice(0, MAX) : '');
  const title = str(data?.title).slice(0, 200);
  let text = str(data?.text);
  const url = str(data?.url);
  if (url && !text.includes(url)) text = text ? `${text}\n${url}` : url;
  if (!text && !title) { toast('Nothing was received. Please share it again.', 'error', 6000); return; }
  S.shared = { title, text: text || title };
  if (S.key) showShare();
  else $('#share-waiting').hidden = false;
}

/** Ask what to save the shared text as (called after unlocking). */
export function showShare() {
  $('#share-waiting').hidden = true;
  if (!S.shared) return;
  const { title, text } = S.shared;
  parsed = parseShared(title && title !== text ? `${title}\n${text}` : text);
  $('#share-text').textContent = text;
  for (const b of $$('#dlg-share [data-share]')) {
    const best = b.dataset.share === parsed.suggest;
    b.classList.toggle('primary', best);
    b.classList.toggle('ghost', !best);
  }
  $('#dlg-share').showModal();
  $(`#dlg-share [data-share=${parsed.suggest}]`).focus();
}

/** Forget the shared text (saved, discarded or locked). */
export function resetShare() {
  S.shared = null;
  parsed = null;
  $('#share-text').textContent = '';
  if ($('#dlg-share').open) $('#dlg-share').close();
}

export function wireShare() {
  for (const b of $$('#dlg-share [data-share]')) {
    b.addEventListener('click', () => {
      const kind = b.dataset.share;
      const { title, text } = S.shared;
      const p = parsed;
      resetShare();
      if (kind !== 'note') { newItem(kind, { ...p[kind], title: p[kind].title || title }); return; }
      newNote(text, title !== text ? title : '');
      markDirty(); // it already has content: save it
      recordHistory();
    });
  }
  $('#share-discard').addEventListener('click', resetShare);
  $('#dlg-share').addEventListener('close', () => { if (S.shared) resetShare(); });
}
