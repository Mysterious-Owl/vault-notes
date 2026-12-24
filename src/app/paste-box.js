// Vault Notes — "Paste to fill in" at the top of a new card, gift card or password. The pasted (or
// shared) text is recognised, then shown in pieces: tap one or more, then tap what they are.
// Its state is form.paste = { text, picture }, in memory only; the text itself is never saved.

import { digits, formatNumber } from '../items.js';
import { asField, hideValues, parseShared, pieces, splitExpiry } from '../parse.js';
import { h, toast } from '../util.js';
import { icon } from '../icons.js';

/** What a piece can be, per type: [field, label]. */
const TARGETS = {
  card: [['number', 'Number'], ['expiry', 'Expires'], ['cvv', 'CVV'], ['name', 'Name'], ['bank', 'Bank'], ['title', 'Card name'], ['pin', 'PIN']],
  gift: [['code', 'Code'], ['pin', 'PIN'], ['amount', 'Balance'], ['title', 'Brand'], ['source', 'Source'], ['giftExpiry', 'Valid until']],
  login: [['username', 'Username'], ['password', 'Password'], ['title', 'Site'], ['url', 'Website']],
};
const MAIN = { card: 'number', gift: 'code', login: 'password' };
const SECRET = new Set(['number', 'cvv', 'pin', 'code', 'password']);

const show = (name, value) => (name === 'number' ? formatNumber(value) : value);

/**
 * Fill the form in from pasted text; true if something was recognised. The text decides the form's
 * type, except a lone number that could be either: then the type you picked stays.
 */
function fill(form, text) {
  const p = parseShared(text);
  const { expiry, cvv, bank } = p.card.item;
  const unsure = p.suggest === 'card' && !(expiry || cvv || bank);
  if (p.suggest !== 'note' && (!unsure || !p[form.type].item[MAIN[form.type]])) form.type = p.suggest;
  return fillFields(form, p);
}

/** After switching type: fill in what the pasted text has for this one, keeping what is there. */
export function fillEmpty(form) {
  if (form.paste?.text) form.paste.found = fillFields(form, parseShared(form.paste.text), true) || form.paste.found;
}

function fillFields(form, p, onlyEmpty = false) {
  const { title, item } = p[form.type];
  const v = form.values;
  let any = false;
  const set = (name, value) => { if (value && !(onlyEmpty && v[name])) { v[name] = show(name, value); any = true; } };
  for (const [name] of TARGETS[form.type]) if (name !== 'title') set(name, name === 'giftExpiry' ? item.expiry : item[name]);
  if (!v.title) set('title', title);
  if (form.type === 'card' && any) {
    if (!onlyEmpty) form.kind = item.kind;
    if (item.networkType) v.networkType = item.networkType;
  }
  return any;
}

