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
    window.__shared = [];
    navigator.clipboard.readText = async () => { if (window.__clip === undefined) throw new DOMException('denied', 'NotAllowedError'); return window.__clip; };
    navigator.share = async ({ text }) => { if (window.__noShare) throw new DOMException('closed', 'AbortError'); window.__shared.push(text); };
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

  // ----- bank, network, bill dates, card viewer -----
  await openCard('HDFC'); await m.tap('#item-edit'); await sleep(200);
  const auto = () => m.$eval(f('network'), (e) => e.options[0].textContent);
  check('network is worked out from the number', (await auto()) === 'Auto (Visa)' && (await val('network')) === '', await auto());
  await m.type(f('bank'), 'Zenith Bank'); await m.select(f('network'), 'RuPay');
  const types = () => m.$$eval(f('networkType') + ' option', (o) => o.map((x) => x.value).join());
  check('network types follow the network', (await types()) === ',Classic,Platinum,Select', await types());
  await m.select(f('networkType'), 'Select'); await m.select(f('network'), '');
  check('a type the new network lacks is cleared', /Signature,Infinite/.test(await types()) && (await val('networkType')) === '', await types());
  await m.select(f('networkType'), 'Platinum'); await m.select(f('network'), 'RuPay');
  check('a type both networks have is kept', (await val('networkType')) === 'Platinum');
  await m.select(f('networkType'), 'Select');
  check('dates are a plain list of days', (await m.$$eval(f('dueDay') + ' option', (o) => o.map((x) => x.textContent).join())) === ['–', ...Array.from({ length: 31 }, (_, i) => i + 1)].join());
  await m.type(f('pin'), '8642'); await m.select(f('billDay'), '31'); await m.select(f('dueDay'), '5');
  await m.screenshot({ path: out('items-card-form.png') });
  const formLines = await m.$$eval('.if-form > .field', (e) => {
    const by = new Map();
    for (const x of e) { const y = Math.round(x.getBoundingClientRect().top); by.set(y, [...(by.get(y) || []), x.firstChild.textContent]); }
    return [...by.values()].map((l) => l.join('+')).join();
  });
  check('form has the same two columns', formLines === 'Card name,Bank+Type,Network+Network type,Card number,Expires+CVV,Name on card,Bill date+Due date,PIN,Notes', formLines);
  await m.tap('#item-save'); await sleep(300);
  const details = await m.$eval('.if-rows', (e) => e.innerText);
  check('bank, type, network and dates are shown', /Zenith Bank/.test(details) && /Credit/.test(details) && /RuPay/.test(details) && /Network type\nSelect/.test(details) && /Bill date\n31st/.test(details) && /Due date\n5th/.test(details), details.replace(/\n/g, ' | '));
  const lines = await m.$$eval('.if-rows > *', (e) => e.map((x) => [...x.querySelectorAll('.if-label')].map((l) => l.textContent).join('+')));
  check('details are in two columns', lines.join() === 'Bank+Type,Network+Network type,Card number,Expires+CVV,Name on card,Bill date+Due date,PIN', lines.join());
  await m.tap('[aria-label="Show CVV"]');
  check('two columns fit on a phone', await m.$$eval('.if-pair .if-value', (e) => e.every((x) => x.scrollWidth <= x.clientWidth && x.offsetHeight < 32)));
  await m.tap('[aria-label="Hide CVV"]');
  await m.$eval('#toasts', (e) => { e.hidden = true; }); await m.evaluate(() => { document.getElementById('item-scroll').scrollTop = 9999; });
  await m.screenshot({ path: out('items-details.png') });
  await m.$eval('#toasts', (e) => { e.hidden = false; }); await m.evaluate(() => { document.getElementById('item-scroll').scrollTop = 0; });
  const face = () => text('.plastic.cv');
  check('card viewer starts masked', /•••• •••• •••• 1111/.test(await face()) && !/737/.test(await face()));
  await m.tap('.cv-toggle');
  check('card viewer shows number and CVV', /4111 1111 1111 1111/.test(await face()) && /737/.test(await face()) && /T GUPTA/.test(await face()));
  check('card viewer fits on a phone', await m.$eval('.plastic.cv', (e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight));
  await m.screenshot({ path: out('items-viewer.png') });
  await m.tap('.plastic.cv');
  check('tapping the card hides them again', !/737/.test(await face()) && !/4111/.test(await face()));
  await m.goBack(); await sleep(400);
  check('home shows bank and picked network', /Zenith Bank/.test(await text('#home')) && /RuPay credit/.test(await text('#home')));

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
  check('a debit card has no bill dates', (await m.$(f('dueDay'))) === null);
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
  check('asks where it was used', (await m.$('#item-where')) !== null);
  await m.type('#item-where', 'Swiggy order');
  await m.goBack(); await sleep(400);
  check('used gift card goes last', JSON.stringify(await cards()) === '["Amazon","Myntra"]', JSON.stringify(await cards()));
  await m.screenshot({ path: out('items-gifts.png') });
  await openCard('Myntra');
  const log = () => m.$$eval('.if-history li', (e) => e.map((x) => x.querySelector('.if-event').firstChild.textContent + (/\d:\d\d/.test(x.querySelector('time').textContent) ? '' : ' NO TIME')).join());
  check('history: added, used and where', (await log()) === 'Added,Used · Swiggy order', await log());
  await m.tap('#item-where-edit'); await sleep(100); await m.type('#item-where', ' 12'); await m.tap('#item-where-save'); await sleep(200);
  check('where can be changed', (await log()) === 'Added,Used · Swiggy order 12', await log());
  await m.screenshot({ path: out('items-history.png') });
  await m.tap('#item-used'); await sleep(200);
  check('can be unmarked', (await m.$('#item-body .pl-badge')) === null);
  check('history keeps the earlier use', (await log()) === 'Added,Used · Swiggy order 12,Marked as not used', await log());
  await m.tap('#item-used'); await sleep(200); await m.goBack(); await sleep(300);

  // ----- copy selected gift cards -----
  await m.evaluate(() => { for (const c of document.querySelectorAll('.card-note')) c.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); }); await sleep(150);
  await m.tap('#sel-copy'); await sleep(150);
  const copied = await m.evaluate(() => window.__copied.at(-1));
  check('copying gift cards gives only brand, code, PIN, balance, expiry', /^Brand: Amazon\nCode: ABCD-123456-WXYZ\nBalance: ₹1,000\nExpiry: [^\n]*20\d\d[^\n]*\n\nBrand: Myntra\nCode: MYN999888777$/.test(copied), JSON.stringify(copied));

  // ----- back in the app: mark the copied cards as used -----
  const asked = () => m.$eval('#dlg-used', (d) => (d.open ? [...d.querySelectorAll('li span')].map((x) => x.textContent).join() : ''));
  const awayAndBack = async () => { await m.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); }); await sleep(200); };
  const copyAll = async () => {
    await m.evaluate(() => { for (const c of document.querySelectorAll('.card-note')) c.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); }); await sleep(150);
    await m.tap('#sel-copy'); await sleep(150);
  };
  check('not asked before leaving the app', (await asked()) === '');
  await awayAndBack();
  check('asked on return, only about cards not used yet', (await asked()) === 'Amazon', await asked());
  await m.tap('#used-no'); await sleep(100); await awayAndBack();
  check('"Not used" is not asked again', (await asked()) === '');
  await openCard('Myntra'); await m.tap('#item-used'); await sleep(200); await m.goBack(); await sleep(300); // both unused
  await copyAll(); await awayAndBack();
  check('asked about all of them at once', (await asked()).split(',').sort().join() === 'Amazon,Myntra', await asked());
  await m.type('#used-comment', 'given to Ravi'); await m.screenshot({ path: out('items-used-ask.png') });
  await m.tap('#used-ok'); await sleep(400);
  const tiles = await m.$$eval('.card-note', (c) => c.map((x) => x.textContent));
  check('all are marked with the comment', tiles.length === 2 && tiles.every((t) => /Used just now/.test(t) && /given to Ravi/.test(t)), tiles.join(' | '));
  await openCard('Amazon');
  check('comment is in the history', /Used · given to Ravi/.test(await text('.if-history')));
  check('balance and expiry share a line', (await m.$$eval('.if-pair', (e) => e.map((x) => [...x.querySelectorAll('.if-label')].map((l) => l.textContent).join('+')).join())) === 'Balance+Valid until');
  await m.screenshot({ path: out('items-gift.png') });
  await m.tap('#item-used'); await sleep(200); await m.goBack(); await sleep(300); // Amazon is unused again
  // locked while away: asked after unlocking
  await copyAll();
  await m.evaluate(() => { window.dispatchEvent(new Event('blur')); document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL', key: 'l', altKey: true, bubbles: true })); });
  await m.waitForFunction(() => !document.getElementById('screen-vault').hidden, { timeout: 10000 });
  await m.type('#form-unlock [name=passphrase]', PASS); await m.keyboard.press('Enter');
  await m.waitForFunction(() => document.getElementById('dlg-used').open, { timeout: 20000 }).catch(() => {});
  check('locked meanwhile: asked after unlocking', (await asked()) === 'Amazon', await asked());
  await m.tap('#used-no'); await sleep(200);
  await filter('gift');

  // ----- share, cost price, paid by -----
  const shareAll = async () => {
    await m.evaluate(() => { for (const c of document.querySelectorAll('.card-note')) c.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); }); await sleep(150);
    await m.tap('#sel-share'); await sleep(100);
  };
  const shared = () => m.evaluate(() => window.__shared.at(-1));
  await openCard('Amazon'); await m.tap('#item-edit'); await sleep(200);
  await m.type(f('cost'), '₹940'); await m.type(f('paidBy'), '1111 hdfc');
  const choices = () => m.$$eval('.if-choices:not([hidden]) button', (e) => e.map((x) => x.textContent).join());
  check('paid by: finds a saved card by any part', /^[^,]*HDFC Regalia •••• 1111$/.test(await choices()), await choices());
  await m.$eval('.if-choices', (e) => e.scrollIntoView({ block: 'center' })); await m.screenshot({ path: out('items-paidby.png') });
  await m.tap('.if-choices button'); await sleep(100);
  check('paid by: tapping fills it in', /HDFC Regalia •••• 1111$/.test(await val('paidBy')) && (await choices()) === '');
  await m.tap('#item-save'); await sleep(300);
  check('cost price and paid by are shown', /Cost price₹940/.test(await text('.if-rows')) && /Paid by[^]*HDFC Regalia •••• 1111/.test(await text('.if-rows')));
  await m.goBack(); await sleep(400);
  await m.evaluate(() => { window.__noShare = true; }); await shareAll();
  await awayAndBack();
  check('closing the share menu shares nothing and asks nothing', (await shared()) === undefined && (await asked()) === '');
  await m.evaluate(() => { window.__noShare = false; });
  await shareAll(); await awayAndBack();
  check('shared gift cards: same text as copy, no cost or source', /^Brand: Amazon\n/.test(await shared()) && !/940|Paid|HDFC/.test(await shared()), JSON.stringify(await shared()));
  check('asked about shared gift cards too', (await asked()) === 'Amazon', await asked());
  await m.tap('#used-no'); await sleep(100);
  await filter('card');
  await copyAll();
  const line = await m.evaluate(() => window.__copied.at(-1));
  check('a bank card is one line: bank, number, expiry, CVV', line === 'Zenith Bank 4111111111111111 12/39 737', JSON.stringify(line));
  await shareAll();
  check('sharing it gives the same line', (await shared()) === line);
  await m.evaluate(() => document.querySelector('.card-note').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))); await sleep(150);
  check('selection bar fits on a phone', await m.$eval('#selbar', (e) => e.scrollWidth <= e.clientWidth && document.getElementById('sel-count').scrollWidth <= document.getElementById('sel-count').clientWidth));
  await m.screenshot({ path: out('items-selbar.png') });
  await m.tap('#sel-clear'); await sleep(100);
  await filter('gift');

  // ----- filter + search -----
  await filter('note');
  check('Notes shows only notes', JSON.stringify(await cards()) === '["plain note"]', JSON.stringify(await cards()));
  await filter('card');
  check('Cards shows only bank cards', JSON.stringify(await cards()) === '["HDFC Regalia"]');
  const search = async (q) => { await m.focus('#search'); await m.$eval('#search', (e) => { e.value = ''; }); await m.keyboard.type(q); await sleep(700); return cards(); };
  check('search covers every type, by last 4 digits', (await search('1111')).sort().join() === 'Amazon,HDFC Regalia');
  check('search finds the bank, and gift cards paid with it', (await search('zenith')).sort().join() === 'Amazon,HDFC Regalia');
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

  // ----- paste to fill in -----
  const paste = async (t) => { await m.$eval(f('paste'), (e, x) => { e.value = x; e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' })); }, t); await sleep(200); };
  const piece = async (t) => { const all = await m.$$('.if-piece'); for (const e of all) if ((await e.evaluate((x) => x.lastChild.textContent)) === t) { await e.tap(); return; } throw new Error('no piece ' + t); };
  await m.tap('#btn-fab-card'); await sleep(300);
  await paste('Flipkart Gift Card from CRED\nCard Number: 6001 2204 5678 1234\nPIN: 482913\nValue: Rs. 500\nRef 77889900\nValid till 31/12/2037');
  const vals = () => m.$$eval('#item-body [data-f]', (e) => Object.fromEntries(e.map((x) => [x.dataset.f, x.value])));
  let v = await vals();
  check('paste: gift card recognised and filled in', v.title === 'Flipkart' && v.code === '6001 2204 5678 1234' && v.pin === '482913' && v.amount === '₹500' && v.giftExpiry === '2037-12-31' && v.source === 'CRED', JSON.stringify(v));
  await m.screenshot({ path: out('items-paste.png') });
  await piece('77889900'); await m.tap('[data-use=pin]'); await sleep(100);
  check('paste: a tapped piece goes where you say', (await val('pin')) === '77889900');
  await piece('Gift'); await piece('Card'); await m.tap('[data-use=title]'); await sleep(100);
  check('paste: several pieces are joined', (await val('title')) === 'Gift Card');
  await piece('Flipkart'); await m.tap('[data-use=giftExpiry]'); await sleep(100);
  check('paste: a piece that does not fit is refused', (await val('giftExpiry')) === '2037-12-31');
  await m.tap('.if-again'); await sleep(100);
  await paste('4111 1111\n1111 1111\n12/39 737'); v = await vals();
  check('paste: card number on two lines, expiry and CVV', v.number === '4111 1111 1111 1111' && v.expiry === '12/39' && v.cvv === '737', JSON.stringify(v));
  await m.screenshot({ path: out('items-paste-card.png') });
  await m.tap('.if-again'); await sleep(100);
  await m.tap('#item-paste-btn'); await sleep(100);
  check('Paste button: says so when the clipboard is not allowed', /No access to the clipboard/.test(await text('#toasts')) && (await m.$('.if-piece')) === null);
  await m.evaluate(() => { window.__clip = '5555 5555 5555 4444 11/38246'; });
  await m.screenshot({ path: out('items-paste-button.png') });
  await m.tap('#item-paste-btn'); await sleep(200); v = await vals();
  check('Paste button: expiry and CVV stuck together', v.number === '5555 5555 5555 4444' && v.expiry === '11/38' && v.cvv === '246', JSON.stringify(v));
  check('clipboard reading is allowed for this site only', (await m.evaluate(() => document.featurePolicy.getAllowlistForFeature('clipboard-read').join())) === BASE);
  await m.tap('.if-again'); await sleep(100);
  await paste('ref 1040555 or 0940.777'); await piece('1040555'); await m.tap('[data-use=cvv]'); await sleep(100); v = await vals();
  check('tapping a stuck-together piece fills in both', v.expiry === '10/40' && v.cvv === '555' && (await m.$$eval('.if-piece.used small', (e) => e.map((x) => x.textContent).join())) === 'Expires + CVV', JSON.stringify(v));
  await m.tap('#item-type'); await sleep(100);
  check('tapping the heading changes the type', (await text('#item-heading')) === 'New gift card' && (await m.$('#item-body .seg')) === null);
  await m.tap('#item-discard'); await sleep(300);
  check('paste: Discard saves nothing', (await m.$$('.card-note')).length === 4 && (await text('#item-body')) === '');

  // ----- convert an existing note -----
  await m.tap('#btn-fab'); await sleep(200);
  await m.keyboard.type('**Number:** ||5555 5555 5555 4444||\nexp 09/38, cvv ||246||\nlimit 2 lakh');
  await m.focus('#note-title'); await m.keyboard.type('ICICI card');
  await m.goBack(); await sleep(500);
  const noteId = await m.$$eval('.card-note', (c) => c.find((x) => x.textContent.includes('ICICI')).dataset.id);
  await openCard('ICICI'); await m.tap('#btn-convert'); await sleep(300);
  const form = await m.$$eval('#item-body [data-f]', (e) => Object.fromEntries(e.map((x) => [x.dataset.f, x.value])));
  check('convert: form filled in from the note', form.title === 'ICICI card' && form.number === '5555 5555 5555 4444' && form.bank === 'ICICI' && form.expiry === '09/38' && form.cvv === '246', JSON.stringify(form));
  check('convert: secrets leave the text, the rest stays', form.body === '**Number:** ••••\nexp 09/38, cvv ••••\nlimit 2 lakh', JSON.stringify(form.body));
  await m.screenshot({ path: out('items-convert.png') });
  await m.goBack(); await sleep(400);
  const noteText = () => m.$eval(`.card-note[data-id="${noteId}"]`, (c) => c.textContent);
  check('convert: leaving without Save keeps the note', !(await isOpen()) && /limit 2 lakh/.test(await noteText()));
  await openCard('ICICI'); await m.tap('#btn-convert'); await sleep(300);
  const kinds = []; for (let i = 0; i < 3; i++) { await m.tap('#item-type'); await sleep(100); kinds.push(await text('#item-heading')); }
  check('convert: tapping the heading changes the type', kinds.join() === 'Convert to gift card,Convert to password,Convert to card', kinds.join());
  await m.tap('#item-save'); await sleep(500);
  check('convert: same note is now a card', /•••• 4444/.test(await noteText()) && (await m.$$('.card-note')).length === 5, await noteText());
  await m.$$eval('.toast-action', (a) => a.at(-1).click()); await sleep(400);
  check('convert: Undo brings the note back', /limit 2 lakh/.test(await noteText()) && !/•••• 4444/.test(await noteText()));
  await openCard('ICICI');
  check('convert: undone note has its full text', (await m.$eval('#note-body', (e) => e.value)).includes('||5555 5555 5555 4444||'));
  await m.tap('#btn-convert'); await sleep(300); await m.tap('#item-save'); await sleep(500);
  await m.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL', key: 'l', altKey: true, bubbles: true })));
  await m.waitForFunction(() => !document.getElementById('screen-vault').hidden, { timeout: 10000 });
  await m.type('#form-unlock [name=passphrase]', PASS); await m.keyboard.press('Enter');
  await m.waitForFunction(() => document.querySelectorAll('.card-note').length === 5, { timeout: 20000 });
  check('convert: still a card after unlocking again', /•••• 4444/.test(await noteText()));

  // ----- passwords -----
  await filter('login'); await m.tap('#btn-fab'); await sleep(300);
  check('+ adds a password there', (await text('#item-heading')) === 'New password');
  await m.type(f('title'), 'GitHub'); await m.type(f('username'), 'me@x.io'); await m.type(f('url'), 'github.com');
  await m.type(f('password'), 'abc');
  check('weak password is rated weak', (await text('.if-rate')) === 'Weak');
  await m.tap('.if-generate');
  const pw = await val('password');
  check('generated password is long and mixed', pw.length === 20 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw) && /[^\w]/.test(pw) && (await text('.if-rate')) === 'Strong');
  await m.screenshot({ path: out('items-password-form.png') });
  await m.tap('#item-save'); await sleep(400);
  const tile = await text('#home');
  check('home shows site and user, not the password', JSON.stringify(await cards()) === '["GitHub"]' && tile.includes('me@x.io') && !tile.includes(pw));
  await openCard('GitHub');
  check('password hidden until shown, website is a link', !(await text('#item-body')).includes(pw) && (await m.$eval('#item-body a', (a) => a.href)) === 'https://github.com/');
  await m.tap('[aria-label="Copy Password"]'); await sleep(100);
  check('password copied exactly', (await m.evaluate(() => window.__copied.at(-1))) === pw);
  await m.screenshot({ path: out('items-password.png') });
  await m.goBack(); await sleep(400);
  check('search finds the user, never the password', JSON.stringify(await search('me@x')) === '["GitHub"]' && (await search(pw)).length === 0);
  await m.evaluate(() => { const s = document.getElementById('search'); s.value = ''; s.dispatchEvent(new Event('input')); s.blur(); }); await sleep(400);
  await filter('all');
  check('all filters fit on a phone', await m.$eval('#type-filter', (e) => e.scrollWidth <= e.clientWidth));
  await m.screenshot({ path: out('items-home.png') });
  check('password is encrypted on the server', !(await m.evaluate(() => JSON.stringify([...window.__store]))).includes('github'));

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
