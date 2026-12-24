// Restore from an encrypted backup: same vault, a brand-new vault, another account, bad files.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
const PASS = 'violet tractor ocean pencil 42';
const PASS2 = 'marble harbor candle rocket 77';

(async () => {
  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 1100, height: 900 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (x) => { if (x.type() === 'error') errors.push('console: ' + x.text()); });

  // A page load starts with an empty fake server, so this always creates a new vault.
  const newVault = async (phrase) => {
    await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await p.waitForFunction(() => !document.getElementById('screen-vault').hidden, { timeout: 20000 });
    await p.type('#form-setup [name=passphrase]', phrase);
    await p.type('#form-setup [name=confirm]', phrase);
    await p.click('#form-setup [name=ack]');
    await p.click('#form-setup [type=submit]');
    await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  };
  const addNote = async (title, body) => {
    await p.click('#btn-fab'); await sleep(200);
    await p.keyboard.type(body);
    await p.focus('#note-title'); await p.keyboard.type(title);
    await p.keyboard.press('Escape'); await sleep(350);
  };
  const titles = async () => (await p.$$eval('.card-note .cn-title', (c) => c.map((x) => x.textContent))).sort();
  const same = (a, x) => JSON.stringify(a) === JSON.stringify([...x].sort());
  const openCard = async (title) => {
    const id = await p.$$eval('.card-note', (c, t) => c.find((x) => x.querySelector('.cn-title')?.textContent === t).dataset.id, title);
    await p.focus(`.card-note[data-id="${id}"]`); await p.keyboard.press('Enter'); await sleep(300);
  };
  const openSettings = async () => { if (!(await p.$eval('#dlg-settings', (d) => d.open))) { await p.click('#btn-settings'); await sleep(200); } };
  const closeSettings = async () => { await p.click('#settings-close'); await sleep(200); };
  const submit = async () => {
    await p.evaluate(() => { document.getElementById('restore-msg').textContent = ''; });
    await p.click('#form-restore [type=submit]');
    await p.waitForFunction(() => document.getElementById('restore-msg').textContent, { timeout: 20000 });
    await sleep(300);
    return p.$eval('#restore-msg', (e) => e.textContent);
  };
  const restore = async (file, { copies = false } = {}) => {
    await openSettings();
    await (await p.$('#form-restore [name=file]')).uploadFile(file);
    if (copies !== await p.$eval('#form-restore [name=copies]', (c) => c.checked)) await p.click('#form-restore [name=copies]');
    return submit();
  };
  const asksPass = () => p.$eval('#restore-pass', (e) => !e.hidden);
  const write = (name, data) => { const f = out(name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };

  // ----- make a backup with the app itself -----
  await newVault(PASS);
  await addNote('Bank', 'pin ||4711||');
  await addNote('Recipe', 'flour and water');
  await addNote('Travel', 'pack bags');
  await openCard('Bank');
  await p.click('#btn-info'); await sleep(100);
  await p.type('#tag-input', 'money'); await p.keyboard.press('Enter'); await sleep(100);
  await p.click('#btn-close'); await sleep(500);
  await p.evaluate(() => {
    const orig = URL.createObjectURL;
    URL.createObjectURL = (blob) => { blob.text().then((t) => { window.__saved = t; }); return orig(blob); };
  });
  await openSettings();
  await p.click('[data-export=encrypted]');
  await p.waitForFunction(() => window.__saved, { timeout: 10000 });
  const backup = JSON.parse(await p.evaluate(() => window.__saved));
  check('backup holds all notes, encrypted', backup.notes.length === 3 && !/4711|Bank|flour/.test(JSON.stringify(backup)));
  const file = write('restore-backup.json', backup);

  // ----- same vault: one note deleted, one edited -----
  await openCard('Bank'); await p.click('#btn-delete'); await sleep(300);
  await openCard('Recipe');
  await p.focus('#note-title'); await p.keyboard.press('End'); await p.keyboard.type(' v2');
  await p.click('#btn-close'); await sleep(500);
  check('one deleted, one edited', same(await titles(), ['Recipe v2', 'Travel']), JSON.stringify(await titles()));

  let m = await restore(file);
  check('restore reports the counts', m === '1 note restored. 1 note already here. 1 note changed since the backup and left as is.', m);
  check('same vault: no passphrase needed', !(await asksPass()));
  await p.$eval('#form-restore', (e) => e.scrollIntoView());
  await p.screenshot({ path: out('restore.png') });
  await closeSettings();
  check('missing note is back, edited note untouched', same(await titles(), ['Bank', 'Recipe v2', 'Travel']), JSON.stringify(await titles()));
  check('restored note keeps its tag', await p.$$eval('.cn-tags li', (l) => l.some((x) => x.textContent === 'money')));
  await openCard('Bank');
  check('restored note keeps its text', await p.$eval('#preview', (e) => /pin 4711/.test(e.textContent)));
  await p.click('#btn-close'); await sleep(200);

  m = await restore(file, { copies: true });
  await closeSettings();
  check('changed note added as a copy', same(await titles(), ['Bank', 'Recipe (backup)', 'Recipe v2', 'Travel']), m);
  m = await restore(file, { copies: true });
  await closeSettings();
  check('restoring again adds nothing', (await titles()).length === 4 && /^No missing notes/.test(m), m);

  // ----- bad files -----
  m = await restore(write('restore-bad.json', 'not json'));
  check('non-backup file refused', /not a Vault Notes encrypted backup/.test(m), m);
  m = await restore(write('restore-newer.json', { ...backup, version: 2 }));
  check('newer format refused', /newer version/.test(m), m);

  // ----- brand-new vault with a different passphrase, one damaged note in the file -----
  await newVault(PASS2);
  const damaged = { ...backup, notes: backup.notes.map((n, i) => (i ? n : { ...n, ct: (n.ct[0] === 'A' ? 'B' : 'A') + n.ct.slice(1) })) };
  m = await restore(write('restore-damaged.json', damaged));
  check('other vault: asks for the backup passphrase', await asksPass() && /passphrase/.test(m), m);
  await p.type('#form-restore [name=pass]', PASS2);
  m = await submit();
  check('wrong passphrase refused', /does not open/.test(m), m);
  await p.click('#form-restore [name=pass]', { clickCount: 3 }); await p.keyboard.type(PASS);
  m = await submit();
  check('damaged note reported, the rest restored', m === '2 notes restored. 1 note in the file could not be read.', m);
  check('passphrase field cleared afterwards', (await p.$eval('#form-restore [name=pass]', (e) => e.value)) === '' && !(await asksPass()));
  await openSettings();
  await (await p.$('#form-restore [name=file]')).uploadFile(file);
  await submit(); await p.type('#form-restore [name=pass]', PASS);
  m = await submit();
  await closeSettings();
  check('undamaged file completes the set', same(await titles(), ['Bank', 'Recipe', 'Travel']), m);
  const stored = await p.evaluate(() => JSON.stringify([...window.__store]));
  check('server only got ciphertext', !/4711|Bank|flour/.test(stored));

  // ----- backup from another account; old notes without dates in the payload -----
  const { createVault, encryptJson, noteAad } = await import(pathToFileURL(path.resolve(__dirname, '../../src/crypto.js')).href);
  const { record, key } = await createVault(PASS, 'other-uid');
  const enc = await encryptJson(key, { title: 'Old account', body: 'hello' }, noteAad('other-uid', 'old1'));
  const gift = await encryptJson(key, { title: 'Old gift', body: '', item: { type: 'gift', code: 'GIFT-778899', amount: '₹250', usedAt: 1583298367000 } }, noteAad('other-uid', 'gift1'));
  const when = '2020-03-04T05:06:07.000Z';
  const other = { format: 'vault-notes-encrypted-backup', version: 1, uid: 'other-uid', vault: record, notes: [{ id: 'old1', v: 1, ...enc, createdAt: when, updatedAt: when }, { id: 'gift1', v: 1, ...gift, createdAt: when, updatedAt: when }] };
  await restore(write('restore-other.json', other));
  await p.type('#form-restore [name=pass]', PASS);
  m = await submit();
  await closeSettings();
  check('backup from another account restores', (await titles()).includes('Old account'), m);
  check('original date kept', await p.$$eval('.cn-foot time', (t) => t.some((x) => x.dateTime === '2020-03-04T05:06:07.000Z')));

  const card = await p.$$eval('.card-note.item', (c) => c.map((x) => x.textContent).join());
  check('gift card restored with its balance and used mark', /Old gift/.test(card) && /₹250/.test(card) && /Used/.test(card), card);

  // ----- everything is under the new key -----
  await p.keyboard.down('Alt'); await p.keyboard.press('KeyL'); await p.keyboard.up('Alt');
  await p.waitForFunction(() => !document.getElementById('screen-vault').hidden, { timeout: 10000 });
  await p.type('#form-unlock [name=passphrase]', PASS2); await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelectorAll('.card-note').length === 5, { timeout: 20000 }).catch(() => {});
  check('restored notes open with the new passphrase', same(await titles(), ['Bank', 'Old account', 'Recipe', 'Travel']) && (await p.$$('.card-note.item')).length === 1, JSON.stringify(await titles()));

  if (errors.length) console.log('PAGE ERRORS', errors);
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
