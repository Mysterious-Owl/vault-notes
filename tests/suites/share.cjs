// Sharing text from other apps: caught on the device, kept while locked, saved as note / card / gift card.
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
const PASS = 'violet tractor ocean pencil 42';
(async () => {
  // ----- recognising shared text -----
  const { parseShared } = await import(pathToFileURL(path.resolve(__dirname, '../../src/items.js')).href);
  const g = parseShared('Your Amazon Pay Gift Card worth Rs. 1,000. Gift card code: ABCD-12EFGH-9JKL Valid till 31 Dec 2037. https://a.in/r?c=ABCD-12EFGH-9JKL');
  check('gift card: store, code, amount, date', g.suggest === 'gift' && g.gift.title === 'Amazon Pay' && g.gift.item.code === 'ABCD-12EFGH-9JKL' && g.gift.item.amount === '₹1,000' && g.gift.item.expiry === '2037-12-31', JSON.stringify(g.gift));
  check('code hidden in the notes, link kept whole', g.gift.body.includes('code: ••••') && g.gift.body.includes('r?c=ABCD-12EFGH-9JKL'));
  const c = parseShared('HDFC debit card 4111 1111 1111 1111 exp 12/37 cvv 123, ref 12345');
  check('bank card: number, expiry, CVV, kind', c.suggest === 'card' && c.card.item.number === '4111111111111111' && c.card.item.expiry === '12/37' && c.card.item.cvv === '123' && c.card.item.kind === 'debit' && c.card.item.bank === 'HDFC');
  const { nextMonthly } = await import(pathToFileURL(path.resolve(__dirname, '../../src/items.js')).href);
  const next = (day, ...now) => { const d = nextMonthly(day, new Date(...now)); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  check('next bill date: today, next year, short months', next('5', 2026, 11, 5, 23) === '2026-12-5' && next('5', 2026, 11, 24) === '2027-1-5' && next('31', 2027, 1, 10) === '2027-2-28' && next('30', 2027, 0, 31) === '2027-2-28');
  check('only whole values are hidden', c.card.body === 'HDFC debit card •••• exp 12/37 cvv ••••, ref 12345', c.card.body);
  const l = parseShared('https://www.github.com/login\n**User:** me@x.io\nPassword: ||a|b$1*(x)||\nold a$1');
  check('password: site, user, password', parseShared('user: bob\npassword: p@ss$1*.Z').login.item.password === 'p@ss$1*.Z' && l.suggest === 'login' && l.login.title === 'github.com' && l.login.item.username === 'me@x.io', JSON.stringify(l.login));
  check('password with symbols hidden in the notes', parseShared('user: bob\npassword: p@ss$1*.Z').login.body === 'user: bob\npassword: ••••');
  check('ordinary text is a note', parseShared('Call me at 9876543210, order 12345678901234').suggest === 'note');

  // Android opens the app with a POST to /share; a form on another page does the same here.
  const sender = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams;
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<form method="post" action="${BASE}/share">${['title', 'text', 'url'].map((k) => `<input name="${k}" value="${esc(q.get(k) || '')}">`).join('')}</form>`);
  });
  await new Promise((r) => sender.listen(0, '127.0.0.1', r));

  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 844 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (x) => { if (x.type() === 'error' && !/favicon|404/.test(x.text())) errors.push('console: ' + x.text()); });
  const share = async (fields) => {
    await p.goto(`http://127.0.0.1:${sender.address().port}/?${new URLSearchParams(fields)}`);
    const [res] = await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.evaluate(() => document.forms[0].submit())]);
    await p.waitForFunction(() => !document.getElementById('screen-vault').hidden, { timeout: 20000 });
    await sleep(400);
    return res;
  };
  const unlock = async () => {
    // offline access is on, so the (fake) vault survives the reload
    await p.type('#form-unlock [name=passphrase]', PASS); await p.keyboard.press('Enter');
    await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
    await sleep(500);
  };
  const visible = (sel) => p.$eval(sel, (e) => !!e.offsetParent || getComputedStyle(e).display !== 'none');

  await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await p.evaluate(() => localStorage.setItem('vn-offline', '1')); // keeps the fake server's data across loads
  await p.reload({ waitUntil: 'networkidle0' });
  await p.type('#form-setup [name=passphrase]', PASS); await p.type('#form-setup [name=confirm]', PASS);
  await p.click('#form-setup [name=ack]'); await p.click('#form-setup [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  await p.waitForFunction(async () => (await navigator.serviceWorker.getRegistration('/share'))?.active, { timeout: 10000 });
  const manifest = await p.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
  check('manifest offers a POST share target', manifest.share_target?.action === '/share' && manifest.share_target.method === 'POST');

  // ----- gift card -----
  const res = await share({ text: 'Myntra gift card! Code: MYN-5555-GIFT PIN: 4321 worth ₹500' });
  const chain = res.request().redirectChain();
  check('share is answered on the device, not by the server', chain.length === 1 && chain[0].response().fromServiceWorker(), chain.map((r) => r.url()).join());
  check('nothing shared is left in the address', p.url() === BASE + '/', p.url());
  check('waits for the unlock', await visible('#share-waiting') && !(await p.$eval('#dlg-share', (d) => d.open)));
  const kept = await p.evaluate(async () => {
    const all = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), JSON.stringify(history.state)];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) all.push(r.url, await (await caches.match(r)).text().catch(() => ''));
    return all.join('').includes('MYN-5555');
  });
  check('shared text is not stored on the device', !kept);
  await unlock();
  check('asks what to save it as, gift card suggested', await p.$eval('#dlg-share', (d) => d.open) && await p.$eval('[data-share=gift]', (e) => e.classList.contains('primary')));
  await p.screenshot({ path: out('share.png') });
  await p.click('[data-share=gift]'); await sleep(300);
  const form = await p.$$eval('#item-body [data-f]', (e) => Object.fromEntries(e.map((x) => [x.dataset.f, x.value])));
  check('form is filled in', form.title === 'Myntra' && form.code === 'MYN-5555-GIFT' && form.pin === '4321' && form.amount === '₹500', JSON.stringify(form));
  await p.click('#item-save'); await sleep(500);
  check('saved', (await p.$$eval('.pl-title', (t) => t.map((x) => x.textContent))).includes('Myntra'));

  // ----- note -----
  await share({ title: 'Article', text: 'worth reading', url: 'https://example.com/a' });
  await unlock();
  check('note suggested for ordinary text', await p.$eval('[data-share=note]', (e) => e.classList.contains('primary')));
  await p.click('[data-share=note]'); await sleep(300);
  await p.keyboard.press('Escape'); await sleep(500);
  const cards = await p.$$eval('.card-note', (c) => c.map((x) => x.textContent).join('|'));
  check('saved as a note with title, text and link', /Article/.test(cards) && /worth reading/.test(cards) && /example\.com\/a/.test(cards), cards);

  // ----- don't save; and a plain reload has nothing left -----
  await share({ text: 'do not keep this' });
  await unlock();
  await p.click('#share-discard'); await sleep(300);
  check('"Don\'t save" adds nothing', (await p.$$('.card-note')).length === 2);
  await p.reload({ waitUntil: 'networkidle0' }); await unlock();
  check('shared text is handed over only once', !(await p.$eval('#dlg-share', (d) => d.open)));

  if (errors.length) console.log('PAGE ERRORS', errors);
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close(); sender.close();
  process.exit(fail || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
