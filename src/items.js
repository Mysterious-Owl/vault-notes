// Cards, gift cards and passwords: the pure logic (no DOM). An item is a note with an extra `item` object in
// its encrypted payload; the note's title is the bank / store / site and its body holds free-form notes.
//   card: { type:'card', kind:'credit'|'debit', bank, network ('' = from the number), networkType, number,
//           name, expiry:'MM/YY', cvv, pin, billDay, dueDay: '1'…'31' (day of the month, credit cards only) }
//   login: { type:'login', username, password, url }
//   gift: { type:'gift', code, pin, amount, expiry:'YYYY-MM-DD', usedAt: epoch ms | 0 }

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
    fields: { code: 80, pin: 20, amount: 30, expiry: 10 },
    clean: (out, raw) => { out.usedAt = Number.isFinite(raw.usedAt) && raw.usedAt > 0 ? raw.usedAt : 0; },
    label: () => 'Gift card',
    search: (it) => [it.amount, it.usedAt ? 'used' : ''],
    rows: (it) => [['Code', it.code], ['PIN', it.pin], ['Balance', it.amount], ['Expires', it.expiry], ['Used', it.usedAt ? isoDay(new Date(it.usedAt)) : '']],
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
export const digits = (s) => String(s).replace(/\D/g, '');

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

