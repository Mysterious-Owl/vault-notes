// Vault Notes — Markdown editing helpers: toolbar actions, list continuation, text insertion with native undo.

import { $ } from '../util.js';
import { S } from './state.js';

// ---------- markdown toolbar ----------
export function insertText(ta, text) {
  ta.focus();
  if (!text && ta.selectionStart === ta.selectionEnd) return;
  // execCommand keeps the browser's undo stack intact. An empty insertText is
  // unreliable in Chrome (it can move the caret to the start), so delete instead.
  const ok = document.execCommand && (text
    ? document.execCommand('insertText', false, text)
    : document.execCommand('delete', false));
  if (!ok) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

export function wrap(before, after = before, placeholder = 'text') {
  const ta = $('#note-body');
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e);
  // toggle off if already wrapped
  if (sel && value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after) {
    ta.setSelectionRange(s - before.length, e + after.length);
    insertText(ta, sel);
    ta.setSelectionRange(s - before.length, e - before.length);
    return;
  }
  const inner = sel || placeholder;
  ta.setSelectionRange(s, e);
  insertText(ta, before + inner + after);
  ta.setSelectionRange(s + before.length, s + before.length + inner.length);
}

export function prefixLines(prefix, numbered = false) {
  const ta = $('#note-body');
  const { value } = ta;
  const s = value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  let e = value.indexOf('\n', ta.selectionEnd);
  if (e === -1) e = value.length;
  const lines = value.slice(s, e).split('\n');
  const re = numbered ? /^\d+\.\s/ : new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const allHave = lines.every((l) => re.test(l));
  const out = lines.map((l, i) => allHave ? l.replace(re, '') : (numbered ? `${i + 1}. ` : prefix) + l).join('\n');
  ta.setSelectionRange(s, e);
  insertText(ta, out);
  ta.setSelectionRange(s, s + out.length);
}

export function applyMd(kind) {
  if (S.mode !== 'edit') return;
  const ta = $('#note-body');
  S.discreteNext = true; // formatting is its own undo step
  switch (kind) {
    case 'bold': return wrap('**');
    case 'italic': return wrap('*');
    case 'strike': return wrap('~~');
    case 'secret': return wrap('||', '||', 'secret');
    case 'code': {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      return sel.includes('\n') ? wrap('```\n', '\n```', 'code') : wrap('`', '`', 'code');
    }
    case 'link': {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      if (/^https?:\/\/\S+$/.test(sel)) return wrap('[', `](${sel})`, 'link');
      const s = ta.selectionStart;
      const label = sel || 'link text';
      insertText(ta, `[${label}](https://)`);
      ta.setSelectionRange(s + label.length + 3, s + label.length + 11);
      return;
    }
    case 'heading': return prefixLines('## ');
    case 'ul': return prefixLines('- ');
    case 'ol': return prefixLines('', true);
    case 'task': return prefixLines('- [ ] ');
    case 'quote': return prefixLines('> ');
    case 'hr': {
      const before = ta.value.slice(0, ta.selectionStart);
      return insertText(ta, `${before && !before.endsWith('\n') ? '\n' : ''}\n---\n\n`);
    }
  }
}

// Continue lists when pressing Enter
export function handleListEnter(e) {
  const ta = e.currentTarget;
  if (ta.selectionStart !== ta.selectionEnd) return;
  const pos = ta.selectionStart;
  const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
  const line = ta.value.slice(lineStart, pos);
  const m = line.match(/^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)\. |> )(.*)$/);
  if (!m) return;
  e.preventDefault();
  if (!m[4].trim()) {
    // Enter on an empty item ends the list: remove the marker, keep the (now empty) line
    ta.setSelectionRange(lineStart, pos);
    insertText(ta, '');
    return;
  }
  let marker = m[2];
  if (m[3]) marker = `${parseInt(m[3], 10) + 1}. `;
  else if (/\[[ xX]\]/.test(marker)) marker = marker.replace(/\[[ xX]\]/, '[ ]');
  insertText(ta, `\n${m[1]}${marker}`);
}

