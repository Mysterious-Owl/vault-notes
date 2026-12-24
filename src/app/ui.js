// Vault Notes — Small UI helpers: screens, form messages, busy buttons, confirm dialog, fatal errors.

import { $ } from '../util.js';
import { SCREENS } from './state.js';

export function fatal(err) {
  console.error(err);
  $('#error-text').textContent = 'Unexpected error. Please reload the page.';
  showScreen('error');
}

export function showScreen(name) {
  for (const s of SCREENS) $(`#screen-${s}`).hidden = s !== name;
}

export function msg(el, text, kind = 'error') {
  el.textContent = text || '';
  el.dataset.kind = kind;
}

/** Disable a button and show a progress label; the button's text is its last child (after any icon). */
export function busy(btn, on, label) {
  const text = btn.lastChild;
  if (on) {
    if (!('label' in btn.dataset)) btn.dataset.label = text.textContent;
    btn.disabled = true;
    btn.classList.add('busy');
    if (label) text.textContent = label;
  } else {
    btn.disabled = false;
    btn.classList.remove('busy');
    if ('label' in btn.dataset) {
      text.textContent = btn.dataset.label;
      delete btn.dataset.label;
    }
  }
}

/** Bring a pin button in line with a note's state. */
export function showPinned(btn, pinned) {
  btn.classList.toggle('on', pinned);
  btn.setAttribute('aria-pressed', String(pinned));
  btn.title = pinned ? 'Unpin' : 'Pin';
}

// ---------- dialogs ----------
export function confirmDialog({ title, body, confirmText = 'Confirm', danger = false }) {
  const dlg = $('#dlg-confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-body').textContent = body;
  const ok = $('#confirm-ok');
  ok.textContent = confirmText;
  ok.classList.toggle('danger', danger);
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      if (dlg.open) dlg.close();
      resolve(v);
    };
    ok.onclick = () => done(true);
    $('#confirm-cancel').onclick = () => done(false);
    dlg.onclose = () => done(false);
    dlg.showModal();
    $('#confirm-cancel').focus();
  });
}

