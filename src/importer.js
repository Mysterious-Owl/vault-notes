// One-time import from the OnePlus Notes export (CSV/TSV).
// Everything happens locally: the file is parsed in the browser, converted to
// Markdown, then encrypted before upload like any other note.
//
// Columns used: _id, title, edit_has_title, rich_content (falls back to content),
// created, modified (epoch milliseconds). Other columns are ignored.

/** Decode file bytes: UTF-8 (with/without BOM), falling back to Windows-1252 (Excel "CSV"). */
export function decodeFile(buf) {
  const bytes = new Uint8Array(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** RFC 4180-style parser (quotes, escaped quotes, embedded newlines). Auto-detects tab vs comma. */
export function parseDelimited(text) {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delim = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"' && field === '') {
      inQuotes = true;
    } else if (c === delim) {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// Leftover XML entities from the original export (in case the raw text slipped through).
const MARKERS = { 1: '[bullet]', 2: '[tick_box]', 3: '[untick_box]' };
function decodeEntities(s) {
  return s
    .replace(/&#(\d+|[xX][0-9a-fA-F]+);/g, (m, b) => {
      const cp = b[0] === 'x' || b[0] === 'X' ? parseInt(b.slice(1), 16) : parseInt(b, 10);
      if (MARKERS[cp]) return MARKERS[cp];
      if (cp === 9 || cp === 10 || cp === 13 || (cp >= 0x20 && cp <= 0x10ffff)) return String.fromCodePoint(cp);
      return '';
    })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** OnePlus rich text → Markdown. */
export function richToMarkdown(raw) {
  let s = decodeEntities(String(raw || '')).replace(/\r\n?/g, '\n');
  s = s.replace(/\[char_\d+\]/g, ''); // other control chars: drop
  const md = { '[bullet]': '- ', '[tick_box]': '- [x] ', '[untick_box]': '- [ ] ' };
  // Each marker starts a list item; put it on its own line if it isn't already.
  s = s.replace(/[ \t]*(\[bullet\]|\[tick_box\]|\[untick_box\])[ \t]*/g, (m, k, off, str) => {
    const atLineStart = off === 0 || str[off - 1] === '\n';
    return (atLineStart ? '' : '\n') + md[k];
  });
  return s
    .split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** "1752851733063", "1.79164E+12", seconds or ms → {ms, approx} or null. */
export function parseTimestamp(v) {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n < 1e11 ? n * 1000 : n; // seconds → ms
  const approx = /e/i.test(t);
  if (ms < Date.UTC(2000, 0, 1) || ms > Date.UTC(2100, 0, 1)) return null;
  return { ms: Math.round(ms), approx };
}

/**
 * Parse an export file into import candidates.
 * @returns {{notes: Array<{src:string,title:string,body:string,created:number,modified:number}>, approxDates:number, skippedEmpty:number}}
 */
export function parseOnePlusExport(text) {
  const rows = parseDelimited(text);
  if (rows.length < 2) throw new Error('The file has no data rows.');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  const iId = col('_id');
  const iTitle = col('title');
  const iHasTitle = col('edit_has_title');
  const iRich = col('rich_content');
  const iContent = col('content');
  const iCreated = col('created');
  const iModified = col('modified');
  if (iRich < 0 && iContent < 0) throw new Error('Missing a "rich_content" or "content" column.');

  const notes = [];
  let approxDates = 0;
  let skippedEmpty = 0;
  const now = Date.now();

  rows.slice(1).forEach((r, idx) => {
    const get = (i) => (i >= 0 && i < r.length ? r[i] : '');
    let body = richToMarkdown(get(iRich));
    if (!body) body = richToMarkdown(get(iContent));
    const hasTitle = String(get(iHasTitle)).trim() === '1';
    const title = hasTitle ? decodeEntities(get(iTitle)).replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!body && !title) { skippedEmpty++; return; }

    const c = parseTimestamp(get(iCreated));
    const m = parseTimestamp(get(iModified));
    if (c?.approx || m?.approx) approxDates++;
    const created = c?.ms ?? m?.ms ?? now;
    const modified = Math.max(m?.ms ?? created, created);

    const rawId = String(get(iId)).trim();
    notes.push({ src: `oneplus:${rawId || `row${idx + 2}`}`, title, body, created, modified });
  });

  notes.sort((a, b) => b.modified - a.modified);
  return { notes, approxDates, skippedEmpty };
}
