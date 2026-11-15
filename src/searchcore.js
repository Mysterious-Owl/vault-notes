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

const WORD = '[\\w\\u00C0-\\uFFFF]';

/** Build {source, flags} from the query and options. Throws SyntaxError on an invalid regex. */
export function buildRegex(query, { regex, caseSensitive, wholeWord }) {
  let source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) source = `(?<!${WORD})(?:${source})(?!${WORD})`;
  const flags = caseSensitive ? 'gm' : 'gmi';
  new RegExp(source, flags); // validate
  return { source, flags };
}
