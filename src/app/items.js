// Vault Notes — Cards, gift cards and passwords: how they look, and the dialog to view and edit them.
// They are notes with an `item` in the encrypted payload (see ../items.js), so sync, search,
// selection, backup and delete are the same code as for notes.

import { doc } from 'firebase/firestore';
import { digits, cleanItem, expiryState, expiryText, formatNumber, fullUrl, generatePassword, hostOf, itemHasData, itemLabel, luhnOk, maskTail, network, parseNote } from '../items.js';
import { renderMarkdown, safeUrl } from '../markdown.js';
import { $, copySensitive, fmtDate, h, strength, toast } from '../util.js';
import { icon } from '../icons.js';
import { S, search } from './state.js';
import { notesCol } from './auth.js';
import { payloadOf, queueWrite } from './store.js';
import { displayTitle, isEmptyNote, renderList } from './grid.js';
import { closeNote, pushNoteEntry, removeNote } from './editor.js';

// The open dialog: { id, isNew, editing, type, kind, values, start, convert }. `convert` = the parsed
// note that is being turned into a card (only an explicit Save does that). `values` holds the form's
// text by field name (also of the other type, so switching type keeps what was typed).
let cur = null;

const dlg = () => $('#dlg-item');

// ---------- how a card looks (home page and dialog) ----------
/** Same name → same colour. */
function tone(text) {
  let x = 0;
  for (const c of text.toLowerCase()) x = (x * 31 + c.codePointAt(0)) >>> 0;
  return x % 6;
}

export function plastic(n, title = displayTitle(n)) {
  const it = n.item;
  const gift = it.type === 'gift';
  const login = it.type === 'login';
  const state = it.usedAt ? '' : expiryState(it);
  const badge = it.usedAt ? 'Used' : { expired: 'Expired', soon: 'Expires soon' }[state];
  return h('div', { class: `plastic tone-${tone(displayTitle(n))}${login ? ' login' : ''}${it.usedAt ? ' used' : ''}` },
    h('div', { class: 'pl-top' }, h('strong', { class: 'pl-title' }, title), gift || login ? icon(gift ? 'gift' : 'key') : null),
    badge ? h('span', { class: `pl-badge ${state}` }, badge) : null,
    h('div', { class: 'pl-main' }, login ? (it.username || '••••••••') : gift ? (it.amount || (it.code ? maskTail(it.code) : 'Gift card')) : (it.number ? `•••• ${it.number.slice(-4)}` : '••••')),
    h('div', { class: 'pl-foot' },
      h('span', null, login ? hostOf(it.url) : gift ? (it.usedAt ? `Used ${fmtDate(new Date(it.usedAt))}` : expiryText(it) && `Until ${expiryText(it)}`) : it.expiry),
      h('span', null, gift || login ? '' : `${network(it.number)} ${it.kind}`.trim())),
  );
}

// ---------- view ----------
function row(label, value, { shown = value, secret = false, copy = value, state = '', href = null } = {}) {
  if (!value) return null;
  const text = h('span', { class: `if-value${secret ? ' mono' : ''}${state ? ` ${state}` : ''}` }, secret ? shown : href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, value) : value);
  let open = false;
  const eye = secret && h('button', { type: 'button', class: 'icon-btn', title: 'Show', 'aria-label': `Show ${label}` }, icon('eye'));
  if (eye) {
    eye.addEventListener('click', () => {
      open = !open;
      text.textContent = open ? value : shown;
      eye.replaceChildren(icon(open ? 'eyeOff' : 'eye'));
      eye.title = open ? 'Hide' : 'Show';
      eye.setAttribute('aria-label', `${eye.title} ${label}`);
    });
  }
  const copyBtn = h('button', { type: 'button', class: 'icon-btn', title: 'Copy (clipboard clears in 30s)', 'aria-label': `Copy ${label}` }, icon('copy'));
  copyBtn.addEventListener('click', async () => {
    if (!(await copySensitive(copy, `${label} copied`))) return;
    copyBtn.replaceChildren(icon('check')); // the toast can be hidden behind a full-screen dialog
    copyBtn.classList.add('on');
    setTimeout(() => { copyBtn.replaceChildren(icon('copy')); copyBtn.classList.remove('on'); }, 1500);
  });
  return h('div', { class: 'if-row' }, h('div', { class: 'if-text' }, h('span', { class: 'if-label' }, label), text), eye, copyBtn);
}

