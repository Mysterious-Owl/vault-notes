// Pure search helpers shared by the app and the search worker.
// Ideas adapted from Advanced Regex Search (MIT): g+m flags so ^/$ work per
// line, zero-width matches ignored, result caps.

const SECRET_RE = /\|\|([^|\n]+?)\|\|/g; // same syntax the Markdown renderer uses

/** Inner [start, end) of every ||secret|| in text. */
export function secretSpans(text) {
  const out = [];
  SECRET_RE.lastIndex = 0;
  let m;
  while ((m = SECRET_RE.exec(text)) !== null) out.push([m.index + 2, m.index + m[0].length - 2]);
  return out;
}

/**
 * All matches of `re` (must have the g flag) as [start, end, inSecret] triples.
 * inSecret = the match touches a ||secret|| (snippets mask it as ••••).
 * Zero-width matches are skipped (nothing to show).
 */
export function findHits(re, text, cap = 2000) {
  const hits = [];
  const spans = secretSpans(text);
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    const len = m[0].length;
    if (len === 0) { re.lastIndex++; continue; }
    const s = m.index;
    const e = s + len;
    const secret = spans.some(([a, b]) => s < b + 2 && e > a - 2) ? 1 : 0;
    hits.push([s, e, secret]);
    if (hits.length >= cap) break;
  }
  return hits;
}

const TITLE_CAP = 200;
const BODY_CAP = 2000;
const TOTAL_CAP = 20000;

/**
 * Search all notes ({ id, title, body, tags } with tags one per line). Used by the worker and by
 * the main-thread fallback, which passes a `deadline` (performance.now()) to stop between notes.
 */
export function searchNotes({ source, flags, notes }, deadline = Infinity) {
  const re = new RegExp(source, flags);
  const results = [];
  let total = 0;
  let truncated = false;
  for (const n of notes) {
    const t = findHits(re, n.title, TITLE_CAP);
    const b = findHits(re, n.body, BODY_CAP);
    const g = n.tags ? findHits(re, n.tags, TITLE_CAP) : [];
    if (t.length === TITLE_CAP || b.length === BODY_CAP) truncated = true;
    const found = t.length + b.length + g.length;
    if (found) { results.push({ id: n.id, t, b, g }); total += found; }
    if (total >= TOTAL_CAP || performance.now() > deadline) { truncated = true; break; }
  }
  return { results, total, truncated };
}

const WORD = '[\\w\\u00C0-\\uFFFF]';

/** Build {source, flags} from the query and options. Throws SyntaxError on an invalid regex. */
export function buildRegex(query, { regex, caseSensitive, wholeWord }) {
  let source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) source = `(?<!${WORD})(?:${source})(?!${WORD})`;
  const flags = caseSensitive ? 'gm' : 'gmi';
  new RegExp(source, flags); // validate
  return { source, flags };
}
