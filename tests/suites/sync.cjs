// Sync and saving: changes from other devices, data from newer app versions, warnings before losing changes.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, BASE } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
const PASS = 'violet tractor ocean pencil 42';
const UID = 'test-uid';
const at = (id) => `users/${UID}/notes/${id}`;
(async () => {
  const { createVault, decryptJson, encryptJson, noteAad } = await import(pathToFileURL(path.resolve(__dirname, '../../src/crypto.js')).href);
  const { record, key } = await createVault(PASS, UID);
  const seal = async (id, p) => ({ v: 1, ...(await encryptJson(key, { created: 1.7e12, modified: 1.7e12, pinned: false, ...p }, noteAad(UID, id))) });
  const t = { __ts: Date.now() };
  const seed = [[`users/${UID}`, { ...record, createdAt: t, updatedAt: t }]];
  const notes = {
    a: { title: 'Alpha', body: 'alpha text' },
    b: { title: 'Beta', body: 'beta text' },
    future: { title: 'Future', body: 'made by a newer version', colour: 'red', item: { type: 'passport', number: 'P123' } },
    gift: { title: 'Shop', body: '', item: { type: 'gift', colour: 'blue', code: 'CODE-12345', usedAt: Date.now() } },
  };
  for (const [id, p] of Object.entries(notes)) seed.push([at(id), { ...(await seal(id, p)), createdAt: t, updatedAt: t }]);

  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 1100, height: 800 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (x) => { if (x.type() === 'error') errors.push('console: ' + x.text()); });
  await p.evaluateOnNewDocument((s) => { localStorage.setItem('vn-offline', '1'); localStorage.setItem('__fakefs', s); }, JSON.stringify(seed));
  await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await p.waitForSelector('#form-unlock [name=passphrase]', { visible: true });
  await p.type('#form-unlock [name=passphrase]', PASS); await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelectorAll('.card-note').length === 4, { timeout: 20000 });

  const stored = async (id) => decryptJson(key, await p.evaluate((x) => { const { iv, ct } = window.__store.get(x); return { iv, ct }; }, at(id)), noteAad(UID, id));
  const remote = async (id, x) => { await p.evaluate((k, d) => window.__remote(k, d), at(id), await seal(id, x)); await sleep(200); };
  const edit = async (id) => { await p.focus(`[data-id="${id}"]`); await p.keyboard.down('Shift'); await p.keyboard.press('Enter'); await p.keyboard.up('Shift'); await sleep(300); };
  const body = () => p.$eval('#note-body', (e) => e.value);
  const card = (id) => p.$eval(`[data-id="${id}"]`, (e) => e.textContent);
  const close = async () => { await p.keyboard.press('Escape'); await sleep(400); };
  const warns = () => p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });

  // ----- data from a newer version of the app -----
  await edit('future'); await p.keyboard.type(' + edit'); await close(); await sleep(300);
  const f = await stored('future');
  check('fields this version does not know survive an edit', f.body.endsWith('+ edit') && f.colour === 'red' && f.item?.type === 'passport' && f.item.number === 'P123', JSON.stringify(f));

  // ----- changes from another device -----
  await remote('b', { ...notes.b, body: 'changed elsewhere' });
  check('remote change shows on the home page', /changed elsewhere/.test(await card('b')));
  await p.evaluate(() => { window.__hang = true; });
  await edit('a'); await p.keyboard.type(' mine'); await close();
  await edit('b');
  await remote('b', { ...notes.b, body: 'changed twice' });
  check('open note gets a remote change while another note is still saving', (await body()) === 'changed twice', await body());
  check('the message about it is above the open note', await p.$eval('#toasts', (e) => e.matches(':popover-open') && /another device/.test(e.textContent)));
  await close();
  await remote('a', { ...notes.a, body: 'older version' });
  check('a note with unsaved changes keeps them', /alpha text mine/.test(await card('a')), await card('a'));

  // ----- leaving the page -----
  check('offline access on: queued changes are safe, no warning', !(await warns()));
  await edit('b'); await p.keyboard.type('!');
  check('text not saved yet: warning', await warns());
  await sleep(1200); await close();
  await p.evaluate(() => { window.__hang = false; });

  // ----- a new field inside a known item -----
  await p.click('[data-id="gift"]'); await sleep(400); await p.click('#item-pin'); await sleep(300);
  await p.click('#item-edit'); await sleep(200); await p.type('[data-f=title]', '!'); await p.click('#item-save'); await sleep(300); await close();
  const g = await stored('gift');
  check('item fields this version does not know survive an edit', g.item.colour === 'blue' && g.title === 'Shop!' && g.item.code === 'CODE-12345', JSON.stringify(g));

  // ----- texts that change with time -----
  check('used just now', /Used just now/.test(await card('gift')));
  await p.evaluate(() => { const real = Date.now; Date.now = () => real() + 2 * 3600e3; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); }); // activity, or auto-lock may kick in
  await p.click('[data-type=gift]'); await sleep(300);
  check('the "used" time moves on', /Used 2 hours ago/.test(await card('gift')), await card('gift'));

  // ----- without offline access, a delete that hasn't reached the server -----
  const q = await (await b.createBrowserContext()).newPage();
  await q.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await q.waitForSelector('#form-setup [name=passphrase]', { visible: true });
  await q.type('#form-setup [name=passphrase]', PASS); await q.type('#form-setup [name=confirm]', PASS);
  await q.click('#form-setup [name=ack]'); await q.click('#form-setup [type=submit]');
  await q.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  await q.click('#btn-fab'); await sleep(200); await q.keyboard.type('bye'); await q.keyboard.press('Escape'); await sleep(500);
  const qWarns = () => q.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  check('everything saved: no warning', !(await qWarns()));
  await q.evaluate(() => { window.__hang = true; });
  await q.click('.card-note'); await sleep(500); await q.click('#btn-delete'); await sleep(200);
  check('delete not on the server yet: warning', await qWarns());

  if (errors.length) console.log('PAGE ERRORS', errors);
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
