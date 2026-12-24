// Vault Notes — How cards, gift cards and passwords look: the coloured card (home page and dialog)
// and the rows of details in the dialog.

import { cardNetwork, expiryState, expiryText, formatNumber, fullUrl, hostOf, itemLabel, maskNumber, maskTail, ordinal, usageLog, usedWhere } from '../items.js';
import { renderMarkdown, safeUrl } from '../markdown.js';
import { copySensitive, h } from '../util.js';
import { fmtDate, fmtFull } from '../dates.js';
import { icon } from '../icons.js';
import { displayTitle } from './grid.js';

/** What each type shows on its card, and its detail rows as [label, value, options of row()]; two of them in an array share a line. */
const VIEWS = {
  card: {
    main: (it) => (it.number ? `•••• ${it.number.slice(-4)}` : '••••'),
    foot: (it) => [it.expiry, `${cardNetwork(it)} ${it.kind}`.trim()],
    rows: (it, state) => [
      [['Bank', it.bank, { copy: null }], ['Type', it.kind === 'debit' ? 'Debit' : 'Credit', { copy: null }]],
      [['Network', cardNetwork(it), { copy: null }], ['Network type', it.networkType, { copy: null }]],
      ['Card number', formatNumber(it.number), { shown: maskTail(it.number), copy: it.number }],
      [['Expires', it.expiry, { state }], ['CVV', it.cvv, { shown: '•••' }]],
      ['Name on card', it.name],
      [['Bill date', ordinal(it.billDay), { copy: null }], ['Due date', ordinal(it.dueDay), { copy: null }]],
      ['PIN', it.pin, { shown: '••••' }],
    ],
  },
  gift: {
    icon: 'gift',
    main: (it) => it.amount || (it.code ? maskTail(it.code) : itemLabel(it)),
    foot: (it) => [it.usedAt ? `Used ${fmtDate(new Date(it.usedAt))}` : it.expiry && `Until ${expiryText(it)}`, usedWhere(it)],
    rows: (it, state) => [
      ['Code', it.code, { shown: maskTail(it.code) }],
      ['PIN', it.pin, { shown: '••••' }],
      [['Balance', it.amount, { copy: null }], ['Valid until', expiryText(it), { state, copy: null }]],
      [['Source', it.source, { copy: null }], ['Cost price', it.cost, { copy: null }]],
      ['Paid by', it.paidBy, { copy: null }],
    ],
  },
  login: {
    icon: 'key',
    main: (it) => it.username || '••••••••',
    foot: (it) => [hostOf(it.url)],
    rows: (it) => [
      ['Username', it.username],
      ['Password', it.password, { shown: '••••••••••' }],
      ['Website', it.url, { href: safeUrl(fullUrl(it.url)) }],
    ],
  },
};

const stateOf = (it) => (it.usedAt ? 'used' : expiryState(it));
const BADGES = { used: 'Used', expired: 'Expired', soon: 'Expires soon' };

/** Same name → same colour. */
function tone(text) {
  let x = 0;
  for (const c of text.toLowerCase()) x = (x * 31 + c.codePointAt(0)) >>> 0;
  return x % 6;
}

const plasticClass = (n) => `plastic is-${n.item.type} tone-${tone(displayTitle(n))}${n.item.usedAt ? ' used' : ''}`;

/** The bank above the card's name, unless the name already says it. */
const bankLine = ({ item: { bank }, title }) => (bank && title.trim() && !title.toLowerCase().includes(bank.toLowerCase())
  ? h('span', { class: 'pl-bank' }, bank) : null);

/**
 * A bank card laid out like the real one. Number and CVV are masked until the button (or the card)
 * is tapped; then everything needed to pay is in one place.
 */
function cardViewer(n) {
  const it = n.item;
  const state = stateOf(it);
  const number = h('div', { class: 'pl-main' });
  const cvv = h('strong');
  const btn = h('button', { type: 'button', class: 'btn ghost cv-toggle' });
  const part = (label, value, cls = null) => h('span', { class: cls }, h('small', null, label), value);
  const card = h('div', { class: `${plasticClass(n)} cv` },
    bankLine(n),
    h('div', { class: 'pl-top' }, h('strong', { class: 'pl-title' }, displayTitle(n)), h('span', { class: 'cv-kind' }, it.kind)),
    state ? h('span', { class: `pl-badge ${state}` }, BADGES[state]) : null,
    h('span', { class: 'cv-chip', 'aria-hidden': 'true' }),
    number,
    h('div', { class: 'cv-foot' },
      it.name ? part('Name', h('strong', null, it.name), 'cv-name') : null,
      it.expiry ? part('Expires', h('strong', null, it.expiry)) : null,
      it.cvv ? part('CVV', cvv) : null,
      h('span', { class: 'cv-network' }, cardNetwork(it), it.networkType ? h('small', null, it.networkType) : null)));
  let open = false;
  const draw = () => {
    number.textContent = (open ? formatNumber : maskNumber)(it.number) || '•••• •••• •••• ••••';
    cvv.textContent = open ? it.cvv : '•••';
    btn.replaceChildren(icon(open ? 'eyeOff' : 'eye'), open ? 'Hide card details' : 'Show card details');
  };
  const toggle = () => { open = !open; draw(); };
  draw();
  if (!it.number && !it.cvv) return [card];
  btn.addEventListener('click', toggle);
  card.addEventListener('click', () => { if (!String(getSelection())) toggle(); }); // not when selecting text
  return [card, btn];
}