// ---------- free text (shared, or a note) → suggested item ----------
export const BANK_NAMES = ['HDFC Bank', 'ICICI Bank', 'SBI', 'Axis Bank', 'Kotak', 'IndusInd Bank', 'Yes Bank', 'IDFC First Bank', 'RBL Bank', 'Federal Bank', 'AU Bank', 'Bank of Baroda', 'PNB', 'Canara Bank', 'Union Bank', 'HSBC', 'Standard Chartered', 'American Express', 'OneCard'];
const BANKS = /\b(HDFC|ICICI|SBI|Axis|Kotak|IndusInd|Yes Bank|IDFC(?: First)?|RBL|Federal|AU Bank|BOB|PNB|Canara|HSBC|Citi(?:bank)?|Standard Chartered|American Express|Amex|Chase|Capital One|Barclays|Revolut|Wise|OneCard)\b/i;
const STORES = /\b(Amazon(?: Pay)?|Flipkart|Myntra|Ajio|Nykaa|Swiggy|Zomato|BigBasket|Blinkit|Uber|Ola|MakeMyTrip|BookMyShow|Croma|Decathlon|IKEA|Lifestyle|Shoppers Stop|Westside|Pantaloons|Tanishq|Starbucks|Domino'?s|Google Play|Apple|Netflix|Spotify|Steam|PlayStation|Xbox|Walmart|Target|eBay|Best Buy|Nike|Adidas|H&M|Zara|Sephora|Airbnb)\b/i;
const GIFT = /gift\s*-?\s*(card|voucher)|e-?\s?gift|voucher|coupon|redeem/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function findDate(text) {
  const at = text.search(/\b(valid|expir|exp\b|use by|before)/i);
  if (at < 0) return '';
  const s = text.slice(at, at + 70);
  const iso = (y, m, d) => {
    const dt = new Date(+y, +m - 1, +d);
    return dt.getMonth() === +m - 1 && dt.getDate() === +d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
  };
  let m;
  if ((m = s.match(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/))) return iso(m[1], m[2], m[3]);
  if ((m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d)\b/))) {
    const monthFirst = +m[2] > 12 || (+m[1] <= 12 && globalThis.navigator?.language === 'en-US');
    return monthFirst ? iso(m[3], m[1], m[2]) : iso(m[3], m[2], m[1]);
  }
  const month = (x) => MONTHS.indexOf(x.slice(0, 3).toLowerCase()) + 1;
  if ((m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})[\s,-]+(20\d\d)\b/i)) && month(m[2])) return iso(m[3], month(m[2]), m[1]);
  if ((m = s.match(/\b([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b/i)) && month(m[1])) return iso(m[3], month(m[1]), m[2]);
  return '';
}

function findCode(text) {
  // "Code: ABCD-1234", "voucher no. 6006 4912 …": the first labelled value that looks like a code
  const labelled = /\b(?:code|number|no\.?|voucher|card|id)(?=\s*(?:is\b)?\s*[:#=-]?\s*((?:\d{4}[ -]){2,}\d{1,7}|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*))/gi;
  for (const m of text.matchAll(labelled)) if (m[1].length >= 5 && /\d/.test(m[1])) return m[1];
  for (const m of text.matchAll(/\b(?:code|voucher)\s*(?:is\b)?\s*[:#=]\s*([A-Z]{5,})\b/g)) return m[1];
  // otherwise a long mix of capitals and digits
  for (const [t] of text.matchAll(/\b[A-Z0-9]{3,}(?:-[A-Z0-9]{3,})*\b/g)) if (t.length >= 8 && /\d/.test(t) && /[A-Z]/.test(t)) return t;
  return '';
}

/**
 * Text shared from another app → what it looks like and the fields found in it.
 * `body` is the text with the secret values taken out (they are in the fields).
 */
export function parseShared(text) {
  const full = String(text);
  const src = full.replace(/\|\||\*\*|`/g, ' '); // look through the app's own ||secret||, **bold** and `code`
  const cards = [...src.matchAll(/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g)].map((m) => m[0]).filter((x) => luhnOk(x) && network(x));
  const pin = src.match(/\bpin\b\s*(?:is\b|no\.?|number)?\s*[:#=-]?\s*(\d{3,8})\b/i)?.[1] || '';
  // whole values only, and never inside a link (a redeem link must keep working)
  const hide = (values) => full.split(/(https?:\/\/\S+)/).map((part, i) => (i % 2 ? part
    : values.filter(Boolean).reduce((s, raw) => { const v = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return s.replace(new RegExp(`(?<![\\w-])(?:\\|\\|\\s*${v}\\s*\\|\\||${v})(?![\\w-])`, 'g'), '••••'); }, part))).join('');

  // Passwords can hold any character, so they are read from the original text (||…|| and `…` unwrapped).
  const after = (label) => {
    const m = full.match(new RegExp(`\\b(?:${label})\\s*[:=]\\**[^\\S\\n]*(?:\\|\\|([^|\\n]+?)\\|\\||\`([^\`\\n]+)\`|(\\S+))`, 'i'));
    return m ? m[1] ?? m[2] ?? m[3] : '';
  };
  const password = after('password|passwd|pwd|pass');
  const url = src.match(/https?:\/\/[^\s<>()]+/)?.[0] || '';

  const amount = src.match(/(?:₹|\brs\.?|\binr\b|\busd\b|\$|€|£)\s*\d[\d,]*(?:\.\d{1,2})?/i)?.[0] || '';
  const code = findCode(src);
  const cvv = src.match(/\b(?:cvv2?|cvc2?|csc)\b\D{0,5}(\d{3,4})\b/i)?.[1] || '';
  const exp = src.match(/(?<![\d/-])(0[1-9]|1[0-2])\s?[/-]\s?(?:20)?(\d\d)(?![\d/-])/);
  const giftBody = hide([code, pin]);
  const cardBody = hide([cards[0], cvv, pin]);
  return {
    suggest: GIFT.test(src) ? 'gift' : password ? 'login' : cards.length ? 'card' : 'note',
    login: {
      title: hostOf(url),
      body: hide([password]),
      item: cleanItem({ type: 'login', username: after('user\\s?name|user\\s?id|user|login(?:\\s?id)?|e-?mail'), password, url }),
    },
    gift: {
      title: src.match(STORES)?.[0] || '',
      body: giftBody,
      item: cleanItem({ type: 'gift', code, pin, amount: amount.replace(/^(rs\.?|inr)\s*/i, '₹').replace(/\s+/g, ' '), expiry: findDate(src) }),
    },
    card: {
      title: '',
      body: cardBody,
      item: cleanItem({
        type: 'card', bank: src.match(BANKS)?.[0] || '', kind: /\bdebit\b/i.test(src) ? 'debit' : 'credit', number: cards[0] || '', cvv, pin,
        expiry: exp ? `${exp[1]}/${exp[2]}` : '',
        name: src.match(/\bname(?: on card)?\s*[:=-]\s*([A-Za-z][A-Za-z .]{2,40})/i)?.[1] || '',
      }),
    },
  };
}

/**
 * An existing note → prefill for the card form: { suggest, card, gift, login }, each { title, body, item }.
 * The note's own title is kept (with any secret in it taken out, as titles show on the home page).
 */
export function parseNote({ title, body }) {
  const p = parseShared(`${title}\n${body}`);
  const split = (x) => {
    const at = x.body.indexOf('\n');
    return { ...x, title: x.body.slice(0, at).trim() || x.title, body: x.body.slice(at + 1) };
  };
  return { suggest: p.suggest === 'note' ? 'card' : p.suggest, card: split(p.card), gift: split(p.gift), login: split(p.login) };
}