function renderView() {
  const n = S.notes.get(cur.id);
  if (!n?.item) return;
  const it = n.item;
  const gift = it.type === 'gift';
  const state = it.usedAt ? '' : expiryState(it);
  const rows = it.type === 'login'
    ? [row('Username', it.username), row('Password', it.password, { secret: true, shown: '••••••••••' }), row('Website', it.url, { href: safeUrl(fullUrl(it.url)) })]
    : gift
    ? [row('Code', it.code, { secret: true, shown: maskTail(it.code) }), row('PIN', it.pin, { secret: true, shown: '••••' }), row('Balance', it.amount), row('Valid until', expiryText(it), { state })]
    : [row('Card number', formatNumber(it.number), { secret: true, shown: maskTail(it.number), copy: it.number }), row('Expires', it.expiry, { state }), row('CVV', it.cvv, { secret: true, shown: '•••' }), row('Name on card', it.name), row('PIN', it.pin, { secret: true, shown: '••••' })];
  $('#item-body').replaceChildren(
    plastic(n),
    h('div', { class: 'if-rows' }, ...rows),
    n.body.trim() ? h('div', { class: 'if-notes' }, h('span', { class: 'if-label' }, 'Notes'), h('div', { class: 'md' }, renderMarkdown(n.body, { onCopy: copySensitive }))) : '',
  );
  $('#item-heading').textContent = itemLabel(it);
  const pin = $('#item-pin');
  pin.classList.toggle('on', n.pinned);
  pin.setAttribute('aria-pressed', String(n.pinned));
  pin.title = n.pinned ? 'Unpin' : 'Pin';
  const used = $('#item-used');
  used.hidden = !gift;
  used.lastChild.textContent = it.usedAt ? 'Mark as not used' : 'Mark as used';
  used.classList.toggle('primary', !it.usedAt);
  used.classList.toggle('ghost', !!it.usedAt);
}

// ---------- edit ----------
const TEXT = { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' };
const NUM = { ...TEXT, inputmode: 'numeric' };
const FORM = {
  card: [
    ['title', 'Bank or card name', { ...TEXT, autocapitalize: 'words', maxlength: '200', placeholder: 'e.g. HDFC Regalia' }],
    ['number', 'Card number', { ...NUM, maxlength: '23', placeholder: '0000 0000 0000 0000' }],
    ['expiry', 'Expires', { ...NUM, maxlength: '5', placeholder: 'MM/YY' }, 'half'],
    ['cvv', 'CVV', { ...NUM, maxlength: '4', placeholder: 'Optional' }, 'half'],
    ['name', 'Name on card', { ...TEXT, autocapitalize: 'characters', maxlength: '60', placeholder: 'Optional' }],
    ['pin', 'PIN', { ...NUM, maxlength: '12', placeholder: 'Optional' }],
  ],
  gift: [
    ['title', 'Store or brand', { ...TEXT, autocapitalize: 'words', maxlength: '200', placeholder: 'e.g. Amazon' }],
    ['code', 'Gift card code or number', { ...TEXT, maxlength: '80' }],
    ['pin', 'PIN', { ...TEXT, maxlength: '20', placeholder: 'Optional' }, 'half'],
    ['amount', 'Balance', { ...TEXT, maxlength: '30', placeholder: 'e.g. ₹500' }, 'half'],
    ['giftExpiry', 'Valid until', { type: 'date', autocomplete: 'off' }],
  ],
  login: [
    ['title', 'Site or app', { ...TEXT, autocapitalize: 'words', maxlength: '200', placeholder: 'e.g. GitHub' }],
    ['username', 'Username or email', { ...TEXT, inputmode: 'email', maxlength: '200' }],
    ['password', 'Password', { ...TEXT, class: 'mono', maxlength: '500' }],
    ['url', 'Website', { ...TEXT, inputmode: 'url', maxlength: '500', placeholder: 'Optional, e.g. github.com' }],
  ],
};

function seg(label, options, value, onPick) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': label }, ...options.map(([v, text, ic]) => h('button', {
    type: 'button', class: v === value ? 'on' : null, 'aria-pressed': String(v === value), dataset: { value: v }, onclick: () => onPick(v),
  }, ic ? icon(ic) : null, text)));
}

