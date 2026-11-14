// Safe Markdown renderer.
// Builds DOM nodes directly from text: no HTML is ever parsed, so note content
// cannot inject markup or scripts. No images (nothing can phone home).
//
// Supported: # headings, **bold**, *italic*/_italic_, ~~strike~~, `code`, ``` fences,
// - / * / + lists, 1. lists, - [ ] tasks, > quotes, --- rules, [links](https://…),
// bare https:// autolinks, and ||secret|| (blurred until clicked, with copy button).

import { h } from './util.js';
import { icon } from './icons.js';

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK = /^\[( |x|X)\]\s+(.*)$/;

const indentOf = (l) => l.match(/^\s*/)[0].replace(/\t/g, '    ').length;
const isBlank = (l) => /^\s*$/.test(l);
const startsBlock = (l) => FENCE.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || LIST.test(l);

export function safeUrl(raw) {
  try {
    const u = new URL(raw);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} src
 * @param {{onToggleTask?: (line:number, checked:boolean)=>void, onCopy?: (text:string, label?:string)=>void}} opts
 */
export function renderMarkdown(src, opts = {}) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const frag = document.createDocumentFragment();
  frag.append(...parseBlocks(lines, 0, opts));
  return frag;
}

function parseBlocks(lines, offset, opts) {
  const out = [];
  let i = 0;
  const n = lines.length;
  while (i < n) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    let m;

    // fenced code
    if ((m = line.match(FENCE))) {
      const fence = m[1];
      const lang = m[2];
      const body = [];
      i++;
      while (i < n && !lines[i].trim().startsWith(fence)) body.push(lines[i++]);
      i++; // closing fence (or EOF)
      const text = body.join('\n');
      const copyBtn = h('button', {
        type: 'button', class: 'code-copy', title: 'Copy code', 'aria-label': 'Copy code',
        onclick: () => opts.onCopy?.(text, 'Code copied'),
      }, icon('copy'));
      out.push(h('div', { class: 'code-wrap' },
        lang ? h('span', { class: 'code-lang' }, lang) : null,
        copyBtn,
        h('pre', null, h('code', null, text)),
      ));
      continue;
    }

    if ((m = line.match(HEADING))) {
      out.push(h(`h${m[1].length}`, null, inline(m[2], opts)));
      i++;
      continue;
    }

    if (HR.test(line)) { out.push(h('hr')); i++; continue; }

    if (QUOTE.test(line)) {
      const start = i;
      const inner = [];
      while (i < n && QUOTE.test(lines[i])) inner.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      out.push(h('blockquote', null, parseBlocks(inner, offset + start, opts)));
      continue;
    }

    if (LIST.test(line)) {
      const res = parseList(lines, i, offset, opts);
      out.push(res.el);
      i = res.next;
      continue;
    }

    // paragraph: consecutive lines, hard line breaks preserved (it's a notes app)
    const para = [];
    while (i < n && !isBlank(lines[i]) && (para.length === 0 || !startsBlock(lines[i]))) para.push(lines[i++]);
    const p = h('p');
    para.forEach((l, k) => {
      if (k) p.append(h('br'));
      p.append(...inline(l, opts));
    });
    out.push(p);
  }
  return out;
}

