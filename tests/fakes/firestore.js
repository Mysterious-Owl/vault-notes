// Test-only in-memory stand-in for firebase/firestore (just what the app uses).
const store = new Map(); // path -> data
window.__store = store;  // inspected by the test script
const subs = new Map();  // collection path -> Set<fn>
let auto = 0;

const TS = '__serverTimestamp__';
const stamp = () => { const d = new Date(); return { toDate: () => d }; };
const resolveTs = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v === TS ? stamp() : v]));
const parentOf = (path) => path.split('/').slice(0, -1).join('/');

// "Offline access": a persistent cache survives reloads (stands in for IndexedDB).
let persist = false;
const ser = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v && typeof v.toDate === 'function' ? { __ts: +v.toDate() } : v]));
const deser = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v && v.__ts ? (() => { const t = new Date(v.__ts); return { toDate: () => t }; })() : v]));
function save() { if (persist) localStorage.setItem('__fakefs', JSON.stringify([...store].map(([p, d]) => [p, ser(d)]))); }
export function initializeFirestore(app, opts) {
  persist = !!opts?.localCache?.persistent;
  window.__fsPersistent = persist;
  if (persist) for (const [p, d] of JSON.parse(localStorage.getItem('__fakefs') || '[]')) store.set(p, deser(d));
  return {};
}
export function memoryLocalCache() { return {}; }
export function persistentLocalCache() { return { persistent: true }; }
export function persistentMultipleTabManager() { return {}; }
export async function terminate() {}
export async function clearIndexedDbPersistence() { localStorage.removeItem('__fakefs'); window.__fsCleared = true; }
export async function waitForPendingWrites() {}
export async function getDocFromCache(ref) { return getDoc(ref); }
export const serverTimestamp = () => TS;
export const orderBy = () => null;
export const query = (col) => col;

export function collection(db, ...segs) { return { kind: 'col', path: segs.join('/') }; }
export function doc(a, ...segs) {
  if (a && a.kind === 'col') {
    const id = segs[0] || `auto${(++auto).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return { kind: 'doc', path: `${a.path}/${id}`, id };
  }
  const path = segs.join('/');
  return { kind: 'doc', path, id: segs[segs.length - 1] };
}

const snapDoc = (path, data) => ({
  id: path.split('/').pop(),
  data: () => ({ ...data }),
  exists: () => data !== undefined,
  metadata: { hasPendingWrites: false },
});

function emit(colPath, type, path) {
  const fns = subs.get(colPath);
  if (!fns) return;
  const change = { type, doc: snapDoc(path, store.get(path)) };
  setTimeout(() => { for (const fn of fns) fn({ docChanges: () => [change] }); }, 5);
}

// window.__hang = true: the server stops confirming writes (as when offline)
const delay = () => new Promise((r) => { if (!window.__hang) setTimeout(r, 20); });
// a change made on another device
window.__remote = (path, data) => { store.set(path, resolveTs({ ...data, createdAt: TS, updatedAt: TS })); emit(parentOf(path), 'modified', path); };

export async function getDoc(ref) { await delay(); return snapDoc(ref.path, store.get(ref.path)); }
export async function getDocs(col) {
  await delay();
  const docs = [...store.entries()].filter(([p]) => parentOf(p) === col.path).map(([p, d]) => snapDoc(p, d));
  return { docs };
}
export async function setDoc(ref, data) {
  const existed = store.has(ref.path);
  store.set(ref.path, resolveTs(data));
  save();
  emit(parentOf(ref.path), existed ? 'modified' : 'added', ref.path);
  await delay();
}
export async function updateDoc(ref, data) {
  if (!store.has(ref.path)) throw Object.assign(new Error('not-found'), { code: 'not-found' });
  store.set(ref.path, { ...store.get(ref.path), ...resolveTs(data) });
  save();
  emit(parentOf(ref.path), 'modified', ref.path);
  await delay();
}
export async function deleteDoc(ref) {
  const data = store.get(ref.path);
  store.delete(ref.path);
  save();
  if (data) {
    const fns = subs.get(parentOf(ref.path));
    const change = { type: 'removed', doc: snapDoc(ref.path, data) };
    setTimeout(() => { for (const fn of fns || []) fn({ docChanges: () => [change] }); }, 5);
  }
  await delay();
}
export function onSnapshot(q, next) {
  const set = subs.get(q.path) || new Set();
  subs.set(q.path, set);
  set.add(next);
  const initial = [...store.entries()].filter(([p]) => parentOf(p) === q.path).map(([p, d]) => ({ type: 'added', doc: snapDoc(p, d) }));
  setTimeout(() => next({ docChanges: () => initial }), 5);
  return () => set.delete(next);
}