function renderForm({ focus = false } = {}) {
  const v = cur.values;
  const warn = h('p', { class: 'form-msg if-warn', role: 'status', dataset: { kind: 'error' } });
  const checkNumber = () => {
    const n = digits(v.number || '');
    warn.textContent = cur.type === 'card' && n.length >= 12 && !luhnOk(n) ? 'Check this number: it looks mistyped.' : '';
  };
  const fields = FORM[cur.type].map(([name, label, attrs, size]) => {
    const input = h('input', { ...attrs, dataset: { f: name } });
    input.value = v[name] || '';
    input.addEventListener('input', () => {
      const atEnd = input.selectionStart === input.value.length;
      if (name === 'number' && atEnd) input.value = formatNumber(input.value);
      if (name === 'expiry' && atEnd) input.value = formatExpiry(input.value, v.expiry || '');
      v[name] = input.value;
      if (name === 'number') warn.textContent = '';
    });
    if (name === 'number') input.addEventListener('blur', checkNumber);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
    if (name === 'password') {
      const rate = h('span', { class: 'if-rate', role: 'status' });
      const update = () => { const s = strength(input.value); rate.textContent = s.label; rate.dataset.score = String(s.score); };
      input.addEventListener('input', update);
      update();
      const make = h('button', { type: 'button', class: 'link if-generate', onclick: () => { input.value = generatePassword(); v.password = input.value; update(); } }, 'Generate a strong one');
      return h('div', { class: 'field' }, h('label', { class: 'field' }, label, input), h('div', { class: 'if-pwline' }, rate, make));
    }
    return h('label', { class: `field${size ? ` ${size}` : ''}` }, label, input, name === 'number' ? warn : null);
  });
  const notes = h('textarea', { rows: '3', maxlength: '20000', spellcheck: 'false', autocomplete: 'off', placeholder: 'Optional', dataset: { f: 'body' } });
  notes.value = v.body || '';
  notes.addEventListener('input', () => { v.body = notes.value; });

  $('#item-body').replaceChildren(h('div', { class: 'if-form' },
    cur.isNew ? seg('Type', [['card', 'Card', 'card'], ['gift', 'Gift card', 'gift'], ['login', 'Password', 'key']], cur.type, pickType) : '',
    cur.type === 'card' ? seg('Kind of card', [['credit', 'Credit'], ['debit', 'Debit']], cur.kind, (k) => { cur.kind = k; renderForm(); }) : '',
    ...fields,
    h('label', { class: 'field' }, 'Notes', notes)));
  checkNumber();
  $('#item-heading').textContent = `${cur.convert ? 'Convert to' : cur.isNew ? 'New' : 'Edit'} ${{ gift: 'gift card', login: 'password' }[cur.type] || 'card'}`;
  if (focus) $('#item-body input').focus();
}

function pickType(type) {
  cur.type = type;
  if (cur.convert) Object.assign(cur, prefillValues(type, cur.convert[type])); // what was found for this type
  renderForm({ focus: !cur.convert });
}

/** "1227" → "12/27"; deleting back over the slash works too. */
function formatExpiry(value, before) {
  const d = digits(value).slice(0, 4);
  if (value.length < before.length && d.length <= 2) return d;
  if (d.length === 1 && +d > 1) return `0${d}/`;
  return d.length >= 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}

function render(opts) {
  $('#item-view-actions').hidden = cur.editing;
  $('#item-edit-actions').hidden = !cur.editing;
  $('#item-discard').lastChild.textContent = cur.isNew && !cur.convert ? 'Discard' : 'Cancel';
  if (cur.editing) renderForm(opts); else renderView();
  $('#item-scroll').scrollTop = 0;
}

// ---------- saving ----------
/** The form's content as note fields. */
function readForm() {
  const v = cur.values;
  const item = cleanItem({ ...v, type: cur.type, kind: cur.kind, expiry: (cur.type === 'gift' ? v.giftExpiry : v.expiry) || '', usedAt: v.usedAt });
  return { title: (v.title || '').trim().slice(0, 200), body: v.body || '', item };
}
const filled = (f) => !!(f.title || f.body.trim() || itemHasData(f.item));

export function itemDirty() {
  if (!cur?.editing || cur.convert) return false; // leaving a conversion keeps the note
  const f = readForm();
  return filled(f) && JSON.stringify(f) !== cur.start;
}

function write(n, create) {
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
  const f = readForm();
  let n = S.notes.get(cur.id);
  const create = !n;
  if (create) {
    n = { id: cur.id, pinned: false, tags: [], createdAt: new Date() };
    S.notes.set(n.id, n);
  }
  Object.assign(n, f);
  cur.isNew = false;
  cur.start = JSON.stringify(f);
  write(n, create);
  return true;
}

