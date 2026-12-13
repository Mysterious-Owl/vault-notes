// Runs searches off the main thread, so a catastrophically backtracking regex
// (e.g. (a+)+$) can be stopped by terminating the worker instead of freezing the app.
import { findHits } from './searchcore.js';

const TITLE_CAP = 200;
const BODY_CAP = 2000;
const TOTAL_CAP = 20000;

// Tell the page we're loaded: search time limits only start counting after this.
self.postMessage({ ready: true });

self.onmessage = (e) => {
  const { seq, source, flags, notes } = e.data;
  let re;
  try {
    re = new RegExp(source, flags);
  } catch (err) {
    self.postMessage({ seq, error: String(err.message || err) });
    return;
  }
  const results = [];
  let total = 0;
  let truncated = false;
  for (const n of notes) {
    const t = findHits(re, n.title, TITLE_CAP);
    const b = findHits(re, n.body, BODY_CAP);
    const g = n.tags ? findHits(re, n.tags, TITLE_CAP) : []; // tags, one per line
    if (t.length === TITLE_CAP || b.length === BODY_CAP) truncated = true;
    if (t.length || b.length || g.length) {
      results.push({ id: n.id, t, b, g });
      total += t.length + b.length + g.length;
      if (total >= TOTAL_CAP) { truncated = true; break; }
    }
  }
  self.postMessage({ seq, results, total, truncated });
};
