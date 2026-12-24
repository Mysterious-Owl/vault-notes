// Search: plain text / whole word / regex, case toggle, highlights, clear button,
// match navigation and copy-all-matches. Inspired by Advanced Regex Search.
//
// - Matching across all notes runs in a Web Worker that is terminated after
//   TIMEOUT_MS, so a pathological regex can never freeze the app.
// - Highlights use the CSS Custom Highlight API: the DOM is never modified.
//   In the editor, a mirror layer behind the transparent textarea carries the
//   highlights; in the preview, ranges are mapped onto the rendered text.
// - Nothing about searches is stored (no history): search terms can reveal
//   what you keep in your vault. Only the toggle settings are remembered.

import workerUrl from './search.worker.js?worker&url';
import { buildRegex, findHits, secretSpans } from './searchcore.js';
import { itemSearchText } from './items.js';
import { $, h, toast } from './util.js';

const TIMEOUT_MS = 1500;
const BLOCKS = 'p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,td,th';

// ---------- worker ----------
// One long-lived worker. It posts {ready:true} once loaded; until then (and if it
// can't run at all) searches run on the main thread, so worker start-up time
// (slow networks, DevTools attaching to workers…) never delays or fails a search.
// The TIMEOUT_MS limit only measures actual searching inside a ready worker.
let worker = null;
let workerReady = false;
let workerBroken = false; // after a load failure, use the main thread for the rest of the session
let seq = 0;
let inflight = null; // { my, timer, started, resolve, reject } — the search running in the worker
let ttPolicy = null;

const failed = (detail) => Object.assign(new Error('Search worker unavailable'), { code: 'failed', detail });
const cancelled = () => Object.assign(new Error('cancelled'), { code: 'cancelled' });

function workerScriptUrl() {
  const url = new URL(workerUrl, location.href).href;
  // CSP requires Trusted Types for script URLs; allow exactly this one.
  if (window.trustedTypes?.createPolicy) {
    ttPolicy ||= window.trustedTypes.createPolicy('vn-search-worker', {
      createScriptURL: (u) => {
        if (u !== url) throw new TypeError('Blocked unexpected worker URL');
        return u;
      },
    });
    return ttPolicy.createScriptURL(url);
  }
  return url;
}

function killWorker() {
  worker?.terminate();
  worker = null;
  workerReady = false;
}

function markBroken(detail) {
  workerBroken = true;
  console.warn('Search worker unavailable, searching on the main thread instead:', detail);
  if (inflight) {
    clearTimeout(inflight.timer);
    inflight.reject(failed(detail));
    inflight = null;
  }
  killWorker();
}

/** Start the worker in the background if it isn't running (no-op once broken). */
function ensureWorker() {
  if (worker || workerBroken) return;
  let w;
  try {
    w = new Worker(workerScriptUrl(), { type: 'module', name: 'vault-notes-search' });
  } catch (err) {
    markBroken(`${err.name}: ${err.message}`);
    return;
  }
  worker = w;
  workerReady = false;
  w.onmessage = (e) => {
    if (w !== worker) return;
    const d = e.data;
    if (d.ready) { workerReady = true; return; }
    if (!inflight || d.seq !== inflight.my) return; // result of a superseded search
    const job = inflight;
    inflight = null;
    clearTimeout(job.timer);
    if (d.error) job.reject(Object.assign(new Error(d.error), { code: 'invalid' }));
    else job.resolve(d);
  };
  w.onerror = (e) => {
    e.preventDefault?.();
    if (w === worker) markBroken(e.message ? `${e.message} (${e.filename}:${e.lineno})` : 'worker script failed to load');
  };
  w.onmessageerror = () => { if (w === worker) markBroken('message could not be deserialized'); };
}

/** Drop the running search (its late result is ignored). A search that has already run
 *  for a while is probably a pathological regex: stop the worker to free the CPU. */
function cancelInflight() {
  if (!inflight) return;
  const job = inflight;
  inflight = null;
  clearTimeout(job.timer);
  if (performance.now() - job.started > 250) killWorker();
  job.reject(cancelled());
}

