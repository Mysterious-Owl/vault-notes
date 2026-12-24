// Vault Notes — The dialog for cards, gift cards and passwords: open, edit, save, convert, delete.
// They are notes with an `item` in the encrypted payload (see ../items.js), so sync, search,
// selection, backup and delete are the same code as for notes.

import { doc } from 'firebase/firestore';
import { itemLabel, parseNote } from '../items.js';
import { $, toast } from '../util.js';
import { S, search } from './state.js';
import { showPinned } from './ui.js';
import { notesCol } from './auth.js';
import { payloadOf, queueWrite } from './store.js';
import { isEmptyNote, renderList } from './grid.js';
import { closeNote, pushNoteEntry, removeNote } from './editor.js';
import { itemDetails } from './item-view.js';
import { buildForm, fromForm, isFilled, toForm } from './item-form.js';

// The open dialog, or null:
//   id       the note's id (chosen up front for a new one)
//   form     { type, kind, values } while editing (see item-form.js), null while viewing
//   isNew    the form is not about an existing item (new, or a conversion)
//   convert  the parsed note that is being turned into an item; only Save does that
//   start    the form's content when it was opened, to tell whether it changed
let cur = null;

const dlg = () => $('#dlg-item');
const current = () => S.notes.get(cur?.id);

// ---------- drawing ----------
function render({ focus = false } = {}) {
  const editing = !!cur.form;
  $('#item-view-actions').hidden = editing;
  $('#item-edit-actions').hidden = !editing;
  if (editing) renderForm({ focus });
  else renderView();
  $('#item-scroll').scrollTop = 0;
}

function renderView() {
  const n = current();
  if (!n?.item) return;
  const { type, usedAt } = n.item;
  $('#item-heading').textContent = itemLabel(n.item);
  $('#item-body').replaceChildren(...itemDetails(n));
  showPinned($('#item-pin'), n.pinned);
  const used = $('#item-used');
  used.hidden = type !== 'gift';
  used.lastChild.textContent = usedAt ? 'Mark as not used' : 'Mark as used';
  used.classList.toggle('primary', !usedAt);
  used.classList.toggle('ghost', !!usedAt);
}

const TYPE_NAMES = { card: 'card', gift: 'gift card', login: 'password' };

function renderForm({ focus = false } = {}) {
  const { form, convert, isNew } = cur;
  $('#item-heading').textContent = `${convert ? 'Convert to' : isNew ? 'New' : 'Edit'} ${TYPE_NAMES[form.type]}`;
  $('#item-discard').lastChild.textContent = isNew && !convert ? 'Discard' : 'Cancel';
  $('#item-body').replaceChildren(buildForm(form, {
    typeSwitch: isNew,
    onType: (type) => {
      if (convert) cur.form = toForm(type, convert[type]); // what was found in the note for this type
      else form.type = type;
      renderForm({ focus: !convert });
    },
    onKind: (kind) => { form.kind = kind; renderForm(); },
    onSubmit: done,
  }));
  if (focus) $('#item-body input').focus();
}

// ---------- saving ----------
export function itemDirty() {
  if (!cur?.form || cur.convert) return false; // leaving a conversion keeps the note
  const f = fromForm(cur.form);
  return isFilled(f) && JSON.stringify(f) !== cur.start;
}

function write(n, create = false) {
  n.updatedAt = new Date();
  queueWrite(n.id, payloadOf(n), create).catch((err) => {
    console.error(err);
    toast('Could not save on the server. Check your connection and save again.', 'error', 6000);
  });
  renderList();
  search?.notesChanged();
}

/** Save the form if it has unsaved content (also called when the vault locks or the page closes). */
export function saveItem() {
  if (!S.key || !itemDirty()) return false;
  const f = fromForm(cur.form);
  const create = !S.notes.has(cur.id);
  if (create) S.notes.set(cur.id, { id: cur.id, pinned: false, tags: [], createdAt: new Date() });
  cur.start = JSON.stringify(f);
  write(Object.assign(current(), f), create);
  return true;
}

