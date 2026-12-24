// Cards, gift cards and passwords: the pure logic (no DOM). An item is a note with an extra `item` object in
// its encrypted payload; the note's title is the bank / store / site and its body holds free-form notes.
//   card: { type:'card', kind:'credit'|'debit', bank, network ('' = from the number), networkType, number,
//           name, expiry:'MM/YY', cvv, pin, billDay, dueDay: '1'…'31' (day of the month, credit cards only) }
//   login: { type:'login', username, password, url }
//   gift: { type:'gift', code, pin, amount, expiry:'YYYY-MM-DD', source, cost, paidBy, usedAt: epoch ms | 0,
//           log: [{ at: epoch ms, type:'used'|'unused', where? }] }
// Recognising them in free text is in parse.js.

import { isoDay } from './dates.js';

/**
 * What differs per type:
 *   fields   text fields and their maximum length
 *   clean    checks beyond plain text fields
 *   label    what to call it
 *   search   what search can find besides title, notes and tags: never a full number, code, CVV,
 *            PIN or password
 *   rows     every field as [label, value], for plain-text export
 */
const TYPES = {
  card: {
    fields: { bank: 60, network: 20, networkType: 30, number: 23, name: 60, expiry: 5, cvv: 4, pin: 12, billDay: 2, dueDay: 2 },
    clean: (out, raw) => {
      out.kind = raw.kind === 'debit' ? 'debit' : 'credit';
      out.number = digits(out.number).slice(0, 19);
      for (const k of ['billDay', 'dueDay']) if (out.kind === 'debit' || !(+out[k] >= 1 && +out[k] <= 31)) out[k] = '';
    },
    label: (it) => (it.kind === 'debit' ? 'Debit card' : 'Credit card'),
    search: (it) => [it.bank, cardNetwork(it), it.networkType, it.number.slice(-4), it.name],
    rows: (it) => [['Bank', it.bank], ['Network', cardNetwork(it)], ['Network type', it.networkType], ['Number', formatNumber(it.number)], ['Name', it.name], ['Expires', it.expiry], ['CVV', it.cvv], ['PIN', it.pin],
      ['Bill date', ordinal(it.billDay)], ['Due date', ordinal(it.dueDay)]],
  },
  gift: {
    fields: { code: 80, pin: 20, amount: 30, expiry: 10, source: 60, cost: 30, paidBy: 80 },
    clean: (out, raw) => {
      out.usedAt = Number.isFinite(raw.usedAt) && raw.usedAt > 0 ? raw.usedAt : 0;
      out.log = cleanLog(raw.log);
    },
    label: () => 'Gift card',
    search: (it) => [it.amount, it.source, it.paidBy, it.usedAt ? 'used' : '', usedWhere(it)],
    rows: (it) => [['Code', it.code], ['PIN', it.pin], ['Balance', it.amount], ['Expires', it.expiry], ['Source', it.source], ['Cost price', it.cost], ['Paid by', it.paidBy],
      ['Used', it.usedAt ? isoDay(new Date(it.usedAt)) : ''], ['Used for', usedWhere(it)]],
  },
  login: {
    fields: { username: 200, password: 500, url: 500 },
    clean: (out, raw) => { if (typeof raw.password === 'string') out.password = raw.password.slice(0, 500); }, // spaces count
    label: () => 'Password',
    search: (it) => [it.username, hostOf(it.url)],
    rows: (it) => [['Username', it.username], ['Password', it.password], ['Website', it.url]],
  },
};

/** Stored / entered data → a clean item with exactly the known fields, or null if it isn't one. */
export function cleanItem(raw) {
  if (!raw || !Object.hasOwn(TYPES, raw.type)) return null;
  const { fields, clean } = TYPES[raw.type];
  const out = { type: raw.type };
  for (const [k, max] of Object.entries(fields)) out[k] = typeof raw[k] === 'string' ? raw[k].trim().slice(0, max) : '';
  clean(out, raw);
  return out;
}