function runInWorker(payload) {
  return new Promise((resolve, reject) => {
    const my = ++seq;
    const timer = setTimeout(() => {
      if (inflight?.my !== my) return;
      inflight = null;
      killWorker(); // the only way to stop a running regex; restarted on the next search
      reject(Object.assign(new Error('slow'), { code: 'slow' }));
    }, TIMEOUT_MS);
    inflight = { my, timer, started: performance.now(), resolve, reject };
    try {
      worker.postMessage({ seq: my, ...payload });
    } catch (err) {
      markBroken(`${err.name}: ${err.message}`);
    }
  });
}

/**
 * Same matching on the main thread, used while the worker is starting or if it can't
 * run. Stops between notes once TIMEOUT_MS has passed. (A single pathological regex
 * can't be interrupted here — that's what the worker is for.)
 */
function runOnMainThread({ source, flags, notes }) {
  let re;
  try {
    re = new RegExp(source, flags);
  } catch (err) {
    throw Object.assign(new Error(err.message), { code: 'invalid' });
  }
  const deadline = performance.now() + TIMEOUT_MS;
  const results = [];
  let total = 0;
  let truncated = false;
  for (const n of notes) {
    const t = findHits(re, n.title, 200);
    const b = findHits(re, n.body, 2000);
    const g = n.tags ? findHits(re, n.tags, 200) : [];
    if (t.length || b.length || g.length) { results.push({ id: n.id, t, b, g }); total += t.length + b.length + g.length; }
    if (performance.now() > deadline || total >= 20000) { truncated = true; break; }
  }
  return { results, total, truncated };
}

/** Searchable text besides title and body, one entry per line (so ^ and $ work per entry): the
 *  tags (first: tagHits relies on it), then a card's type, network, last 4 digits… never secrets. */
const tagText = (n) => [...(n.tags || []), ...(n.item ? [itemSearchText(n.item)] : [])].join('\n');

async function runSearch(payload) {
  cancelInflight();
  ensureWorker();
  if (worker && workerReady) {
    try {
      return await runInWorker(payload);
    } catch (err) {
      if (err.code !== 'failed') throw err; // slow / invalid / cancelled
    }
  }
  return runOnMainThread(payload);
}

// ---------- highlights ----------
const HL_OK = typeof Highlight === 'function' && typeof CSS !== 'undefined' && !!CSS.highlights;
const hl = {};
if (HL_OK) {
  for (const name of ['vn-match', 'vn-current', 'vn-ed-match', 'vn-ed-current']) {
    hl[name] = new Highlight();
    if (name.endsWith('current')) hl[name].priority = 10;
    CSS.highlights.set(name, hl[name]);
  }
}
const clearHighlights = () => { for (const k in hl) hl[k].clear(); };

/** Flatten the rendered preview into text + segments mapping offsets back to text nodes. */
function collectPreview(root) {
  const segs = [];
  let text = '';
  let lastBlock = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (n.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      if (n.tagName === 'BUTTON' || n.namespaceURI === 'http://www.w3.org/2000/svg' || n.classList.contains('code-lang')) {
        return NodeFilter.FILTER_REJECT;
      }
      return n.tagName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.ELEMENT_NODE) { text += '\n'; continue; } // <br>
    const block = n.parentElement.closest(BLOCKS);
    if (block !== lastBlock && text && !text.endsWith('\n')) text += '\n';
    lastBlock = block;
    const value = n.nodeValue;
    if (!value) continue;
    segs.push({ node: n, start: text.length, end: text.length + value.length, secretEl: n.parentElement.closest('.secret') });
    text += value;
  }
  return { text, segs };
}

