// Vault Notes — Tags on a note, with suggestions from the tags you already use.
// Tags live inside the note's encrypted payload: the server never sees them.

import { $, h } from '../util.js';
import { icon } from '../icons.js';
import { S } from './state.js';
import { markDirty } from './editor.js';

export const MAX_TAGS = 20;
export const MAX_TAG_LEN = 40;

/** "  #Credit   cards " → "Credit cards" ('' if nothing is left). */
export function cleanTag(raw) {
  return String(raw ?? '').replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LEN);
}

/** A stored tag list → a clean, de-duplicated (case-insensitive) array. */
export function cleanTags(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const t of list) {
    const c = cleanTag(t);
    const k = c.toLowerCase();
    if (!c || seen.has(k)) continue;
    seen.add(k);
    out.push(c);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Every tag used across the vault: lower-case key → { name, count } (most common spelling wins). */
function tagIndex() {
  const idx = new Map();
  for (const n of S.notes.values()) {
    if (n.broken || !n.tags) continue;
    for (const t of n.tags) {
      const k = t.toLowerCase();
      const e = idx.get(k) || { name: t, count: 0 };
      e.count++;
      idx.set(k, e);
    }
  }
  return idx;
}

/** Up to `limit` existing tags matching `query` (prefix matches first, then by use), minus `exclude`. */
export function suggestTags(query, exclude = [], limit = 6) {
  const q = cleanTag(query).toLowerCase();
  const skip = new Set(exclude.map((t) => t.toLowerCase()));
  const out = [];
  for (const [k, e] of tagIndex()) {
    if (skip.has(k)) continue;
    const at = q ? k.indexOf(q) : 0;
    if (at < 0) continue;
    out.push({ ...e, rank: at === 0 ? 0 : 1 });
  }
  out.sort((a, b) => a.rank - b.rank || b.count - a.count || a.name.localeCompare(b.name));
  return out.slice(0, limit).map((e) => e.name);
}

// ---------- the open note's tag row ----------
let active = -1; // highlighted suggestion

const note = () => S.notes.get(S.currentId);
const input = () => $('#tag-input');
const list = () => $('#tag-suggest');

/** Draw the open note's tag chips (called when a note is filled into the dialog). */
export function renderTags() {
  const n = note();
  const tags = n?.tags || [];
  $('#tag-chips').replaceChildren(...tags.map((t) => h('li', { class: 'tag-chip' },
    h('span', { class: 'tag-name' }, t),
    h('button', { type: 'button', class: 'tag-x', 'aria-label': `Remove tag ${t}`, title: 'Remove tag', dataset: { tag: t } }, icon('x')),
  )));
  input().placeholder = tags.length ? '' : 'Add tag';
  input().setAttribute('aria-label', 'Add tag');
}

function setTags(tags) {
  const n = note();
  if (!n) return;
  n.tags = cleanTags(tags);
  markDirty(); // saves, refreshes the card and the info panel
  renderTags();
}

export function addTag(raw) {
  const n = note();
  const t = cleanTag(raw);
  if (!n || !t) return false;
  const tags = n.tags || [];
  if (tags.some((x) => x.toLowerCase() === t.toLowerCase())) return false;
  if (tags.length >= MAX_TAGS) return false;
  setTags([...tags, t]);
  return true;
}

export function removeTag(t) {
  const n = note();
  if (!n) return;
  setTags((n.tags || []).filter((x) => x !== t));
}

function showSuggestions() {
  const n = note();
  if (!n || document.activeElement !== input()) { hideSuggestions(); return; }
  const items = suggestTags(input().value, n.tags || []);
  active = items.length && input().value.trim() ? 0 : -1;
  list().replaceChildren(...items.map((t, i) => h('li', {
    role: 'option', id: `tag-opt-${i}`, class: i === active ? 'on' : '', 'aria-selected': String(i === active), dataset: { tag: t },
  }, t)));
  list().hidden = !items.length;
  input().setAttribute('aria-expanded', String(!!items.length));
  input().setAttribute('aria-activedescendant', active >= 0 ? `tag-opt-${active}` : '');
}

/** Hide the suggestion list; true if it was showing (so Esc closes it before the note). */
export function hideSuggestions() {
  const was = !list().hidden;
  list().hidden = true;
  list().replaceChildren();
  input().setAttribute('aria-expanded', 'false');
  active = -1;
  return was;
}

function move(delta) {
  const opts = [...list().children];
  if (!opts.length) return;
  active = (active + delta + opts.length) % opts.length;
  opts.forEach((o, i) => { o.classList.toggle('on', i === active); o.setAttribute('aria-selected', String(i === active)); });
  input().setAttribute('aria-activedescendant', `tag-opt-${active}`);
}

function commit(value) {
  if (addTag(value)) input().value = '';
  showSuggestions();
}

/** Clear the tag row (on close / lock). */
export function resetTags() {
  input().value = '';
  $('#tag-chips').replaceChildren();
  hideSuggestions();
}

export function wireTags() {
  const inp = input();
  inp.addEventListener('focus', showSuggestions);
  inp.addEventListener('input', () => {
    // typing a comma finishes a tag (handy on phone keyboards)
    if (inp.value.includes(',')) {
      const parts = inp.value.split(',');
      inp.value = parts.pop();
      for (const p of parts) addTag(p);
    }
    showSuggestions();
  });
  inp.addEventListener('blur', () => setTimeout(hideSuggestions, 0));
  inp.addEventListener('keydown', (e) => {
    const open = !list().hidden;
    if (e.key === 'ArrowDown' && open) { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp' && open) { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = open && active >= 0 ? list().children[active].dataset.tag : inp.value;
      commit(pick);
    } else if (e.key === 'Tab' && open && active >= 0 && inp.value.trim()) {
      e.preventDefault();
      commit(list().children[active].dataset.tag);
    } else if (e.key === 'Backspace' && !inp.value) {
      const tags = note()?.tags || [];
      if (tags.length) { e.preventDefault(); removeTag(tags[tags.length - 1]); showSuggestions(); }
    } else if (e.key === 'Escape') {
      // first Esc closes the suggestions / leaves the box instead of closing the note
      e.preventDefault();
      e.stopPropagation();
      if (!hideSuggestions()) inp.blur();
    }
  });
  // suggestions: keep focus in the box while picking
  list().addEventListener('mousedown', (e) => e.preventDefault());
  list().addEventListener('click', (e) => {
    const li = e.target.closest('li[data-tag]');
    if (li) { commit(li.dataset.tag); inp.focus(); }
  });
  // ✕ on a chip mustn't take focus (on a phone that would close the keyboard mid-typing)
  $('#tag-chips').addEventListener('mousedown', (e) => { if (e.target.closest('.tag-x')) e.preventDefault(); });
  $('#tag-chips').addEventListener('click', (e) => {
    const x = e.target.closest('.tag-x');
    if (x) { e.stopPropagation(); removeTag(x.dataset.tag); }
  });
}
