// Per-note undo/redo for the current unlocked session.
//
// Kept in memory only: never written to localStorage (that would store old note
// versions in plain text) and never sent to Firebase. Cleared on lock.
//
// A "state" is { title, body, caret }. Typing is grouped into steps: a new step
// starts after IDLE_MS without changes, after MAX_GROUP_MS of continuous typing,
// or when the change is marked as discrete (toolbar, checkbox, remote update…).

const IDLE_MS = 1000;
const MAX_GROUP_MS = 4000;
const LIMIT = 300; // steps kept per note

const same = (a, b) => a.title === b.title && a.body === b.body;

export class NoteHistory {
  constructor() {
    this.notes = new Map(); // id -> { stack, i, last, groupStart, typing }
  }

  /** Start (or resume) history for a note; records the note's current state if it changed meanwhile. */
  open(id, state) {
    const h = this.notes.get(id);
    if (!h) {
      this.notes.set(id, { stack: [state], i: 0, last: 0, groupStart: 0, typing: false });
    } else if (!same(h.stack[h.i], state)) {
      this.record(id, state, { discrete: true });
    }
  }

  /**
   * Record the state after a change.
   * @param {{discrete?: boolean}} opts discrete = always its own undo step
   */
  record(id, state, { discrete = false } = {}) {
    const h = this.notes.get(id);
    if (!h) return this.open(id, state);
    const top = h.stack[h.i];
    if (same(top, state)) { top.caret = state.caret; return; }
    const now = Date.now();
    h.stack.length = h.i + 1; // a new change drops the redo branch
    const coalesce = !discrete && h.typing && h.i > 0
      && now - h.last < IDLE_MS && now - h.groupStart < MAX_GROUP_MS;
    if (coalesce) {
      h.stack[h.i] = state;
    } else {
      h.stack.push(state);
      h.i++;
      h.groupStart = now;
      if (h.stack.length > LIMIT) { h.stack.shift(); h.i--; }
    }
    h.last = now;
    h.typing = !discrete;
  }

  undo(id) { return this.#move(id, -1); }
  redo(id) { return this.#move(id, 1); }

  #move(id, delta) {
    const h = this.notes.get(id);
    if (!h) return null;
    const j = h.i + delta;
    if (j < 0 || j >= h.stack.length) return null;
    h.i = j;
    h.typing = false; // the next keystroke starts a fresh step
    return h.stack[j];
  }

  canUndo(id) { const h = this.notes.get(id); return !!h && h.i > 0; }
  canRedo(id) { const h = this.notes.get(id); return !!h && h.i < h.stack.length - 1; }

  /** Forget everything (on lock). */
  clear() { this.notes.clear(); }
}