function parseList(lines, i, offset, opts) {
  const n = lines.length;
  const first = lines[i].match(LIST);
  const base = indentOf(first[1]);
  const ordered = /\d/.test(first[2]);
  const list = h(ordered ? 'ol' : 'ul');
  if (ordered) {
    const start = parseInt(first[2], 10);
    if (start !== 1) list.setAttribute('start', String(start));
  }

  while (i < n) {
    const m = lines[i].match(LIST);
    if (!m || indentOf(m[1]) !== base || /\d/.test(m[2]) !== ordered) break;
    const itemLine = i;
    let content = m[3];
    i++;
    const subStart = i;
    const sub = [];
    while (i < n) {
      const l = lines[i];
      if (isBlank(l)) {
        if (i + 1 < n && !isBlank(lines[i + 1]) && indentOf(lines[i + 1]) > base) { sub.push(l); i++; continue; }
        break;
      }
      if (indentOf(l) > base) { sub.push(l); i++; continue; }
      break;
    }

    const li = h('li');
    const t = content.match(TASK);
    if (t) {
      const checked = t[1].toLowerCase() === 'x';
      li.className = checked ? 'task done' : 'task';
      const lineNo = offset + itemLine;
      li.append(h('input', {
        type: 'checkbox',
        checked,
        'aria-label': checked ? 'Mark as not done' : 'Mark as done',
        onchange: (e) => opts.onToggleTask?.(lineNo, e.target.checked),
      }));
      content = t[2];
      li.append(h('span', null, inline(content, opts)));
    } else {
      li.append(...inline(content, opts));
    }

    if (sub.length) {
      const min = Math.min(...sub.filter((l) => !isBlank(l)).map(indentOf));
      const ded = sub.map((l) => l.replace(/\t/g, '    ').slice(Math.min(min, indentOf(l))));
      li.append(...parseBlocks(ded, offset + subStart, opts));
    }
    list.append(li);
  }
  return { el: list, next: i };
}

// ---------- inline ----------
const RULES = [
  ['code', /`([^`\n]+)`/],
  ['secret', /\|\|([^|\n]+?)\|\|/],
  ['link', /\[([^\]\n]+)\]\(([^()\s]+)\)/],
  ['auto', /\bhttps?:\/\/[^\s<>()[\]]+[^\s<>()[\].,;:!?'"]/],
  ['bold', /\*\*(?=\S)([^\n]*?\S)\*\*|__(?=\S)([^\n]*?\S)__/],
  ['strike', /~~(?=\S)([^\n]*?\S)~~/],
  ['em', /\*(?=[^\s*])([^*\n]*?[^\s*])\*|(?<![\w])_(?=\S)([^_\n]*?\S)_(?![\w])/],
];

function inline(text, opts) {
  const out = [];
  let rest = text;
  while (rest) {
    let best = null;
    for (const [type, re] of RULES) {
      const m = re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { type, m };
    }
    if (!best) { out.push(rest); break; }
    const { type, m } = best;
    if (m.index) out.push(rest.slice(0, m.index));
    out.push(renderInline(type, m, opts));
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

function renderInline(type, m, opts) {
  switch (type) {
    case 'code':
      return h('code', null, m[1]);
    case 'secret':
      return secret(m[1], opts);
    case 'link': {
      const href = safeUrl(m[2]);
      if (!href) return m[0];
      return h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, inline(m[1], opts));
    }
    case 'auto': {
      const href = safeUrl(m[0]);
      return href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, m[0]) : m[0];
    }
    case 'bold':
      return h('strong', null, inline(m[1] ?? m[2], opts));
    case 'strike':
      return h('del', null, inline(m[1], opts));
    case 'em':
      return h('em', null, inline(m[1] ?? m[2], opts));
    default:
      return m[0];
  }
}

function secret(value, opts) {
  const text = h('span', {
    class: 'secret',
    tabindex: '0',
    role: 'button',
    title: 'Hidden — click to reveal',
    'aria-label': 'Hidden value, activate to reveal',
  }, value);
  const toggle = () => {
    const on = text.classList.toggle('revealed');
    text.setAttribute('aria-label', on ? 'Revealed value, activate to hide' : 'Hidden value, activate to reveal');
    text.title = on ? 'Click to hide' : 'Hidden — click to reveal';
  };
  text.addEventListener('click', toggle);
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  });
  const copy = h('button', {
    type: 'button', class: 'secret-copy', title: 'Copy (clipboard clears in 30s)', 'aria-label': 'Copy hidden value',
    onclick: () => opts.onCopy?.(value, 'Secret copied'),
  }, icon('copy'));
  return h('span', { class: 'secret-wrap' }, text, copy);
}

/** Plain-text preview for the note list; secrets are masked. */
export function snippet(body, max = 110) {
  return String(body)
    .replace(/\|\|[^|\n]+?\|\|/g, '••••')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\[( |x|X)\]\s+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
