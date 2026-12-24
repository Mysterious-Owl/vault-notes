// Vault Notes — The form for cards, gift cards and passwords. It works on a plain `form` object
// { type, kind, values, paste }: `values` holds each field's text by name, also of the other types, so
// switching type keeps what was typed. `paste` is the text it was filled in from (see paste-box.js).

import { BANK_NAMES, NETWORKS, SOURCE_NAMES, cardName, cardNetwork, cleanItem, digits, formatNumber, generatePassword, itemHasData, luhnOk, network, networkTypes, wrongType } from '../items.js';
import { h, strength } from '../util.js';
import { icon } from '../icons.js';
import { pasteBox } from './paste-box.js';
import { S } from './state.js';

const TEXT = { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' };
const WORDS = { ...TEXT, autocapitalize: 'words', maxlength: '200' };
const NUM = { ...TEXT, inputmode: 'numeric' };

const DAYS = ['', ...Array.from({ length: 31 }, (_, i) => String(i + 1))].map((d) => [d, d || '–']);

/**
 * Per type: [field name, label, input attributes, 'half' = half width].
 * `options` in the attributes makes it a dropdown, `suggest` offers values while typing, `search` = a
 * function giving values to pick from by typing any part of them.
 */
const FIELDS = {
  card: [ // same order as the opened card
    ['title', 'Card name', { ...WORDS, placeholder: 'e.g. Regalia' }],
    ['bank', 'Bank', { ...WORDS, maxlength: '60', placeholder: 'e.g. HDFC Bank', suggest: BANK_NAMES }, 'half'],
    ['kind', 'Type', {}, 'half'], // the Credit / Debit switch
    ['network', 'Network', { options: [['', 'Auto'], ...NETWORKS.map((x) => [x, x])] }, 'half'],
    ['networkType', 'Network type', { options: [] }, 'half'],
    ['number', 'Card number', { ...NUM, maxlength: '23', placeholder: '0000 0000 0000 0000' }],
    ['expiry', 'Expires', { ...NUM, maxlength: '5', placeholder: 'MM/YY' }, 'half'],
    ['cvv', 'CVV', { ...NUM, maxlength: '4', placeholder: 'Optional' }, 'half'],
    ['name', 'Name on card', { ...TEXT, autocapitalize: 'characters', maxlength: '60', placeholder: 'Optional' }],
    ['billDay', 'Bill date', { options: DAYS }, 'half'],
    ['dueDay', 'Due date', { options: DAYS }, 'half'],
    ['pin', 'PIN', { ...NUM, maxlength: '12', placeholder: 'Optional' }],
  ],
  gift: [
    ['title', 'Store or brand', { ...WORDS, placeholder: 'e.g. Amazon' }],
    ['code', 'Gift card code or number', { ...TEXT, maxlength: '80' }],
    ['pin', 'PIN', { ...TEXT, maxlength: '20', placeholder: 'Optional' }],
    ['amount', 'Balance', { ...TEXT, maxlength: '30', placeholder: 'e.g. ₹500' }, 'half'],
    ['giftExpiry', 'Valid until', { type: 'date', autocomplete: 'off' }, 'half'],
    ['source', 'Source', { ...WORDS, maxlength: '60', placeholder: 'e.g. CRED', suggest: SOURCE_NAMES }, 'half'],
    ['cost', 'Cost price', { ...TEXT, maxlength: '30', placeholder: 'e.g. ₹450' }, 'half'],
    ['paidBy', 'Paid by', { ...WORDS, maxlength: '80', placeholder: 'Type to search your cards', search: savedCards }],
  ],
  login: [
    ['title', 'Site or app', { ...WORDS, placeholder: 'e.g. GitHub' }],
    ['username', 'Username or email', { ...TEXT, inputmode: 'email', maxlength: '200' }],
    ['password', 'Password', { ...TEXT, class: 'mono', maxlength: '500' }],
    ['url', 'Website', { ...TEXT, inputmode: 'url', maxlength: '500', placeholder: 'Optional, e.g. github.com' }],
  ],
};
/** Your bank cards by name, for "Paid by". */
function savedCards() {
  return [...S.notes.values()].filter((n) => !n.broken && n.item?.type === 'card').map(cardName).sort((a, b) => a.localeCompare(b));
}

const TYPES = [['card', 'Card', 'card'], ['gift', 'Gift card', 'gift'], ['login', 'Password', 'key']];
const KINDS = [['credit', 'Credit'], ['debit', 'Debit']];
const CREDIT_ONLY = new Set(['billDay', 'dueDay']); // debit cards have no bill

/** { title, body, item } → form state. A card's expiry (MM/YY) and a gift card's (a date) are separate fields. */
export function toForm(type, { title = '', body = '', item = null } = {}) {
  const { expiry = '', number = '', kind = 'credit', ...rest } = item || {};
  return {
    type,
    kind,
    values: { ...rest, title, body, number: formatNumber(number), expiry: type === 'gift' ? '' : expiry, giftExpiry: type === 'gift' ? expiry : '' },
  };
}

/** Form state → { title, body, item }. */
export function fromForm({ type, kind, values: v }) {
  const item = cleanItem({ ...v, type, kind, expiry: type === 'gift' ? v.giftExpiry : v.expiry });
  return { title: v.title.trim().slice(0, 200), body: v.body, item };
}

export const isFilled = ({ title, body, item }) => !!(title || body.trim() || itemHasData(item));

/**
 * Build the form's elements; typing updates `form.values`.
 * @param {{typeSwitch: boolean, onType: (type)=>void, onKind: (kind)=>void, onSubmit: ()=>void, onPaste: ()=>void}} opts
 */
export function buildForm(form, { typeSwitch, onType, onKind, onSubmit, onPaste }) {
  const fields = FIELDS[form.type].filter(([name]) => form.kind === 'credit' || !CREDIT_ONLY.has(name));
  return h('div', { class: 'if-form' },
    typeSwitch ? segmented('Save as', TYPES, form.type, onType) : null,
    typeSwitch ? pasteBox(form, onPaste) : null,
    ...fields.map((f) => (f[0] === 'kind'
      ? h('div', { class: 'field half' }, 'Type', segmented('Type', KINDS, form.kind, onKind))
      : field(form.values, f, onSubmit))),
    h('label', { class: 'field' }, 'Notes', notesBox(form.values)));
}

function segmented(label, options, value, onPick) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': label }, ...options.map(([v, text, ic]) => h('button', {
    type: 'button', class: v === value ? 'on' : null, 'aria-pressed': String(v === value), dataset: { value: v }, onclick: () => onPick(v),
  }, ic ? icon(ic) : null, text)));
}

