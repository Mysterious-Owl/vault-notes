// Small DOM + formatting helpers. Nothing here ever uses innerHTML.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Hyperscript: h('div', {class: 'x', onclick: fn}, 'text', childNode) */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style') throw new Error('Inline styles are blocked by CSP');
      else if (typeof v === 'boolean' || typeof v === 'number') {
        if (k in el) el[k] = v;
        else el.setAttribute(k, String(v));
      } else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// ---------- toasts ----------
/** toast('Saved', 'ok') or toast('Note deleted', 'info', 7000, {label: 'Undo', fn}) */
export function toast(message, kind = 'info', ms = 3200, action = null) {
  const host = $('#toasts');
  if (!host) return;
  const dismiss = () => {
    t.classList.remove('in');
    setTimeout(() => t.remove(), 300);
  };
  const t = h('div', { class: `toast ${kind}${action ? ' has-action' : ''}`, role: kind === 'error' ? 'alert' : 'status' },
    h('span', null, message),
    action ? h('button', { type: 'button', class: 'toast-action', onclick: () => { dismiss(); action.fn(); } }, action.label) : null,
    action ? h('button', { type: 'button', class: 'toast-close', 'aria-label': 'Dismiss', onclick: dismiss }, '✕') : null,
  );
  host.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(dismiss, ms);
}

// ---------- clipboard (auto-clears) ----------
let clipTimer;
let clipDue = false; // the 30 s passed while another app was in front: clear on return
async function clearClipboard() {
  try {
    await navigator.clipboard.writeText('');
    clipDue = false;
  } catch {
    clipDue = true; // browsers only allow this while the page has focus
  }
}
window.addEventListener('focus', () => { if (clipDue) clearClipboard(); });

/** Copy, and clear the clipboard after 30 s. Resolves to true if the copy worked. */
export async function copySensitive(text, label = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast('Clipboard is not available here.', 'error');
    return false;
  }
  toast(`${label} — clipboard clears in 30s`, 'ok');
  clearTimeout(clipTimer);
  clipDue = false;
  clipTimer = setTimeout(clearClipboard, 30_000);
  return true;
}

// ---------- password strength (heuristic) ----------
const COMMON = /(password|passw0rd|qwerty|123456|letmein|admin|welcome|iloveyou|monkey|dragon|football|abc123|111111|secret|master)/i;
const SEQ = /(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|wert|asdf|sdfg|zxcv)/i;

export function strength(pw) {
  if (!pw) return { score: 0, label: '', bits: 0 };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9\s]/.test(pw)) pool += 33;
  if (/\s/.test(pw)) pool += 1;
  if (/[^\x00-\x7F]/.test(pw)) pool += 60;
  let bits = pw.length * Math.log2(Math.max(pool, 2));
  const uniq = new Set(pw).size;
  if (uniq < pw.length / 2) bits *= 0.7;
  if (/(.)\1{2,}/.test(pw)) bits *= 0.8;
  if (SEQ.test(pw)) bits *= 0.8;
  if (COMMON.test(pw)) bits *= 0.4;
  const score = bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  return { score, bits, label: ['', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}

export function bindMeter(input, meter) {
  const update = () => {
    const s = strength(input.value);
    meter.dataset.score = String(s.score);
    meter.querySelector('.meter-label').textContent = s.label;
  };
  input.addEventListener('input', update);
  update();
}

// ---------- text statistics ----------
const graphemes = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const wordSeg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
const nf = new Intl.NumberFormat();

/** Characters (as people see them: emoji/accents count once) and words (any script). */
export function textStats(s) {
  if (!s) return { chars: 0, words: 0 };
  let chars = 0;
  let words = 0;
  if (graphemes) for (const _ of graphemes.segment(s)) chars++; // eslint-disable-line no-unused-vars
  else chars = [...s].length;
  if (wordSeg) { for (const w of wordSeg.segment(s)) if (w.isWordLike) words++; }
  else words = (s.match(/\S+/g) || []).length;
  return { chars, words };
}

export const fmtNum = (n) => nf.format(n);
export const plural = (n, one, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;

// ---------- dates ----------
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
export function fmtDate(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  const diff = (d.getTime() - Date.now()) / 1000;
  const a = Math.abs(diff);
  if (a < 45) return 'just now';
  if (a < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (a < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
export function fmtFull(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// ---------- downloads ----------
export function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, rel: 'noopener' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function slug(s) {
  return (s || 'untitled')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60)
    .toLowerCase() || 'untitled';
}

export const today = () => new Date().toISOString().slice(0, 10);
