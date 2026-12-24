// Vault Notes — Shared app state: services, preferences, runtime state and the session undo history.

import { NoteHistory } from '../history.js';

export const ALLOW_SIGNUP = import.meta.env.VITE_ALLOW_SIGNUP !== 'false';
export const SCREENS = ['loading', 'error', 'action', 'auth', 'verify', 'vault', 'app'];
export const MAX_CT = 880_000; // keep under the 900 KB rule limit

export let auth, db;
export let search = null; // search controller (see search.js)

// ---------- preferences (UI only — never note data) ----------
export const prefs = (() => {
  const d = { layout: 'grid', autolock: 5 };
  try { return { ...d, ...JSON.parse(localStorage.getItem('vn-prefs') || '{}') }; } catch { return d; }
})();
// Only UI toggles are stored — never search terms or note data.
export const savePrefs = () => { try { localStorage.setItem('vn-prefs', JSON.stringify({ layout: prefs.layout, autolock: prefs.autolock, search: prefs.search })); } catch { /* ignore */ } };

// ---------- state ----------
export const S = {
  user: null,
  vault: null,       // vault record (salt, iter, wrapped key)
  key: null,         // non-extractable AES-GCM CryptoKey (only while unlocked)
  epoch: 0,          // bumps on lock; stale async work checks it
  notes: new Map(),  // id -> {id,title,body,pinned,createdAt,updatedAt,broken?}
  currentId: null,
  dirty: false,
  saveTimer: null,
  saveChain: Promise.resolve(),
  writes: new Map(),    // note id -> writes and deletes the server hasn't confirmed yet
  encrypting: 0,        // changes not handed to Firestore yet (closing the page now would lose them)
  unsub: null,
  snapQueue: Promise.resolve(),
  lastActivity: Date.now(),
  idleTimer: null,
  failedUnlocks: 0,
  pendingAuthMsg: null, // message to show on the sign-in screen after a forced sign-out
  inAction: false,      // an email-link screen (verify / reset) is showing
  autoBio: false,       // prompt for fingerprint as soon as the unlock screen appears
  locking: false,       // a lock() is in progress (guards against double-locking)
  listRaf: 0,
  listTimer: null,
  mode: 'view',         // open note: 'view' (rendered) or 'edit'
  openSnapshot: null,   // content when the note was opened (for Undo)
  discreteNext: false,  // next recorded edit is its own undo step (toolbar, checkbox…)
  metaRaf: 0,
  metaTimer: null,
  clickTimer: null,     // pending single-click (waits to see if it becomes a double-click)
  selected: new Set(),  // ids of notes selected on the home page (multi-select)
  selAnchor: null,      // last toggled note (Shift+click selects the range from here)
  filter: 'all',        // home page: 'all' | 'note' | 'card' | 'gift' | 'login'
  shared: null,         // {title, text, image} from another app, waiting to be saved (memory only)
  handed: null,         // {ids, left}: gift cards just copied, to ask about on return
  shownIds: [],         // ids on the home page, in display order
  lpUntil: 0,           // a long-press just selected a note: ignore the click that follows
};

// Undo/redo per note for this unlocked session — memory only, wiped on lock.
export const noteHistory = new NoteHistory();

/** Called once at boot. */
export function setServices(services) { ({ auth, db } = services); }
export function setSearch(controller) { search = controller; }