/** The coloured card. `title` can be highlighted nodes (search results). */
export function plastic(n, title = displayTitle(n)) {
  const it = n.item;
  const view = VIEWS[it.type];
  const state = stateOf(it);
  return h('div', { class: plasticClass(n) },
    bankLine(n),
    h('div', { class: 'pl-top' }, h('strong', { class: 'pl-title' }, title), view.icon ? icon(view.icon) : null),
    state ? h('span', { class: `pl-badge ${state}` }, BADGES[state]) : null,
    h('div', { class: 'pl-main' }, view.main(it)),
    h('div', { class: 'pl-foot' }, ...view.foot(it).map((x) => h('span', null, x || ''))),
  );
}

/**
 * A gift card's history: added, used (and where), marked as not used.
 * @param {{where: ?string, onAsk: (text)=>void, onWhere: (text)=>void, onWhereDone: ()=>void}} ask
 *   `where` = the answer being typed to "where did you use it?", null when it isn't being asked
 */
function historyList(n, { where, onAsk, onWhere, onWhereDone }) {
  const it = n.item;
  const line = (what, at, ...rest) => h('li', null, h('span', { class: 'if-event' }, what, ...rest), h('time', { datetime: new Date(at).toISOString() }, fmtFull(new Date(at))));
  const entries = usageLog(it).map((e) => {
    if (e.type === 'unused') return line('Marked as not used', e.at);
    const what = e.where ? `Used · ${e.where}` : 'Used';
    if (e.at !== it.usedAt || where !== null) return line(what, e.at);
    return line(what, e.at, h('button', { type: 'button', class: 'link', id: 'item-where-edit', onclick: () => onAsk(e.where || '') }, e.where ? 'Change' : 'Add where'));
  });
  let ask = null;
  if (where !== null) {
    const input = h('input', { type: 'text', id: 'item-where', maxlength: '120', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', placeholder: 'Optional, e.g. Swiggy order' });
    input.value = where;
    input.addEventListener('input', () => onWhere(input.value));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onWhereDone(); } });
    ask = h('div', { class: 'if-ask' }, h('label', { class: 'field' }, 'Where did you use it?', input), h('button', { type: 'button', class: 'btn ghost', id: 'item-where-save', onclick: onWhereDone }, 'Done'));
  }
  return [ask, h('div', { class: 'if-notes' }, h('span', { class: 'if-label' }, 'History'),
    h('ul', { class: 'if-history' }, line('Added', n.createdAt), ...entries))];
}

/** The dialog's content for a saved item; `ask` = see historyList(). */
export function itemDetails(n, ask) {
  const state = stateOf(n.item);
  const [question, history] = n.item.type === 'gift' ? historyList(n, ask) : ['', ''];
  return [
    ...(n.item.type === 'card' ? cardViewer(n) : [plastic(n)]),
    question || '',
    h('div', { class: 'if-rows' }, ...VIEWS[n.item.type].rows(n.item, state).map((r) => (Array.isArray(r[0]) ? pair(r) : row(...r)))),
    n.body.trim() ? h('div', { class: 'if-notes' }, h('span', { class: 'if-label' }, 'Notes'), h('div', { class: 'md' }, renderMarkdown(n.body, { onCopy: copySensitive }))) : '',
    history,
  ];
}

/** Two details side by side; one alone gets the whole line. */
function pair(rows) {
  const filled = rows.map((r) => row(...r)).filter(Boolean);
  return filled.length ? h('div', { class: 'if-pair' }, ...filled) : null;
}

/**
 * One detail with a copy button. `shown` = the masked form: the value is secret and gets an eye button.
 * `copy` = what to copy, if not the value (null: no copy button); `href` = make it a link; `state` = colour of an expiry date.
 */
function row(label, value, { shown = null, copy = value, href = null, state = '' } = {}) {
  if (!value) return null;
  const secret = shown !== null;
  const content = href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, value) : value;
  const text = h('span', { class: ['if-value', secret && 'mono', state].filter(Boolean).join(' ') }, secret ? shown : content);
  return h('div', { class: 'if-row' },
    h('div', { class: 'if-text' }, h('span', { class: 'if-label' }, label), text),
    secret ? eyeButton(label, (open) => { text.textContent = open ? value : shown; }) : null,
    copy === null ? null : copyButton(label, copy));
}

function eyeButton(label, onToggle) {
  let open = false;
  const btn = h('button', { type: 'button', class: 'icon-btn' });
  const draw = () => {
    btn.replaceChildren(icon(open ? 'eyeOff' : 'eye'));
    btn.title = open ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', `${btn.title} ${label}`);
  };
  btn.addEventListener('click', () => { open = !open; draw(); onToggle(open); });
  draw();
  return btn;
}

function copyButton(label, value) {
  const btn = h('button', { type: 'button', class: 'icon-btn', title: 'Copy (clipboard clears in 30s)', 'aria-label': `Copy ${label}` }, icon('copy'));
  const draw = (done) => { btn.replaceChildren(icon(done ? 'check' : 'copy')); btn.classList.toggle('on', done); };
  btn.addEventListener('click', async () => {
    if (!(await copySensitive(value, `${label} copied`))) return;
    draw(true);
    setTimeout(draw, 1500, false);
  });
  return btn;
}