function firstSegEndingAfter(segs, off) {
  let lo = 0, hi = segs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (segs[mid].end > off) hi = mid; else lo = mid + 1; }
  return lo;
}
function lastSegStartingBefore(segs, off) {
  let lo = 0, hi = segs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (segs[mid].start < off) lo = mid + 1; else hi = mid; }
  return lo - 1;
}
function rangeFor(segs, start, end) {
  const i = firstSegEndingAfter(segs, start);
  const j = lastSegStartingBefore(segs, end);
  if (i >= segs.length || j < i) return null;
  const range = new Range();
  range.setStart(segs[i].node, Math.max(0, start - segs[i].start));
  range.setEnd(segs[j].node, Math.min(end - segs[j].start, segs[j].node.length));
  return range;
}

// ---------- snippet / title rendering with <mark> (DOM built safely) ----------
const clean = (s) => s.replace(/\s+/g, ' ');

function markedNodes(text, hits, start, end) {
  const spans = secretSpans(text).map(([a, b]) => [a - 2, b + 2]);
  const nodes = [];
  let pos = start;
  const pushText = (s, e) => {
    let p = s;
    for (const [hs, he] of hits) {
      if (he <= p || hs >= e) continue;
      const a = Math.max(hs, p);
      const b = Math.min(he, e);
      if (a > p) nodes.push(clean(text.slice(p, a)));
      nodes.push(h('mark', null, clean(text.slice(a, b))));
      p = b;
    }
    if (p < e) nodes.push(clean(text.slice(p, e)));
  };
  for (const [a, b] of spans) {
    if (b <= start || a >= end) continue;
    if (a > pos) pushText(pos, a);
    const hit = hits.some(([hs, he]) => hs < b && he > a);
    nodes.push(h('span', { class: `ni-secret${hit ? ' hit' : ''}`, title: hit ? 'Match inside a hidden value' : null }, '••••'));
    pos = Math.max(pos, b);
  }
  if (pos < end) pushText(pos, end);
  return nodes;
}

function snippetAround(text, hits) {
  const [s, e] = hits[0];
  let start = Math.max(0, s - 40);
  let end = Math.min(text.length, e + 120);
  for (const [a0, b0] of secretSpans(text)) {
    const a = a0 - 2, b = b0 + 2;
    if (start > a && start < b) start = a;
    if (end > a && end < b) end = b;
  }
  // don't start mid-word
  if (start > 0) {
    const ws = text.slice(start, s).search(/\s/);
    if (ws >= 0 && start + ws < s) start += ws + 1;
  }
  return [start > 0 ? '…' : null, ...markedNodes(text, hits, start, end), end < text.length ? '…' : null];
}