export const itemHasData = (item) => Object.keys(TYPES[item.type].fields).some((k) => item[k]);
export const itemLabel = (item) => TYPES[item.type].label(item);
export const itemSearchText = (item) => [itemLabel(item), ...TYPES[item.type].search(item)].filter(Boolean).join('\n');
export const itemRows = (item) => [['Type', itemLabel(item)], ...TYPES[item.type].rows(item)].filter(([, v]) => v);
/** A bank card as one line of text: "HDFC Bank 4111111111111111 12/39 737". */
export const cardText = ({ title, item }) => [item.bank || title.trim(), item.number, item.expiry, item.cvv].filter(Boolean).join(' ');
/** A bank card's name with its last 4 digits: "HDFC Bank Regalia •••• 1111". */
export function cardName({ title, item }) {
  const name = title.trim();
  const bank = name.toLowerCase().includes(item.bank.toLowerCase()) ? '' : item.bank;
  return [bank, name || (bank ? '' : itemLabel(item)), item.number && `•••• ${item.number.slice(-4)}`].filter(Boolean).join(' ');
}
/** A gift card as text to pass on: only what is needed to use it. */
export const giftText = ({ title, item }) => [['Brand', title.trim()], ['Code', item.code], ['PIN', item.pin], ['Balance', item.amount], ['Expiry', expiryText(item)]]
  .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
export const digits = (s) => String(s).replace(/\D/g, '');

// ---------- a gift card's history ----------
const cleanLog = (log) => (Array.isArray(log) ? log : [])
  .filter((e) => Number.isFinite(e?.at) && (e.type === 'used' || e.type === 'unused'))
  .slice(-50)
  .map((e) => ({ at: e.at, type: e.type, ...(typeof e.where === 'string' && e.where ? { where: e.where.slice(0, 120) } : {}) }));

const isCurrentUse = (item) => (e) => e.type === 'used' && e.at === item.usedAt;

/** The log, with the current use added if it's missing (marked by a version without a log). */
export const usageLog = (item) => (item.usedAt && !item.log.some(isCurrentUse(item)) ? [...item.log, { at: item.usedAt, type: 'used' }] : item.log);

export const usedWhere = (item) => (item.usedAt && item.log.find(isCurrentUse(item))?.where) || '';

export function markUsed(item, used, now = Date.now()) {
  return { ...item, usedAt: used ? now : 0, log: cleanLog([...usageLog(item), { at: now, type: used ? 'used' : 'unused' }]) };
}

export const setUsedWhere = (item, where) => ({ ...item, log: cleanLog(usageLog(item).map((e) => (isCurrentUse(item)(e) ? { ...e, where: where.trim() } : e))) });

// ---------- card numbers ----------
export function network(number) {
  const n = digits(number);
  if (/^4/.test(n)) return 'Visa';
  if (/^(5[1-5]|2(22[1-9]|2[3-9]|[3-6]|7[01]|720))/.test(n)) return 'Mastercard';
  if (/^3[47]/.test(n)) return 'Amex';
  if (/^(60|65|81|82|508)/.test(n)) return /^(6011|64[4-9])/.test(n) ? 'Discover' : 'RuPay';
  if (/^64[4-9]/.test(n)) return 'Discover';
  if (/^3(0[0-5]|[68])/.test(n)) return 'Diners';
  if (/^35/.test(n)) return 'JCB';
  if (/^(5[06789]|6)/.test(n)) return 'Maestro';
  return '';
}

export const NETWORKS = ['Visa', 'Mastercard', 'RuPay', 'Amex', 'Diners', 'Discover', 'JCB', 'Maestro', 'UnionPay'];
const NETWORK_TYPES = {
  Visa: ['Classic', 'Gold', 'Platinum', 'Signature', 'Infinite'],
  Mastercard: ['Standard', 'Gold', 'Titanium', 'Platinum', 'World', 'World Elite'],
  RuPay: ['Classic', 'Platinum', 'Select'],
  Amex: ['Green', 'Gold', 'Platinum', 'Centurion'],
};
const ALL_TYPES = [...new Set(Object.values(NETWORK_TYPES).flat())];
/** The types to choose from; every type while the network isn't known. */
export const networkTypes = (net) => (net ? NETWORK_TYPES[net] || ['Classic', 'Gold', 'Platinum'] : ALL_TYPES);
/** Whether a type belongs to other networks only (Visa has no "World Elite"). */
export const wrongType = (net, type) => ALL_TYPES.includes(type) && !networkTypes(net).includes(type);

