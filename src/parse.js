// Free text (pasted, shared, or an existing note) → the card, gift card or password in it (no DOM).
//
// parseShared() makes a best guess for each type; pieces() cuts the text into parts to tap, for
// putting right what it got wrong; asField() turns a tapped part into a field's value.

import { cleanItem, digits, hostOf, luhnOk, network, networkTypes } from './items.js';

const BANKS = /\b(HDFC|ICICI|SBI|Axis|Kotak|IndusInd|Yes Bank|IDFC(?: First)?|RBL|Federal|AU Bank|BOB|PNB|Canara|HSBC|Citi(?:bank)?|Standard Chartered|American Express|Amex|Chase|Capital One|Barclays|Revolut|Wise|OneCard)\b/i;
const STORES = /\b(Amazon(?: Pay| Shopping)?|Flipkart|Myntra|Ajio|Nykaa|Swiggy|Zomato|Big ?Basket|Blinkit|Zepto|JioMart|Uber|Ola|Rapido|Make ?My ?Trip|MMT|Goibibo|Cleartrip|Yatra|EaseMyTrip|BookMyShow|PVR|INOX|Croma|Reliance (?:Digital|Trends|Smart)|Tata (?:Cliq|Neu)|Decathlon|IKEA|Lifestyle|Shoppers Stop|Westside|Pantaloons|Tanishq|Titan|Lenskart|FirstCry|Meesho|Pepperfry|Starbucks|Domino'?s|Pizza Hut|KFC|McDonald'?s|Google Play|Apple|Netflix|Spotify|Steam|PlayStation|Xbox|Walmart|Target|eBay|Best Buy|Nike|Adidas|Puma|H&M|Zara|Sephora|Airbnb)\b/i;
const STORE_NAMES = { mmt: 'MakeMyTrip', makemytrip: 'MakeMyTrip', bigbasket: 'BigBasket' };
const SOURCES = [/\bCRED\b/, /\b(?:HDFC )?SmartBuy\b/i, /\bGyFTR\b/i, /\bPark\+/i, /\bmagicpin\b/i, /\bPhonePe\b/i, /\bPaytm\b/i, /\bWoohoo\b/i, /\bZingoy\b/i];
const GIFT = /gift\s*-?\s*(card|voucher)|e-?\s?gift|voucher|coupon|redeem/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LINK = /https?:\/\/[^\s<>()]+/;