/** Save button / Enter. */
function done() {
  if (!cur?.form) return;
  const f = fromForm(cur.form);
  if (!isFilled(f)) { toast('Nothing to save yet.'); closeItem(); return; }
  const label = itemLabel(f.item);
  const n = current();
  const before = cur.convert && n && { title: n.title, body: n.body, item: null };
  cur.convert = null;
  if (saveItem()) {
    if (before) toast(`Converted to a ${label.toLowerCase()}.`, 'ok', 8000, { label: 'Undo', fn: () => undoConvert(n, before) });
    else toast(`${label} saved.`, 'ok');
  }
  if (cur.isNew) resetItem();
  else { cur.form = null; render(); }
}

function undoConvert(n, before) {
  if (!S.key || S.notes.get(n.id) !== n) return; // locked or deleted meanwhile
  if (cur?.id === n.id) resetItem();
  write(Object.assign(n, before));
}

function toggleUsed() {
  const n = current();
  if (n?.item?.type !== 'gift') return;
  n.item = { ...n.item, usedAt: n.item.usedAt ? 0 : Date.now() };
  if (n.item.usedAt) n.pinned = false; // used cards move to the end of the list
  write(n);
  renderView();
}

function togglePin() {
  const n = current();
  if (!n) return;
  n.pinned = !n.pinned;
  write(n);
  renderView();
}

// ---------- open / close ----------
function show(state, { focus = false } = {}) {
  if (S.currentId) closeNote();
  cur = { form: null, isNew: false, convert: null, start: '', ...state };
  render();
  if (!dlg().open) dlg().showModal();
  pushNoteEntry(); // the phone's Back gesture closes it, like a note
  if (focus) $('#item-body input').focus();
  else $('#item-close').focus({ preventScroll: true });
}

function startEdit() {
  const n = current();
  if (!n?.item) return;
  cur.form = toForm(n.item.type, n);
  cur.start = JSON.stringify(fromForm(cur.form));
  render({ focus: true });
}

export function openItem(id, mode = 'view') {
  show({ id });
  if (mode === 'edit') startEdit();
}

/** New item; `prefill` = { title, body, item } from shared text (which counts as unsaved content). */
export function newItem(type = 'card', prefill = undefined) {
  if (!S.key) return;
  show({ id: doc(notesCol()).id, isNew: true, form: toForm(type, prefill) }, { focus: !prefill });
}

/** Turn the open note into an item: same note (tags, pin, dates), after you check the form. */
export function convertNote() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  if (isEmptyNote(n)) { toast('Write something in the note first.'); return; }
  const convert = parseNote(n);
  show({ id: n.id, isNew: true, convert, form: toForm(convert.suggest, convert[convert.suggest]) });
}

/** Wipe the dialog's DOM and state (decrypted data), without saving. */
export function resetItem() {
  cur = null;
  if (dlg().open) dlg().close();
  $('#item-body').replaceChildren();
}

/** Close; like a note, whatever was typed is saved. */
export function closeItem() {
  if (cur?.convert) toast('Not converted. Your note is unchanged.');
  else if (saveItem()) toast('Saved.', 'ok');
  resetItem();
}

/** Notes changed on another device: refresh or close the open item. */
export function itemsSynced() {
  if (!cur || cur.isNew) return;
  if (!current()?.item) { resetItem(); toast('This item was deleted on another device.'); } else if (!cur.form) renderView();
}

export function wireItems() {
  const d = dlg();
  d.addEventListener('cancel', (e) => { e.preventDefault(); closeItem(); }); // Esc
  d.addEventListener('close', () => { if (cur && !d.open) closeItem(); });
  d.addEventListener('click', (e) => { if (e.target === d) closeItem(); }); // backdrop
  window.addEventListener('popstate', () => { if (d.open && !history.state?.vnNote) closeItem(); });
  $('#item-close').addEventListener('click', closeItem);
  $('#item-save').addEventListener('click', done);
  $('#item-edit').addEventListener('click', startEdit);
  $('#item-used').addEventListener('click', toggleUsed);
  $('#item-pin').addEventListener('click', togglePin);
  $('#item-discard').addEventListener('click', () => {
    if (cur.convert) closeItem();
    else if (cur.isNew) resetItem();
    else { cur.form = null; render(); }
  });
  $('#item-delete').addEventListener('click', () => {
    const n = current();
    resetItem();
    if (n) removeNote(n.id, { message: `${itemLabel(n.item)} deleted.` });
  });
}