function notesBox(values) {
  const box = h('textarea', { rows: '3', maxlength: '20000', spellcheck: 'false', autocomplete: 'off', placeholder: 'Optional', dataset: { f: 'body' } });
  box.value = values.body;
  box.addEventListener('input', () => { values.body = box.value; });
  return box;
}

const FORMATTERS = { number: formatNumber, expiry: formatExpiry };

function field(values, [name, label, { options, suggest, search, ...attrs }, size], onSubmit) {
  if (options) return h('label', { class: `field${size ? ` ${size}` : ''}` }, label, dropdown(values, name, options));
  const list = suggest ? `if-list-${name}` : null;
  const input = h('input', { ...attrs, list, dataset: { f: name } });
  input.value = values[name] || '';
  input.addEventListener('input', () => {
    // format while typing at the end; leave the text alone when correcting in the middle
    if (FORMATTERS[name] && input.selectionStart === input.value.length) input.value = FORMATTERS[name](input.value, values[name] || '');
    values[name] = input.value;
    if (name === 'number') networkChanged(input.closest('.if-form'), values);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmit(); } });
  if (name === 'password') return withGenerator(values, label, input);
  if (search) return withSearch(values, name, label, input, search());
  return h('label', { class: `field${size ? ` ${size}` : ''}` }, label, input,
    name === 'number' ? typoWarning(input) : null,
    list ? h('datalist', { id: list }, ...suggest.map((x) => h('option', { value: x }))) : null);
}