// ---------- dates and amounts ----------
/** The date in `s` as { value: 'YYYY-MM-DD', raw }, or null. */
function readDate(s) {
  const iso = (raw, y, m, d) => {
    const year = +y < 100 ? 2000 + +y : +y;
    const dt = new Date(year, +m - 1, +d);
    return dt.getMonth() === +m - 1 && dt.getDate() === +d
      ? { raw, value: `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` } : null;
  };
  const month = (x) => MONTHS.indexOf(x.slice(0, 3).toLowerCase()) + 1;
  let m;
  if ((m = s.match(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/))) return iso(m[0], m[1], m[2], m[3]);
  if ((m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d|\d\d)\b/))) {
    const monthFirst = +m[2] > 12 || (+m[1] <= 12 && globalThis.navigator?.language === 'en-US');
    return monthFirst ? iso(m[0], m[3], m[1], m[2]) : iso(m[0], m[3], m[2], m[1]);
  }
  if ((m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})[\s,'-]+(20\d\d|\d\d)\b/i)) && month(m[2])) return iso(m[0], m[3], month(m[2]), m[1]);
  if ((m = s.match(/\b([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b/i)) && month(m[1])) return iso(m[0], m[3], month(m[1]), m[2]);
  return null;
}

function findDate(text) {
  const at = text.search(/\b(valid|expir|exp\b|use by|before)/i);
  return at < 0 ? null : readDate(text.slice(at, at + 70));
}

const tidyAmount = (s) => s.trim().replace(/^(rs\.?|inr)\s*/i, '₹').replace(/\s+/g, ' ');

// ---------- bank cards ----------
const USUAL_LENGTH = { Amex: 15, Diners: 14 };
const isCard = (d) => { const net = network(d); return !!net && d.length === (USUAL_LENGTH[net] || 16) && luhnOk(d); };

/**
 * The first real card number: { value, raw, end }. It may be split by spaces, dashes or a line break,
 * or run straight into the expiry and CVV; the check digit tells where it ends.
 */
function findCard(src) {
  const runs = [...src.matchAll(/\d+/g)].map((m) => ({ at: m.index, end: m.index + m[0].length, d: m[0] }));
  for (let i = 0; i < runs.length; i++) {
    let d = '';
    for (let j = i; j < runs.length && d.length < 16; j++) {
      if (j > i && (!/^[ \t]*[-\r\n ]{1,2}[ \t]*$/.test(src.slice(runs[j - 1].end, runs[j].at)) || runs[j].d.length < 3)) break;
      d += runs[j].d;
      if (isCard(d)) return { value: d, raw: src.slice(runs[i].at, runs[j].end), end: runs[j].end };
    }
    const glued = runs[i].d.length >= 18 && [16, 15].map((n) => runs[i].d.slice(0, n)).find(isCard);
    if (glued) return { value: glued, raw: glued, end: runs[i].at + glued.length };
  }
  for (const m of src.matchAll(/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g)) { // unusual lengths, on one line
    if (luhnOk(m[0]) && network(m[0])) return { value: digits(m[0]), raw: m[0], end: m.index + m[0].length };
  }
  return null;
}

const GAP = '[^\\dA-Za-z]{0,6}';
const EXP_WORDS = `^${GAP}(?:(?:exp\\w*|valid\\w*|thru|till|upto|date)${GAP})*`;

/** Expiry and CVV: with a label anywhere, or simply following the number. */
function cardExtras(src, card) {
  const year = (yy) => +yy >= 15 && +yy <= 70;
  const rest = card ? src.slice(card.end) : '';
  let exp = null; // { value, raw, end, cvv } (end: position in `rest`, or -1; cvv: stuck to the expiry, "12/39737")
  let m = [...src.matchAll(/(?<![\d/-])(0?[1-9]|1[0-2])\s?[/-]\s?(?:20)?(\d\d)(\d{3,4})?(?![\d/-])/g)].find((x) => year(x[2]));
  if (m) exp = { value: `${m[1].padStart(2, '0')}/${m[2]}`, raw: m[3] ? m[0].slice(0, -m[3].length) : m[0], end: card ? m.index + m[0].length - (m[3] || '').length - card.end : -1, cvv: m[3] };
  else if ((m = rest.match(new RegExp(`${EXP_WORDS}((0[1-9]|1[0-2])(?:\\s*[|.,\\s]\\s*)?(?:20)?(\\d\\d))(?=\\D|$|\\d{3,4}(?!\\d))`, 'i'))) && year(m[3])) {
    exp = { value: `${m[2]}/${m[3]}`, raw: m[1], end: m[0].length };
  }
  const cvv = src.match(/\b(?:cvv2?|cvc2?|csc)\b\D{0,5}(\d{3,4})\b/i)?.[1] || exp?.cvv
    || (exp?.end > 0 && rest.slice(exp.end).match(new RegExp(`^${GAP}(\\d{3,4})(?![\\d,/-])`))?.[1])
    || (exp && rest.match(new RegExp(`^${GAP}(\\d{3})(?![\\d,/-])`))?.[1])
    || rest.match(/^[ \t]*(\d{3})[ \t]*$/m)?.[1] || '';
  return { exp, cvv };
}

const NOT_NAMES = /\b(BANK|CARD|CREDIT|DEBIT|VISA|MASTERCARD|RUPAY|AMEX|EXPRESS|VALID|THRU|FROM|MONTH|YEAR|CVV|PIN|PLATINUM|SIGNATURE|INFINITE|WORLD|MEMBER|SINCE|GOLD|CLASSIC|INDIA|GIFT|VOUCHER|CODE)\b/;
function findName(src, bank) {
  const labelled = src.match(/\bname(?: on card)?\s*[:=-]\s*([A-Za-z][A-Za-z .]{2,40})/i)?.[1];
  if (labelled) return labelled;
  // printed on its own line in capitals, as on the card
  const line = [...src.matchAll(/^[ \t]*([A-Z]+(?: [A-Z.]+){1,3})[ \t]*$/gm)].find((m) => !NOT_NAMES.test(m[1]) && !(bank && m[1].includes(bank.toUpperCase())));
  return line ? line[1] : '';
}

// ---------- gift cards ----------
const OTHER_NUMBERS = /(order|txn|transaction|ref\w*|mobile|phone|contact|invoice|booking|customer|tracking|upi|account|a\/c)\s*$/i;

function findCode(text) {
  // "Code: ABCD-1234", "voucher no. 6006 4912 …": the first labelled value that looks like a code
  const labelled = /\b(?:code|number|no\.?|voucher|card|id)(?=\s*(?:is\b)?\s*[:#=-]?\s*((?:\d{4}[ \n-]{1,2}){3}\d{4}(?!\d)|(?:\d{4}[ -]){2,}\d{1,7}|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*))/gi;
  for (const m of text.matchAll(labelled)) {
    if (m[1].length >= 5 && /\d/.test(m[1]) && !OTHER_NUMBERS.test(text.slice(Math.max(0, m.index - 16), m.index))) return m[1];
  }
  for (const m of text.matchAll(/\b(?:code|voucher)\s*(?:is\b)?\s*[:#=]\s*([A-Z]{5,})\b/g)) return m[1];
  // otherwise 16 digits (Flipkart, Myntra, …), or a long mix of capitals and digits (Amazon, Uber, …)
  const long = text.match(/(?<![\d-])(?:(?:\d{4}[ \n-]{1,2}){3}\d{4}|\d{16})(?![\d-])/);
  if (long) return long[0];
  for (const [t] of text.matchAll(/\b[A-Z0-9]{3,}(?:-[A-Z0-9]{3,})*\b/g)) if (t.length >= 8 && /\d/.test(t) && /[A-Z]/.test(t)) return t;
  return '';
}

/** A gift card's PIN: labelled, or the short number right after the code. */
function findGiftPin(src, code) {
  const labelled = src.match(/\bpin\b\s*(?:is\b|no\.?|number)?\s*[:#=-]?\s*(\d{3,8}|(?=[A-Z]*\d)[A-Z0-9]{4,12})\b/i)?.[1];
  if (labelled || !code) return labelled || '';
  return src.slice(src.indexOf(code) + code.length).match(/^[\s,|/:;-]{1,4}(\d{4,8})(?![\d/-])/)?.[1] || '';
}

// ---------- everything together ----------
/** `text` with these values replaced by dots: whole values only, and never inside a link (a redeem link must keep working). */
export function hideValues(text, values) {
  return text.split(/(https?:\/\/\S+)/).map((part, i) => (i % 2 ? part
    : values.filter(Boolean).reduce((s, raw) => {
      const v = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return s.replace(new RegExp(`(?<![\\w-])(?:\\|\\|\\s*${v}\\s*\\|\\||${v})(?![\\w-])`, 'g'), '••••');
    }, part))).join('');
}

/** Look through the app's own ||secret||, **bold** and `code`. */
const plain = (text) => text.replace(/\|\||\*\*|`/g, ' ');

/**
 * Text → what it looks like (`suggest`) and, per type, { title, body, item, raw }.
 * `body` is the text with the secret values taken out (they are in the fields); `raw` lists the
 * recognised values as written, for pieces().
 */
export function parseShared(text) {
  const full = String(text).replace(/\r\n?/g, '\n');
  const src = plain(full);
  const noLinks = src.replace(new RegExp(LINK, 'g'), ' ');

  // Passwords can hold any character, so they are read from the original text (||…|| and `…` unwrapped).
  const after = (label) => {
    const m = full.match(new RegExp(`\\b(?:${label})\\s*[:=]\\**[^\\S\\n]*(?:\\|\\|([^|\\n]+?)\\|\\||\`([^\`\\n]+)\`|(\\S+))`, 'i'));
    return m ? m[1] ?? m[2] ?? m[3] : '';
  };
  const url = src.match(LINK)?.[0] || '';
  let username = after('user\\s?name|user\\s?id|user|login(?:\\s?id)?|e-?mail');
  let password = after('password|passwd|pwd|pass');
  const two = !password && full.trim().match(/^(?:https?:\/\/\S+\s+)?([^\s@:]+@[^\s@:]+\.[a-z]{2,})\s*[\s:|]\s*(\S{4,})$/i); // just "me@x.io secret"
  if (two) [, username, password] = two;

  const bank = src.match(BANKS)?.[0] || '';
  const card = findCard(noLinks);
  const { exp, cvv } = cardExtras(noLinks, card);
  const cardPin = src.match(/\bpin\b\s*(?:is\b|no\.?|number)?\s*[:#=-]?\s*(\d{3,8})\b/i)?.[1] || '';
  const name = findName(src, bank);
  const net = card ? network(card.value) : '';
  const tier = net && src.match(new RegExp(`\\b(?:visa|master\\s?card|rupay|amex|american express)\\s+(${[...networkTypes(net)].reverse().join('|')})\\b`, 'i'))?.[1];
  // when they are glued together, hide the whole run of digits
  const runs = (v) => (v ? noLinks.match(/\d+/g).filter((r) => r !== v && r.length >= 7 && r.includes(v)) : []);

  const store = src.match(STORES)?.[0] || '';
  const code = findCode(noLinks);
  const pin = findGiftPin(noLinks, code);
  const amount = src.match(/(?:₹|\brs\.?|\binr\b|\busd\b|\$|€|£)\s*\d[\d,]*(?:\.\d{1,2})?/i)?.[0]
    || noLinks.match(/\b(?:worth|value|amount|balance|denomination)\s*(?:of|is)?\s*[:=-]?\s*(\d{2,6})\b/i)?.[1] || '';
  const until = findDate(noLinks);
  const source = SOURCES.map((re) => src.match(re)?.[0]).find((x) => x && x !== store) || '';
  // nothing but a code, perhaps with a PIN, brand and amount
  const others = [code, pin, store, amount, source].filter(Boolean).reduce((s, v) => s.replace(v, ' '), noLinks).match(/[A-Za-z]{2,}/g) || [];
  const bareCode = code && others.length < 3;

  const suggest = GIFT.test(src) ? 'gift' : password ? 'login'
    : card && (exp || cvv || bank || !(store || pin)) ? 'card'
      : code && (pin || bareCode) ? 'gift' : card ? 'card' : 'note';
  return {
    suggest,
    login: {
      title: hostOf(url),
      body: hideValues(full, [password]),
      item: cleanItem({ type: 'login', username, password, url }),
      raw: [username, password, url],
    },
    gift: {
      title: STORE_NAMES[store.toLowerCase().replace(/ /g, '')] || store,
      body: hideValues(full, [code, pin]),
      item: cleanItem({ type: 'gift', code: code.replace(/\s+/g, ' '), pin, amount: tidyAmount(amount), expiry: until?.value, source }),
      raw: [code, pin, amount, until?.raw, store, source],
    },
    card: {
      title: '',
      body: hideValues(full, [...runs(card?.value), ...runs(cvv), exp?.cvv && exp.raw + exp.cvv, card?.raw, cvv, cardPin]),
      item: cleanItem({
        type: 'card', kind: /\bdebit\b/i.test(src) ? 'debit' : 'credit', bank, number: card?.value || '', cvv, pin: cardPin, name,
        networkType: tier ? networkTypes(net).find((t) => t.toLowerCase() === tier.toLowerCase()) : '',
        expiry: exp?.value || '',
      }),
      raw: [card?.raw, exp?.raw, cvv, cardPin, name, bank],
    },
  };
}

/**
 * An existing note → prefill for the card form: { suggest, card, gift, login }, each { title, body, item, raw }.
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

// ---------- tapping the parts ----------
const MAX_TEXT = 5000;
const MAX_PIECES = 150;
const LABEL = /^((?:e-?)?(?:gift|card|code|number|no|pin|cvv|cvc|exp|expiry|valid|name|user|username|userid|login|mail|email|password|passwd|pwd|pass|site|url|amount|value|balance|voucher))[.*]*[:=]+\**(?!\/\/)/i;

/** The text as parts to tap, in order. The recognised values (`raw`) stay whole; the rest is split into words. */
export function pieces(text, type, raw = []) {
  const src = String(text).replace(/\r\n?/g, '\n').slice(0, MAX_TEXT);
  const s = type === 'login' ? src : plain(src); // a password keeps every character
  const found = [];
  for (const v of [...new Set(raw.filter(Boolean))].sort((a, b) => b.length - a.length)) {
    for (let at = s.indexOf(v); at >= 0; at = s.indexOf(v, at + 1)) {
      const end = at + v.length;
      if (found.every((f) => end <= f.at || at >= f.end)) { found.push({ at, end }); break; }
    }
  }
  found.sort((a, b) => a.at - b.at);
  const out = [];
  let from = 0;
  for (const f of found) { out.push(...words(s.slice(from, f.at), type), s.slice(f.at, f.end).replace(/\s+/g, ' ')); from = f.end; }
  out.push(...words(s.slice(from), type));
  return out.slice(0, MAX_PIECES);
}

function words(s, type) {
  return s.split(type === 'login' ? /\s+/ : /[\s|;]+/).flatMap((w) => {
    const label = w.match(LABEL);
    const parts = label ? [label[1], w.slice(label[0].length)] : [w];
    if (type === 'login') return parts;
    return parts.flatMap((p) => (/^\D{0,4}\d{1,3}(,\d{2,3})+(\.\d+)?\D?$/.test(p) || LINK.test(p) ? [p] : p.split(',')))
      .map((p) => p.replace(/^[("'“*:=.!–-]+|[)"'”*:=.!?–-]+$/g, ''));
  }).filter((w) => /[\p{L}\p{N}]/u.test(w) || (type === 'login' && w.length > 3));
}

/** Expiry and CVV stuck together ("12/39737", "1239737") → { expiry, cvv }, or null. */
export function splitExpiry(text) {
  const m = text.trim().match(/^(0[1-9]|1[0-2]|[1-9](?=\s?[/|.-]))\s?[/|. -]?\s?(?:20)?(\d\d)[\s|,-]?(\d{3,4})$/);
  return m && { expiry: `${m[1].padStart(2, '0')}/${m[2]}`, cvv: m[3] };
}

/** Tapped text → the value for a form field, or '' if it can't be one. */
export function asField(name, text) {
  const t = text.trim();
  switch (name) {
    case 'number': return digits(t).length >= 8 ? digits(t).slice(0, 19) : '';
    case 'cvv': return /^\d{3,4}$/.test(t) ? t : '';
    case 'expiry': {
      const m = t.match(/^(0?[1-9]|1[0-2])\s*[/|. -]?\s*(?:20)?(\d\d)$/);
      return m ? `${m[1].padStart(2, '0')}/${m[2]}` : '';
    }
    case 'giftExpiry': return readDate(t)?.value || '';
    case 'amount': return /\d/.test(t) ? tidyAmount(t) : '';
    case 'pin': return t.replace(/\s/g, '');
    default: return t;
  }
}
