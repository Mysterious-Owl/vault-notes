// Pure search helpers shared by the app and the search worker.
// Ideas adapted from Advanced Regex Search (MIT): g+m flags so ^/$ work per
// line, zero-width matches ignored, result caps.

export const SCOPES = Object.freeze(['all', 'outside', 'secrets']);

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
 * Pieces of `text` a search should look at:
 *   all     – the whole text
 *   outside – everything except secrets (and their || delimiters); a match can't span a secret
 *   secrets – only the inside of each ||secret||
 */
export function segmentsFor(text, scope) {
  if (scope === 'all') return [{ start: 0, text }];
  const spans = secretSpans(text);
  if (scope === 'secrets') return spans.map(([s, e]) => ({ start: s, text: text.slice(s, e) }));
  const segs = [];
  let pos = 0;
  for (const [s, e] of spans) {
    if (s - 2 > pos) segs.push({ start: pos, text: text.slice(pos, s - 2) });
    pos = e + 2;
  }
  if (pos < text.length) segs.push({ start: pos, text: text.slice(pos) });
  return segs;
}

/**
 * All matches of `re` (must have the g flag) as [start, end, inSecret] triples.
 * Zero-width matches are skipped (nothing to show).
 */
export function findHits(re, text, scope, cap = 2000) {
  const hits = [];
  const spans = scope === 'all' ? secretSpans(text) : null;
  for (const seg of segmentsFor(text, scope)) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(seg.text)) !== null) {
      const len = m[0].length;
      if (len === 0) { re.lastIndex++; continue; }
      const s = seg.start + m.index;
      const e = s + len;
      let secret = scope === 'secrets' ? 1 : 0;
      if (spans) secret = spans.some(([a, b]) => s < b + 2 && e > a - 2) ? 1 : 0;
      hits.push([s, e, secret]);
      if (hits.length >= cap) return hits;
    }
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