// ---------- controller ----------
export function createSearch(hooks) {
  const input = $('#search');
  const box = $('#search-box');
  const meta = $('#search-meta');
  const topbar = $('#topbar');
  const status = $('#search-status');
  const clearBtn = $('#search-clear');
  const optBtns = { caseSensitive: $('#opt-case'), wholeWord: $('#opt-word'), regex: $('#opt-regex') };
  const findBar = $('#find-bar');
  const findCount = $('#find-count');
  const mirror = $('#note-mirror');
  const preview = $('#preview');
  const scroller = $('#note-scroll'); // the note dialog's scroll container (editor auto-grows)

  const saved = hooks.prefs.search || {};
  const opts = { regex: !!saved.regex, caseSensitive: !!saved.caseSensitive, wholeWord: !!saved.wholeWord };

  const st = {
    query: '',
    error: null,
    slow: false,
    results: null, // Map id -> {t, b}
    total: 0,
    truncated: false,
    re: null,
    nav: { items: [], index: 0 },
    revealed: null,
  };
  let runTimer = null;

  function persist() {
    hooks.prefs.search = { ...opts };
    hooks.savePrefs();
  }

  function renderOpts() {
    for (const [k, b] of Object.entries(optBtns)) {
      b.classList.toggle('on', !!opts[k]);
      b.setAttribute('aria-pressed', String(!!opts[k]));
    }
  }

  /** The top bar's search expands (wider + a second line of options) while focused or in use. */
  function setOpen() {
    const open = document.activeElement === input || !!input.value;
    // Opening search adds a history entry, so the phone's Back gesture leaves search mode.
    if (open && !topbar.classList.contains('search-open') && !history.state?.vnSearch) history.pushState({ vnSearch: true }, '');
    topbar.classList.toggle('search-open', open);
    meta.hidden = !open;
    clearBtn.hidden = !open; // ✕ clears the text, or (when empty) leaves search
  }

  // Back while searching (and no note open on top): clear the search and leave search mode.
  window.addEventListener('popstate', () => {
    if (!topbar.classList.contains('search-open') || history.state?.vnSearch || $('#dlg-note').open) return;
    input.value = '';
    input.blur();
    run();
    setOpen();
  });

  function renderStatus() {
    const active = !!st.query;
    setOpen();
    box.classList.toggle('invalid', !!st.error);
    input.setAttribute('aria-invalid', String(!!st.error));
    status.classList.toggle('err', !!(st.error || st.slow));
    if (!active) { status.textContent = ''; return; }
    if (st.error) status.textContent = `Invalid regex: ${st.error.replace(/^Invalid regular expression: /, '')}`;
    else if (st.slow) status.textContent = 'Too slow — stopped after 1.5 s. Simplify the pattern.';
    else if (!st.results) status.textContent = 'Searching…';
    else if (!st.results.size) status.textContent = 'No matches';
    else {
      const n = st.results.size;
      status.textContent = `${n} note${n === 1 ? '' : 's'} · ${st.total}${st.truncated ? '+' : ''} match${st.total === 1 ? '' : 'es'}`;
    }
  }

  function updateFindBar() {
    const n = st.nav.items.length;
    findBar.hidden = !st.query || !st.re || !hooks.current();
    findCount.textContent = n ? `${st.nav.index + 1} of ${n}` : 'No matches in this note';
    findBar.classList.toggle('none', !n);
  }

  async function run() {
    clearTimeout(runTimer);
    st.query = input.value;
    if (!st.query) {
      cancelInflight();
      Object.assign(st, { error: null, slow: false, results: null, total: 0, truncated: false, re: null });
      renderStatus();
      hooks.onResults();
      refreshNote({ keep: false, scroll: false });
      return;
    }
    let built;
    try {
      built = buildRegex(st.query, opts);
    } catch (e) {
      cancelInflight();
      Object.assign(st, { error: e.message, slow: false, results: null, re: null });
      renderStatus();
      hooks.onResults();
      refreshNote({ keep: false, scroll: false });
      return;
    }
    st.error = null;
    renderStatus();
    const notes = hooks.notes().filter((n) => !n.broken).map((n) => ({ id: n.id, title: n.title, body: n.body, tags: tagText(n) }));
    try {
      const res = await runSearch({ source: built.source, flags: built.flags, notes });
      if (st.query !== input.value) return; // superseded
      st.results = new Map(res.results.map((r) => [r.id, r]));
      st.total = res.total;
      st.truncated = res.truncated;
      st.slow = false;
      st.re = new RegExp(built.source, built.flags);
    } catch (e) {
      if (e.code === 'cancelled') return;
      st.results = new Map();
      st.re = null;
      st.total = 0;
      st.slow = e.code === 'slow';
      if (e.code === 'invalid') st.error = e.message;
      else if (!st.slow) { console.error('Search failed:', e); toast(`Search failed: ${e.detail || e.message}`, 'error', 6000); }
    }
    renderStatus();
    hooks.onResults();
    refreshNote({ keep: true, scroll: false });
  }

  function schedule(delay = 120) {
    clearTimeout(runTimer);
    runTimer = setTimeout(run, delay);
  }

  // ----- highlights in the open note -----
  function unreveal() {
    st.revealed?.classList.remove('revealed');
    st.revealed = null;
  }

  /**
   * Re-highlight matches in the open note and rebuild the match list used by the
   * find bar. `keep` preserves the current match index; `scroll` scrolls to it.
   */
  function refreshNote({ keep = true, scroll = false } = {}) {
    const prevIndex = st.nav.index;
    clearHighlights();
    unreveal();
    st.nav = { items: [], index: 0 };
    const n = hooks.current();
    if (!n || !st.re || !st.query) {
      updateFindBar();
      return;
    }
    if (hooks.view() === 'edit') {
      // Edit mode: ranges on the mirror layer behind the textarea (the app keeps
      // the mirror's text identical to the textarea's).
      if (mirror.textContent !== `${n.body}\n`) mirror.textContent = `${n.body}\n`;
      const node = mirror.firstChild;
      st.nav.items = findHits(st.re, n.body).map(([s, e]) => {
        const range = new Range();
        range.setStart(node, s);
        range.setEnd(node, e);
        return { range, kind: 'editor' };
      });
      if (HL_OK) for (const it of st.nav.items) hl['vn-ed-match'].add(it.range);
    } else {
      // View mode: map matches onto the rendered Markdown.
      const { text, segs } = collectPreview(preview);
      const items = [];
      st.re.lastIndex = 0;
      let m;
      while ((m = st.re.exec(text)) !== null) {
        if (!m[0].length) { st.re.lastIndex++; continue; }
        const range = rangeFor(segs, m.index, m.index + m[0].length);
        if (range) {
          const secretEl = range.startContainer.parentElement?.closest('.secret') || null;
          items.push({ range, kind: 'preview', secretEl });
        }
        if (items.length >= 5000) break;
      }
      if (HL_OK) for (const it of items) hl['vn-match'].add(it.range);
      st.nav.items = items;
    }
    const len = st.nav.items.length;
    st.nav.index = keep && len ? Math.min(prevIndex, len - 1) : 0;
    showCurrent(scroll);
  }

  function scrollInto(container, range) {
    const rect = range.getBoundingClientRect();
    const box2 = container.getBoundingClientRect();
    if (rect.top >= box2.top + 24 && rect.bottom <= box2.bottom - 24) return;
    container.scrollTop += rect.top - box2.top - box2.height / 2;
  }

  function showCurrent(scroll) {
    if (HL_OK) { hl['vn-current'].clear(); hl['vn-ed-current'].clear(); }
    unreveal();
    const it = st.nav.items[st.nav.index];
    if (it) {
      if (HL_OK) hl[it.kind === 'editor' ? 'vn-ed-current' : 'vn-current'].add(it.range);
      if (it.secretEl && !it.secretEl.classList.contains('revealed')) {
        it.secretEl.classList.add('revealed');
        st.revealed = it.secretEl;
      }
      if (scroll) scrollInto(scroller, it.range);
    }
    updateFindBar();
  }

  function go(delta) {
    const len = st.nav.items.length;
    if (!len) return false;
    st.nav.index = (st.nav.index + delta + len) % len;
    showCurrent(true);
    return true;
  }

  function copyMatches() {
    if (!st.results?.size) { toast('No matches to copy.'); return; }
    const out = [];
    for (const id of hooks.orderedIds()) {
      const r = st.results.get(id);
      const n = r && hooks.note(id);
      if (!n) continue;
      for (const [s, e] of r.t) out.push(n.title.slice(s, e));
      for (const [s, e] of r.b) out.push(n.body.slice(s, e));
      const tags = tagText(n);
      for (const [s, e] of r.g || []) out.push(tags.slice(s, e));
    }
    hooks.copy(out.join('\n'), `Copied ${out.length} match${out.length === 1 ? '' : 'es'}`);
  }

  function toggle(k) {
    opts[k] = !opts[k];
    persist();
    renderOpts();
    if (st.query) run();
  }

  function clearSearch() {
    input.value = '';
    run();
  }

  // ----- wiring -----
  input.addEventListener('input', () => {
    setOpen();
    schedule(st.query && !input.value ? 0 : 120);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (st.query !== input.value) { run(); return; }
      const cur = hooks.current();
      if (cur && st.results?.has(cur.id) && st.nav.items.length) { go(e.shiftKey ? -1 : 1); return; }
      // open the first (or next) matching note
      const ids = hooks.orderedIds().filter((id) => st.results?.has(id));
      if (!ids.length) return;
      const i = cur ? ids.indexOf(cur.id) : -1;
      const next = ids[(i + (e.shiftKey ? -1 : 1) + ids.length) % ids.length] ?? ids[0];
      hooks.open(next);
    } else if (e.key === 'Escape') {
      if (input.value) { e.preventDefault(); clearSearch(); }
    } else if (e.key === 'ArrowDown') {
      const first = $('.card-note');
      if (first) { e.preventDefault(); first.focus(); }
    }
  });
  input.addEventListener('focus', () => { setOpen(); ensureWorker(); }); // warm up the worker early
  input.addEventListener('blur', () => setTimeout(setOpen, 0));
  // Buttons on the second line must not steal focus (that would collapse the bar).
  meta.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  box.addEventListener('mousedown', (e) => { if (e.target !== input) { e.preventDefault(); input.focus(); } });
  for (const [k, b] of Object.entries(optBtns)) b.addEventListener('click', () => toggle(k));
  // ✕ clears the query and keeps the cursor in the box (mousedown above keeps focus);
  // on an empty box it closes the search instead.
  clearBtn.addEventListener('click', () => {
    if (input.value) { clearSearch(); input.focus(); } // clear, keep typing
    else input.blur();                                 // empty: leave search mode
  });
  $('#btn-copy-matches').addEventListener('click', copyMatches);
  $('#find-prev').addEventListener('click', () => go(-1));
  $('#find-next').addEventListener('click', () => go(1));

  renderOpts();
  renderStatus();
  updateFindBar();

  return {
    /** true when the list should be filtered by results */
    filtering: () => !!(st.query && !st.error && st.results),
    hits: (id) => st.results?.get(id),
    emptyMessage: () => (st.slow ? 'Search stopped: pattern too slow.' : 'No matching notes.'),
    titleNodes(n, fallback) {
      const r = st.results?.get(n.id);
      if (!r?.t.length || !n.title.trim()) return fallback;
      return markedNodes(n.title, r.t, 0, n.title.length);
    },
    /** Indexes of the note's tags that contain a match (highlighted on its card). */
    tagHits(n) {
      const r = st.results?.get(n.id);
      const hits = new Set();
      if (!r?.g?.length) return hits;
      let at = 0;
      n.tags.forEach((t, i) => {
        if (r.g.some(([s, e]) => s < at + t.length && e > at)) hits.add(i);
        at += t.length + 1;
      });
      return hits;
    },
    snippetNodes(n) {
      const r = st.results?.get(n.id);
      return r?.b.length ? snippetAround(n.body, r.b) : null;
    },
    refreshNote,
    /** notes changed (edit/sync/import): re-run in the background */
    notesChanged() { if (st.query && !st.error) schedule(400); },
    /** current note's text changed: keep editor highlights aligned immediately */
    bodyEdited() { if (st.re) refreshNote({ keep: true, scroll: false }); },
    focus() { input.focus(); input.select(); },
    /** Start the search worker in the background (called on unlock) so it's ready before the first search. */
    warm() { ensureWorker(); },
    clear() { clearSearch(); },
    shortcut(code) {
      switch (code) {
        case 'KeyS': this.focus(); return true;
        case 'KeyI': toggle('caseSensitive'); return true;
        case 'KeyW': toggle('wholeWord'); return true;
        case 'KeyR': toggle('regex'); return true;
        case 'KeyC': copyMatches(); return true;
        case 'ArrowDown': return go(1);
        case 'ArrowUp': return go(-1);
        default: return false;
      }
    },
    /** wipe everything (on lock) — also kills the worker holding decrypted text */
    reset() {
      clearTimeout(runTimer);
      cancelInflight();
      killWorker();
      input.value = '';
      Object.assign(st, { query: '', error: null, slow: false, results: null, total: 0, truncated: false, re: null, nav: { items: [], index: 0 } });
      clearHighlights();
      unreveal();
      renderStatus();
      updateFindBar();
    },
  };
}