/** A text field with a list below it: the choices that contain every typed word. Other text is fine too. */
function withSearch(values, name, label, input, choices) {
  const list = h('div', { class: 'if-choices', role: 'group', 'aria-label': `${label}: suggestions`, hidden: true });
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = choices.filter((c) => c !== input.value && words.every((w) => c.toLowerCase().includes(w))).slice(0, 6);
    list.replaceChildren(...hits.map((c) => h('button', {
      type: 'button', onclick: () => { input.value = values[name] = c; list.hidden = true; },
    }, c)));
    list.hidden = !hits.length;
  };
  input.addEventListener('input', draw);
  input.addEventListener('focus', draw);
  list.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the focus, so the list stays for the click
  const box = h('div', { class: 'field' }, h('label', { class: 'field' }, label, input), list);
  box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) list.hidden = true; });
  return box;
}

function dropdown(values, name, options) {
  const now = values[name] || '';
  if (name === 'networkType') options = typeOptions(values);
  const all = options.some(([v]) => v === now) ? options : [...options, [now, now]]; // picked in a newer version
  const select = h('select', { autocomplete: 'off', dataset: { f: name } }, ...all.map(([v, text]) => h('option', { value: v }, text)));
  select.value = now;
  if (name === 'network') select.options[0].textContent = autoText(values.number);
  select.addEventListener('change', () => {
    values[name] = select.value;
    if (name === 'network') networkChanged(select.closest('.if-form'), values);
  });
  return select;
}

/** The network dropdown's first choice says what the number gives: "Auto (Visa)". */
const autoText = (number) => { const x = network(number || ''); return x ? `Auto (${x})` : 'Auto'; };
const typeOptions = (values) => [['', '–'], ...networkTypes(cardNetwork({ network: '', number: '', ...values })).map((x) => [x, x])];

/** The number or the network changed: update "Auto (…)" and the network types to choose from. */
function networkChanged(form, values) {
  form.querySelector('[data-f=network]').options[0].textContent = autoText(values.number);
  if (wrongType(cardNetwork(values), values.networkType)) values.networkType = '';
  form.querySelector('[data-f=networkType]').replaceWith(dropdown(values, 'networkType'));
}

/** Points out a mistyped card number (its check digit doesn't match) after leaving the field. */
function typoWarning(input) {
  const warn = h('p', { class: 'form-msg if-warn', role: 'status', dataset: { kind: 'error' } });
  const check = () => {
    warn.textContent = digits(input.value).length >= 12 && !luhnOk(input.value) ? 'Check this number: it looks mistyped.' : '';
  };
  input.addEventListener('blur', check);
  input.addEventListener('input', () => { warn.textContent = ''; });
  check();
  return warn;
}

function withGenerator(values, label, input) {
  const rate = h('span', { class: 'if-rate', role: 'status' });
  const update = () => { const s = strength(input.value); rate.textContent = s.label; rate.dataset.score = String(s.score); };
  input.addEventListener('input', update);
  update();
  const generate = () => { input.value = values.password = generatePassword(); update(); };
  return h('div', { class: 'field' },
    h('label', { class: 'field' }, label, input),
    h('div', { class: 'if-pwline' }, rate, h('button', { type: 'button', class: 'link if-generate', onclick: generate }, 'Generate a strong one')));
}

/** "1227" → "12/27"; deleting back over the slash works too. */
function formatExpiry(value, before) {
  const d = digits(value).slice(0, 4);
  if (value.length < before.length && d.length <= 2) return d;
  if (d.length === 1 && +d > 1) return `0${d}/`;
  return d.length >= 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}
