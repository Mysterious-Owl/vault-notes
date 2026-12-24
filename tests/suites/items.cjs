// Cards and gift cards: add, view, reveal, copy, mark used, filter, search, lock, back gesture.
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
const PASS = 'violet tractor ocean pencil 42';
(async () => {
  const b = await launch();
  await b.defaultBrowserContext().overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']).catch(() => {});
  const m = await b.newPage();
  const errors = []; m.on('pageerror', (e) => errors.push(e.message));
  m.on('console', (x) => { if (x.type() === 'error') errors.push('console: ' + x.text()); });
  await m.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' });
  await m.evaluateOnNewDocument(() => {
    // record what is copied (reading the real clipboard is blocked by the app's own headers)
    window.__copied = [];
    navigator.clipboard.writeText = async (t) => { if (window.__noFocus) throw new DOMException('not focused', 'NotAllowedError'); window.__copied.push(t); };
  });
  await m.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await m.waitForFunction(() => !document.getElementById('screen-vault').hidden);
  await m.type('#form-setup [name=passphrase]', PASS);
  await m.type('#form-setup [name=confirm]', PASS);
  await m.click('#form-setup [name=ack]');
  await m.click('#form-setup [type=submit]');
  await m.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });

  const f = (name) => `#item-body [data-f=${name}]`;
  const val = (name) => m.$eval(f(name), (e) => e.value);
  const text = (sel) => m.$eval(sel, (e) => e.textContent);
  const isOpen = () => m.$eval('#dlg-item', (d) => d.open);
  const cards = () => m.$$eval('.card-note', (c) => c.map((x) => x.querySelector('.pl-title, .cn-title, .cn-body')?.textContent));
  const filter = async (t) => { await m.tap(`#type-filter [data-type=${t}]`); await sleep(150); };
  const openCard = async (t) => {
    const id = await m.$$eval('.card-note', (c, t2) => c.find((x) => x.textContent.includes(t2)).dataset.id, t);
    await m.tap(`.card-note[data-id="${id}"]`); await sleep(500);
  };

  // ----- a note, then a credit card -----
  await m.tap('#btn-fab'); await sleep(200);
  await m.keyboard.type('plain note'); await m.goBack(); await sleep(400);
  await m.tap('#btn-fab-card'); await sleep(300);
  check('new card form opens', await isOpen() && (await text('#item-heading')) === 'New card');
  await m.type(f('title'), 'HDFC Regalia');
  await m.type(f('number'), '4111111111111112');
  check('number is grouped while typing', (await val('number')) === '4111 1111 1111 1112', await val('number'));
  await m.type(f('expiry'), '1239');
  check('expiry gets its slash', (await val('expiry')) === '12/39', await val('expiry'));
  check('mistyped number is flagged', /mistyped/.test(await text('.if-warn')));
  await m.focus(f('number')); await m.keyboard.press('End'); await m.keyboard.press('Backspace'); await m.keyboard.type('1');
  await m.type(f('cvv'), '737'); await m.type(f('name'), 'T GUPTA');
  check('correct number is not flagged', (await text('.if-warn')) === '');
  await m.screenshot({ path: out('items-form.png') });
  await m.tap('#item-save'); await sleep(400);
  check('saved and closed', !(await isOpen()) && (await cards()).includes('HDFC Regalia'), JSON.stringify(await cards()));
  const home = await text('#home');
  check('home shows only the last 4 digits', home.includes('•••• 1111') && !home.includes('4111') && !home.includes('737'));

  await openCard('HDFC');
  const v1 = await text('#item-body');
  check('number and CVV are hidden at first', !v1.includes('4111 1111') && !v1.includes('737') && v1.includes('T GUPTA'));
  await m.tap('[aria-label="Show Card number"]');
  check('eye shows the number', (await text('#item-body')).includes('4111 1111 1111 1111'));
  await m.tap('[aria-label="Copy Card number"]'); await sleep(100);
  check('copy gives plain digits', (await m.evaluate(() => window.__copied.at(-1))) === '4111111111111111');
  check('no "used" button on a bank card', await m.$eval('#item-used', (e) => e.hidden));
  await m.screenshot({ path: out('items-card.png') });
  await m.tap('#item-edit'); await sleep(200);
  await m.tap('#item-body .seg [data-value=debit]'); await sleep(100);
  await m.tap('#item-save'); await sleep(300);
  check('edited to a debit card, stays open', await isOpen() && (await text('#item-heading')) === 'Debit card');
  await m.tap('#item-edit'); await sleep(200);
  await m.type(f('title'), 'XXX'); await m.tap('#item-discard'); await sleep(200);
  check('Cancel drops the edit', !(await text('#item-body')).includes('XXX'));
  await m.goBack(); await sleep(400);
  check('Back closes the card', !(await isOpen()));

  // ----- gift cards -----
  await filter('gift');
  check('empty gift card view explains itself', /gift cards here/.test(await text('#home-empty-text')) && (await cards()).length === 0);
  await m.tap('#btn-fab'); await sleep(300);
  check('+ adds a gift card there', (await text('#item-heading')) === 'New gift card');
  await m.type(f('title'), 'Amazon'); await m.type(f('code'), 'ABCD-123456-WXYZ'); await m.type(f('amount'), '₹1,000');
  const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  await m.$eval(f('giftExpiry'), (e, d) => { e.value = d; e.dispatchEvent(new Event('input', { bubbles: true })); }, soon);
  await m.goBack(); await sleep(400);
  check('closing without Save still saves', JSON.stringify(await cards()) === '["Amazon"]');
  check('about to expire is shown', /Expires soon/.test(await text('.card-note')));
  await m.tap('#btn-fab'); await sleep(300);
  await m.type(f('title'), 'Myntra'); await m.type(f('code'), 'MYN999888777'); await m.tap('#item-save'); await sleep(400);
  await m.tap('#btn-fab'); await sleep(300); await m.goBack(); await sleep(300);
  check('an empty form saves nothing', (await cards()).length === 2);
  await openCard('Myntra');
  await m.tap('#item-used'); await sleep(200);
  check('marked as used', /Used/.test(await text('#item-body .pl-badge')) && /not used/.test(await text('#item-used')));
  await m.goBack(); await sleep(400);
  check('used gift card goes last', JSON.stringify(await cards()) === '["Amazon","Myntra"]', JSON.stringify(await cards()));
  await m.screenshot({ path: out('items-gifts.png') });
  await openCard('Myntra'); await m.tap('#item-used'); await sleep(200);
  check('can be unmarked', (await m.$('#item-body .pl-badge')) === null);
  await m.tap('#item-used'); await sleep(200); await m.goBack(); await sleep(300);

  // ----- filter + search -----
  await filter('note');
  check('Notes shows only notes', JSON.stringify(await cards()) === '["plain note"]', JSON.stringify(await cards()));
  await filter('card');
  check('Cards shows only bank cards', JSON.stringify(await cards()) === '["HDFC Regalia"]');
  const search = async (q) => { await m.focus('#search'); await m.$eval('#search', (e) => { e.value = ''; }); await m.keyboard.type(q); await sleep(700); return cards(); };
  check('search covers every type, by last 4 digits', JSON.stringify(await search('1111')) === '["HDFC Regalia"]');
  check('search finds used gift cards', JSON.stringify(await search('used')) === '["Myntra"]', JSON.stringify(await cards()));
  check('search never matches the CVV or a code', (await search('737')).length === 0 && (await search('999888')).length === 0);
  await m.evaluate(() => { const s = document.getElementById('search'); s.value = ''; s.dispatchEvent(new Event('input')); s.blur(); }); await sleep(400);
  await filter('all');
  check('All shows everything', (await cards()).length === 4);
  await m.screenshot({ path: out('items-home.png') });

  // ----- delete + undo -----
  await openCard('Amazon'); await m.tap('#item-delete'); await sleep(300);
  check('deleted', (await cards()).length === 3);
  await m.tap('.toast-action'); await sleep(400);
  await openCard('Amazon');
  check('Undo brings back every field', /₹1,000/.test(await text('#item-body')) && (await m.$('[aria-label="Copy Code"]')) !== null);
  await m.goBack(); await sleep(300);

  // ----- server + lock -----
  const stored = await m.evaluate(() => JSON.stringify([...window.__store]));
  check('server only got ciphertext', !/4111|HDFC|ABCD|Amazon|"item"|gift/.test(stored));
  await openCard('HDFC'); await m.tap('#item-edit'); await sleep(200);
  await m.focus(f('title')); await m.keyboard.press('End'); await m.keyboard.type(' Gold');
  await m.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL', key: 'l', altKey: true, bubbles: true })));
  await m.waitForFunction(() => !document.getElementById('screen-vault').hidden, { timeout: 10000 });
  check('lock wipes the open card', !(await isOpen()) && (await text('#item-body')) === '');
  await m.type('#form-unlock [name=passphrase]', PASS); await m.keyboard.press('Enter');
  await m.waitForFunction(() => document.querySelectorAll('.card-note').length === 4, { timeout: 20000 });
  check('a half-finished edit was saved on lock', (await cards()).includes('HDFC Regalia Gold'), JSON.stringify(await cards()));

  // ----- clipboard: clear on return if the 30 s passed in another app -----
  await openCard('HDFC');
  await m.evaluate(() => { const st = window.setTimeout; window.setTimeout = (fn, ms, ...a) => st(fn, ms === 30000 ? 50 : ms, ...a); });
  await m.tap('[aria-label="Copy CVV"]');
  await m.evaluate(() => { window.__noFocus = true; }); await sleep(300);
  const before = await m.evaluate(() => window.__copied.at(-1));
  await m.evaluate(() => { window.__noFocus = false; window.dispatchEvent(new Event('focus')); }); await sleep(100);
  check('clipboard cleared when the app is back in front', before === '737' && (await m.evaluate(() => window.__copied.at(-1))) === '');

  if (errors.length) console.log('PAGE ERRORS', errors);
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
