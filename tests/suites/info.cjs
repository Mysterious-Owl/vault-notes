// ⓘ note info panel test (production build + real headers + Firebase fakes).
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
(async () => {
  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 1280, height: 860 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(500);
  await p.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await p.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await p.click('#form-setup [name=ack]');
  await p.click('#form-setup [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });

  const info = () => p.$$eval('#note-info-list dt', (dts) => Object.fromEntries(dts.map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
  const open = () => p.$eval('#note-info', (e) => !e.hidden);

  await p.click('#btn-fab'); await sleep(200);
  await p.click('#btn-info'); await sleep(150);
  let i = await info();
  check('panel opens', await open());
  check('new empty note shows not saved', /Not saved yet/.test(i.Stored), i.Stored);
  await p.click('#note-title'); await p.keyboard.type('Trip');
  await p.click('#note-body');
  await p.keyboard.type('Pack ||1234|| see https://example.com\n- [x] tickets\n- [ ] passport');
  await sleep(1300);
  await p.click('#btn-info'); await sleep(150);
  i = await info();
  console.log('   ', JSON.stringify(i));
  const foot = await p.$eval('#note-stats', (e) => e.textContent);
  const lines = await p.$eval('#note-body', (e) => String(e.value.split('\n').length));
  check('characters/words match footer, lines match text', foot === `${i.Characters} chars · ${i.Words} words` && i.Lines === lines, `${foot} | lines ${i.Lines}/${lines}`);
  check('checklist progress', i.Checklist === '1 of 2 done', i.Checklist);
  check('secrets and links counted', i['Hidden secrets'] === '1' && i.Links === '1');
  check('dates + reading time + pinned', /\d{4}/.test(i.Created) && /\d{4}/.test(i['Last edited']) && i['Reading time'] === '~1 min' && i.Pinned === 'No');
  check('encrypted size shown', /≈ \d+ B, encrypted|≈ [\d.]+ KB, encrypted/.test(i.Stored), i.Stored);
  await p.screenshot({ path: out('info-panel.png') });

  await p.focus('#note-body'); await p.keyboard.press('End'); await p.keyboard.type(' more'); await sleep(300);
  check('updates live while typing', Number((await info()).Words) === Number(i.Words) + 1);
  await p.click('#btn-pin'); await sleep(200);
  await p.click('#btn-info'); await sleep(150);
  check('pinned updates', (await info()).Pinned === 'Yes');

  await p.keyboard.press('Escape'); await sleep(200);
  check('Esc closes the panel first', !(await open()) && (await p.$eval('#dlg-note', (d) => d.open)));
  await p.click('#btn-info'); await sleep(150);
  const fitsNow = await p.evaluate(() => { const a = document.getElementById('note-info').getBoundingClientRect(); const d = document.getElementById('dlg-note').getBoundingClientRect(); return a.top >= d.top - 1 && a.bottom <= d.bottom + 1; });
  check('panel fits inside the note dialog', fitsNow);
  await p.click('.nd-meta'); await sleep(150);
  check('click elsewhere closes the panel', !(await open()));
  await p.click('#btn-info'); await sleep(150);
  await p.keyboard.press('Escape'); await sleep(150);
  await p.keyboard.press('Escape'); await sleep(400);
  check('second Esc closes the note', !(await p.$eval('#dlg-note', (d) => d.open)));
  await (await p.$('.card-note')).click(); await sleep(500);
  check('panel closed when a note is reopened', !(await open()));

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