/** Save button / Enter. */
function done() {
  if (!cur) return;
  if (!filled(readForm())) { toast('Nothing to save yet.'); closeItem(); return; }
  const wasNew = cur.isNew;
  const label = itemLabel(readForm().item);
  const n = S.notes.get(cur.id);
  const before = cur.convert && n && { title: n.title, body: n.body, item: null, updatedAt: n.updatedAt };
  cur.convert = null;
  if (saveItem()) {
    if (before) toast(`Converted to a ${label.toLowerCase()}.`, 'ok', 8000, { label: 'Undo', fn: () => undoConvert(n, before) });
    else toast(`${label} saved.`, 'ok');
  }
  if (wasNew) closeItem();
  else { cur.editing = false; render(); }
}

function undoConvert(n, before) {
  if (!S.key || S.notes.get(n.id) !== n) return; // locked or deleted meanwhile
  if (cur?.id === n.id) resetItem();
  Object.assign(n, before);
  write(n, false);
}

function toggleUsed() {
  const n = S.notes.get(cur?.id);
  if (n?.item?.type !== 'gift') return;
  n.item = { ...n.item, usedAt: n.item.usedAt ? 0 : Date.now() };
  if (n.item.usedAt) n.pinned = false; // used cards move to the end of the list
  write(n, false);
  renderView();
}

// ---------- open / close ----------
function show(state, opts) {
  if (S.currentId) closeNote();
  cur = state;
  render(opts);
  if (!dlg().open) dlg().showModal();
  pushNoteEntry(); // the phone's Back gesture closes it, like a note
  if (opts?.focus) $('#item-body input').focus();
  else $('#item-close').focus({ preventScroll: true });
}

function startEdit(focus = true) {
  const n = S.notes.get(cur.id);
  const it = n.item;
  const values = { ...it, title: n.title, body: n.body };
  if (it.type === 'gift') { values.giftExpiry = it.expiry; values.expiry = ''; } else values.number = formatNumber(it.number);
  Object.assign(cur, { editing: true, type: it.type, kind: it.kind || 'credit', values });
  cur.start = JSON.stringify(readForm());
  render({ focus });
}

export function openItem(id, mode = 'view') {
  show({ id, isNew: false, editing: false });
  if (mode === 'edit') startEdit();
}

/** { title, body, item } → the form's values and kind. */
function prefillValues(type, prefill) {
  const it = prefill?.item || {};
  const values = { ...it, title: prefill?.title || '', body: prefill?.body || '' };
  if (type === 'gift') { values.giftExpiry = it.expiry || ''; values.expiry = ''; } else values.number = formatNumber(it.number || '');
  return { values, kind: it.kind || 'credit' };
}

/** New card / gift card; `prefill` = { title, body, item } from shared text. */
export function newItem(type = 'card', prefill = null) {
  if (!S.key) return;
  // start '' : anything filled in (even untouched shared text) counts as unsaved
  show({ id: doc(notesCol()).id, isNew: true, editing: true, type, ...prefillValues(type, prefill), start: '' }, { focus: !prefill });
}

/** Turn the open note into a card / gift card: same note (tags, pin, dates), after you check the form. */
export function convertNote() {
  const n = S.notes.get(S.currentId);
  if (!n) return;
  if (isEmptyNote(n)) { toast('Write something in the note first.'); return; }
  const parsed = parseNote(n);
  show({ id: n.id, isNew: true, editing: true, type: parsed.suggest, ...prefillValues(parsed.suggest, parsed[parsed.suggest]), start: '', convert: parsed });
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
  if (!S.notes.get(cur.id)?.item) { resetItem(); toast('This item was deleted on another device.'); } else if (!cur.editing) renderView();
}

export function wireItems() {
  const d = dlg();
  d.addEventListener('cancel', (e) => { e.preventDefault(); closeItem(); }); // Esc
  d.addEventListener('close', () => { if (cur && !d.open) closeItem(); });
  d.addEventListener('click', (e) => { if (e.target === d) closeItem(); }); // backdrop
  window.addEventListener('popstate', () => { if (d.open && !history.state?.vnNote) closeItem(); });
  $('#item-close').addEventListener('click', closeItem);
  $('#item-save').addEventListener('click', done);
  $('#item-edit').addEventListener('click', () => startEdit());
  $('#item-used').addEventListener('click', toggleUsed);
  $('#item-discard').addEventListener('click', () => {
    if (cur.convert) closeItem();
    else if (cur.isNew) resetItem();
    else { cur.editing = false; render(); }
  });
  $('#item-pin').addEventListener('click', () => {
    const n = S.notes.get(cur?.id);
    if (!n) return;
    n.pinned = !n.pinned;
    write(n, false);
    renderView();
  });
  $('#item-delete').addEventListener('click', () => {
    const n = S.notes.get(cur?.id);
    resetItem();
    if (n) removeNote(n.id, { message: `${itemLabel(n.item)} deleted.` });
  });
}
