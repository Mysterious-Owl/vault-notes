// Vault Notes — Home page: note cards in a masonry grid (cached cards, cached heights).

import { renderMarkdown } from '../markdown.js';
import { $, $$, h } from '../util.js';
import { fmtDate, fmtFull } from '../dates.js';
import { icon } from '../icons.js';
import { S, prefs, savePrefs, search } from './state.js';
import { syncSelection } from './select.js';
import { plastic } from './item-view.js';
import { expiryState, itemLabel } from '../items.js';

// ---------- home grid ----------
export const CARD_MIN = 240;  // px — minimum card column width
export const CARD_GAP = 16;
export const cardCache = new Map(); // id -> {el, seen}  (decrypted DOM; wiped on lock)

const isUsed = (n) => !!n.item?.usedAt; // used gift cards go last

/** Notes shown on the home page (drafts that were never saved are excluded). */
export function sortedNotes() {
  return [...S.notes.values()]
    .filter((n) => !n.unsaved)
    .sort((a, b) => (b.pinned - a.pinned) || (isUsed(a) - isUsed(b)) || (b.updatedAt - a.updatedAt));
}

export const displayTitle = (n) => n.title.trim() || (n.item && (n.item.bank || itemLabel(n.item))) || n.body.trim().split('\n')[0].replace(/^#+\s*/, '').replace(/\|\|[^|\n]+?\|\|/g, '••••').slice(0, 80) || 'Untitled';
export const isEmptyNote = (n) => !n.title.trim() && !n.body.trim() && !n.item;

export function scheduleList() {
  cancelAnimationFrame(S.listRaf);
  clearTimeout(S.listTimer);
  // While a note is open the grid is behind the dialog: refresh it lazily.
  if ($('#dlg-note').open) S.listTimer = setTimeout(renderList, 400);
  else S.listRaf = requestAnimationFrame(renderList);
}

export function buildCard(n, filtering) {
  const card = h('article', {
    class: `card-note${n.broken ? ' broken' : ''}`,
    tabindex: '0',
    role: 'button',
    'aria-label': `Note: ${n.broken ? 'cannot decrypt' : displayTitle(n)}. Enter to view, Shift+Enter to edit.`,
    dataset: { id: n.id },
  });
  if (n.broken) {
    card.append(h('h3', { class: 'cn-title' }, '⚠ Cannot decrypt'), h('p', { class: 'cn-snippet muted' }, 'Encrypted with a different key or corrupted.'));
    return card;
  }
  if (n.pinned) card.append(h('span', { class: 'cn-pin', title: 'Pinned' }, icon('pin')));
  card.append(h('span', { class: 'cn-check', title: 'Select', 'aria-hidden': 'true' }, icon('check')));
  if (n.item) {
    card.classList.add('item');
    card.append(plastic(n, filtering ? search.titleNodes(n, displayTitle(n)) : displayTitle(n)));
  } else if (n.title.trim()) card.append(h('h3', { class: 'cn-title' }, filtering ? search.titleNodes(n, n.title) : n.title));
  const snip = filtering ? search.snippetNodes(n) : null;
  if (snip) card.append(h('p', { class: 'cn-snippet' }, snip));
  else if (n.item) { /* the card itself says enough */ } else if (n.body.trim()) card.append(h('div', { class: 'cn-body md' }, renderMarkdown(n.body.slice(0, 3000))));
  else if (!n.title.trim()) card.append(h('p', { class: 'cn-snippet muted' }, 'Empty note'));
  if (n.tags?.length) {
    const hits = filtering ? search.tagHits(n) : null;
    card.append(h('ul', { class: 'cn-tags', 'aria-label': 'Tags' }, ...n.tags.map((t, i) => h('li', { class: hits?.has(i) ? 'hit' : null }, t))));
  }
  card.append(h('div', { class: 'cn-foot' }, h('time', { datetime: n.updatedAt.toISOString(), title: fmtFull(n.updatedAt) }, fmtDate(n.updatedAt))));
  return card;
}

export function cardFor(n, filtering) {
  if (filtering) return buildCard(n, true);
  // Everything the card shows. For cards that includes texts that change with time.
  const now = n.item ? `${expiryState(n.item)}|${n.item.usedAt ? fmtDate(new Date(n.item.usedAt)) : ''}` : '';
  const seen = [!!n.broken, !!n.pinned, +n.updatedAt, n.title, n.body, (n.tags || []).join('\u0001'), n.item, now];
  const hit = cardCache.get(n.id);
  if (hit && seen.every((v, i) => v === hit.seen[i])) {
    // refresh the relative time only
    const t = hit.el.querySelector('.cn-foot time');
    const when = fmtDate(n.updatedAt);
    if (t && t.textContent !== when) t.textContent = when;
    return hit.el;
  }
  const el = buildCard(n, false);
  cardCache.set(n.id, { el, seen });
  return el;
}

export function columnCount(container) {
  if (prefs.layout === 'list') return 1;
  const w = container.clientWidth || $('#home').clientWidth;
  // Phones get narrower cards so "grid" means 2 columns there (otherwise grid == list).
  const narrow = window.innerWidth <= 720;
  const min = narrow ? 140 : CARD_MIN;
  const gap = narrow ? 10 : CARD_GAP;
  return Math.max(1, Math.floor((w + gap) / (min + gap)));
}

// card element -> { w, h }: a card's measured height at a given column width. Cards are
// rebuilt when their content changes, so a cached height is valid until the width changes.
const cardHeights = new WeakMap();

/** Make `parent` hold exactly `els`, in order, touching only the ones that are out of place. */
function setChildren(parent, els) {
  const keep = new Set(els);
  let at = parent.firstChild;
  const dropStale = () => { while (at && !keep.has(at)) { const next = at.nextSibling; at.remove(); at = next; } };
  for (const el of els) {
    dropStale();
    if (at === el) at = at.nextSibling;
    else parent.insertBefore(el, at);
  }
  while (at) { const next = at.nextSibling; at.remove(); at = next; }
}

/**
 * Masonry: place each card in the currently shortest column (keeps row-ish reading order).
 * New cards (or all, when the column width changed) are measured together, in one layout pass;
 * then only cards that change place are moved. Re-rendering an unchanged grid does nothing.
 */
export function layoutGrid(container, cards) {
  const cols = columnCount(container);
  if (container.children.length !== cols) {
    container.dataset.cols = String(cols);
    container.replaceChildren(...Array.from({ length: cols }, () => h('div', { class: 'mcol' })));
  }
  const colEls = [...container.children];
  const width = colEls[0].clientWidth;
  const gap = window.innerWidth <= 720 ? 10 : CARD_GAP;

  const fresh = cards.filter((c) => cardHeights.get(c)?.w !== width);
  if (fresh.length) {
    colEls[0].append(...fresh);
    const clipped = [];
    for (const c of fresh) {
      cardHeights.set(c, { w: width, h: c.offsetHeight });
      const body = c.querySelector('.cn-body');
      if (body) clipped.push([body, body.scrollHeight > body.clientHeight + 1]);
    }
    for (const [body, on] of clipped) body.classList.toggle('clipped', on); // fade long notes
  }

  const heights = new Array(cols).fill(0);
  const content = colEls.map(() => []);
  for (const c of cards) {
    let i = 0;
    for (let k = 1; k < cols; k++) if (heights[k] < heights[i] - 1) i = k;
    content[i].push(c);
    heights[i] += cardHeights.get(c).h + gap;
  }
  colEls.forEach((el, i) => setChildren(el, content[i]));
}

export function renderList() {
  clearTimeout(S.listTimer);
  if (!S.key) return;
  const filtering = !!search?.filtering();
  const all = sortedNotes();
  const type = filtering ? 'all' : S.filter; // a search always looks at everything
  const shown = filtering ? all.filter((n) => !n.broken && search.hits(n.id))
    : all.filter((n) => type === 'all' || (n.item?.type || 'note') === type);
  const pinned = shown.filter((n) => n.pinned);
  const others = shown.filter((n) => !n.pinned);

  S.shownIds = shown.map((n) => n.id);

  // Re-laying out empties the grids for a moment, which would clamp the page's scroll
  // position to the top and drop focus from a card: keep both.
  const home = $('#home');
  const scroll = home.scrollTop;
  const focused = home.contains(document.activeElement) ? document.activeElement : null;

  const word = all.some((n) => n.item) ? 'item' : 'note';
  $('#note-count').textContent = `${all.length} ${word}${all.length === 1 ? '' : 's'}`;
  for (const b of $$('#type-filter [data-type]')) {
    const on = b.dataset.type === type;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = filtering;
  }
  // + adds what you're looking at; the small button above it adds a card from the other views
  const adds = { card: 'New card', gift: 'New gift card', login: 'New password' }[type];
  $('#btn-fab').title = adds || 'New note (Alt+N)';
  $('#btn-fab').setAttribute('aria-label', adds || 'New note');
  $('#btn-fab-card').hidden = !!adds;
  $('#sec-pinned').hidden = !pinned.length;
  $('#lbl-others').hidden = !pinned.length || !others.length;
  layoutGrid($('#grid-pinned'), pinned.map((n) => cardFor(n, filtering)));
  layoutGrid($('#grid-others'), others.map((n) => cardFor(n, filtering)));

  if (home.scrollTop !== scroll) home.scrollTop = scroll;
  if (focused && focused.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  syncSelection();

  $('#home-empty').hidden = shown.length > 0;
  $('#home-empty-text').textContent = filtering ? search.emptyMessage()
    : { card: 'Save your credit and debit cards here', gift: 'Save your gift cards here, and mark them once used', login: 'Save your logins and passwords here' }[type] || 'Notes you add appear here';
  $('#home-empty .shortcuts').hidden = !!adds;

  // drop cached cards of deleted notes
  for (const id of cardCache.keys()) if (!S.notes.has(id)) cardCache.delete(id);
}

export function setLayout(layout) {
  prefs.layout = layout === 'list' ? 'list' : 'grid';
  savePrefs();
  for (const b of $$('#set-layout [data-layout]')) {
    const on = b.dataset.layout === prefs.layout;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  $('#home').classList.toggle('layout-list', prefs.layout === 'list');
  renderList();
}