/** The network that was picked, or else the one the number belongs to. */
export const cardNetwork = (item) => item.network || network(item.number);

/** "4111 1111 1111 1111" → "•••• •••• •••• 1111" */
export const maskNumber = (number) => formatNumber(number).replace(digits(number).length > 8 ? /\d(?=(?:\D*\d){4})/g : /\d/g, '•');

/** 4111111111111111 → "4111 1111 1111 1111" (Amex and Diners: 4-6-5). */
export function formatNumber(number) {
  const n = digits(number).slice(0, 19);
  if (/^3[0478]/.test(n) || /^36/.test(n)) return [n.slice(0, 4), n.slice(4, 10), n.slice(10)].filter(Boolean).join(' ');
  return n.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** Last 4 characters visible, the rest as dots (short values are fully hidden). */
export function maskTail(value) {
  const v = String(value);
  return v.length > 8 ? `•••• ${v.replace(/[\s-]/g, '').slice(-4)}` : '••••';
}

/** The check digit every real card number has: catches typos. */
export function luhnOk(number) {
  const n = digits(number);
  if (n.length < 12) return false;
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = +n[n.length - 1 - i];
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

// ---------- expiry ----------
/** End of the item's last valid day, or null. */
export function expiryDate(item) {
  let m;
  if (!item.expiry) return null;
  if (item.type === 'card') {
    if (!(m = item.expiry.match(/^(0[1-9]|1[0-2])\/(\d\d)$/))) return null;
    return new Date(2000 + +m[2], +m[1], 0, 23, 59, 59);
  }
  if (!(m = item.expiry.match(/^(\d{4})-(\d\d)-(\d\d)$/))) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59);
}

/** '' | 'soon' (within 30 days) | 'expired' */
export function expiryState(item, now = Date.now()) {
  const d = expiryDate(item);
  if (!d) return '';
  if (+d < now) return 'expired';
  return +d - now < 30 * 86_400_000 ? 'soon' : '';
}

export function expiryText(item) {
  if (item.type === 'card') return item.expiry;
  const d = expiryDate(item);
  return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

/** Day of the month: 5 → "5th", '' → '' */
export const ordinal = (d) => (d ? `${d}${(d > 10 && d < 14) ? 'th' : ['th', 'st', 'nd', 'rd'][d % 10] || 'th'}` : '');

// ---------- passwords ----------
/** What was typed as the website → a full address ("github.com" → "https://github.com"), or ''. */
export const fullUrl = (url) => (!url ? '' : /^https?:\/\//i.test(url) ? url : `https://${url}`);

export function hostOf(url) {
  try { return new URL(fullUrl(url)).hostname.replace(/^www\./, ''); } catch { return url || ''; }
}

const SETS = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%&*+-=?']; // no look-alikes (l I 1 O 0)

/** A random password with every kind of character (20 characters ≈ 120 bits). */
export function generatePassword(length = 20) {
  const pick = (n) => { // unbiased random integer below n
    const limit = 256 - (256 % n);
    for (;;) { const [x] = crypto.getRandomValues(new Uint8Array(1)); if (x < limit) return x % n; }
  };
  const all = SETS.join('');
  for (;;) {
    const pw = Array.from({ length }, () => all[pick(all.length)]).join('');
    if (SETS.every((set) => [...set].some((c) => pw.includes(c)))) return pw;
  }
}

// ---------- suggestions while typing ----------
export const BANK_NAMES = ['HDFC Bank', 'ICICI Bank', 'SBI', 'Axis Bank', 'Kotak', 'IndusInd Bank', 'Yes Bank', 'IDFC First Bank', 'RBL Bank', 'Federal Bank', 'AU Bank', 'Bank of Baroda', 'PNB', 'Canara Bank', 'Union Bank', 'HSBC', 'Standard Chartered', 'American Express', 'OneCard'];
export const SOURCE_NAMES = ['CRED', 'HDFC SmartBuy', 'GyFTR', 'Amazon', 'Flipkart', 'Paytm', 'PhonePe', 'Park+', 'magicpin', 'Gift'];