/** @param {() => void} redraw  draw the whole form again (its values changed) */
export function pasteBox(form, redraw) {
  const { paste } = form;
  if (!paste?.text) {
    return h('div', { class: 'field if-paste' }, paste?.picture ? picture(paste.picture) : null, input(form, redraw));
  }
  const { raw } = parseShared(paste.text)[form.type];
  const all = pieces(paste.text, form.type, raw);
  const on = new Set(); // tapped, in order
  const use = h('div', { class: 'if-use', role: 'group', 'aria-label': 'What is it?', hidden: true });
  const hint = h('p', { class: 'if-hint', role: 'status' });
  const assign = (name, label) => {
    const text = [...on].map((i) => all[i]).join(' ');
    const value = asField(name, text);
    const both = !value && (name === 'expiry' || name === 'cvv') && splitExpiry(text); // "12/39737" is both
    if (both) {
      Object.assign(form.values, both);
      form.values.body = hideValues(form.values.body, [text]);
      redraw();
      return;
    }
    if (!value) { toast(`That doesn't fit “${label}”.`, 'error'); return; }
    form.values[name] = show(name, value);
    // shared text is also in the notes: take the secret out there
    if (SECRET.has(name)) form.values.body = hideValues(form.values.body, [text, ...[...on].map((i) => all[i])]);
    redraw();
  };
  use.append(...TARGETS[form.type].map(([name, label]) => h('button', { type: 'button', class: 'if-target', dataset: { use: name }, onclick: () => assign(name, label) }, label)));
  const draw = () => {
    use.hidden = !on.size;
    hint.textContent = on.size ? 'What is it?' : paste.found ? 'Filled in below. Wrong or missing? Tap a piece, then what it is.' : 'Tap a piece, then what it is.';
  };
  const list = h('div', { class: 'if-pieces' }, ...all.map((text, i) => {
    const is = usedAs(form, text);
    const btn = h('button', { type: 'button', class: `if-piece${is ? ' used' : ''}`, 'aria-pressed': 'false' }, is ? h('small', null, is) : null, text);
    btn.addEventListener('click', () => {
      if (!on.delete(i)) on.add(i);
      btn.classList.toggle('on', on.has(i));
      btn.setAttribute('aria-pressed', String(on.has(i)));
      draw();
    });
    return btn;
  }));
  draw();
  return h('div', { class: 'field if-paste' },
    paste.picture ? picture(paste.picture) : null,
    list, hint, use,
    h('button', { type: 'button', class: 'link if-again', onclick: () => { form.paste = { picture: paste.picture }; redraw(); } }, 'Paste other text'));
}

/** Which field already holds this piece, if any. */
function usedAs(form, text) {
  const both = form.type === 'card' && splitExpiry(text);
  if (both && both.expiry === form.values.expiry && both.cvv === form.values.cvv) return 'Expires + CVV';
  const hit = TARGETS[form.type].find(([name]) => {
    const now = form.values[name];
    if (!now) return false;
    if (name === 'title') return now.toLowerCase() === text.toLowerCase();
    if (name === 'number') return digits(now) === asField(name, text);
    return now === asField(name, text);
  });
  return hit?.[1];
}

function input(form, redraw) {
  const box = h('textarea', { id: 'item-paste', rows: '2', maxlength: '5000', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', dataset: { f: 'paste' }, placeholder: 'Paste the message or card details here' });
  let length = 0;
  const go = () => {
    const text = box.value.trim();
    if (text.length < 4) return;
    form.paste = { ...form.paste, text, found: fill(form, text) };
    redraw();
  };
  box.addEventListener('input', () => { // several characters at once: pasted (also from the keyboard's own clipboard)
    if (box.value.length - length > 7) go();
    length = box.value.length;
  });
  box.addEventListener('change', go); // typed
  const fromClipboard = async () => {
    let text = '';
    try { text = (await navigator.clipboard.readText()).trim(); } catch {
      toast('No access to the clipboard. Allow it for this site, or long-press the box and paste.', 'error', 6000);
      return;
    }
    if (text.length < 4) { toast('The clipboard has no text to paste.'); return; }
    if (!box.isConnected) return; // closed or locked meanwhile
    box.value = text.slice(0, 5000);
    go();
  };
  return h('div', { class: 'field' },
    h('div', { class: 'if-pastehead' },
      h('label', { for: 'item-paste' }, 'Paste to fill in'),
      navigator.clipboard?.readText ? h('button', { type: 'button', class: 'btn ghost', id: 'item-paste-btn', onclick: fromClipboard }, icon('paste'), 'Paste') : null),
    box);
}

/** A shared picture, to read the details from. Drawn on a canvas; never saved. */
export function picture(blob) {
  const canvas = h('canvas', { class: 'if-picture', role: 'img', 'aria-label': 'The shared picture' });
  createImageBitmap(blob).then((bmp) => {
    const scale = Math.min(1, 1200 / bmp.width);
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
  }).catch(() => { canvas.replaceWith(h('p', { class: 'if-hint' }, 'This picture can\'t be shown.')); });
  return canvas;
}
