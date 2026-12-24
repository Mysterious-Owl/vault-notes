// Runs searches off the main thread, so a catastrophically backtracking regex
// (e.g. (a+)+$) can be stopped by terminating the worker instead of freezing the app.
import { searchNotes } from './searchcore.js';

// Tell the page we're loaded: search time limits only start counting after this.
self.postMessage({ ready: true });

self.onmessage = (e) => {
  const { seq, ...query } = e.data;
  try {
    self.postMessage({ seq, ...searchNotes(query) });
  } catch (err) { // invalid regex
    self.postMessage({ seq, error: String(err.message || err) });
  }
};
