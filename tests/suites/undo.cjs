// Undo/redo + character/word count test (harness: real app + in-memory Firebase fakes).
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };

(async () => {
  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 1280, height: 860 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'networkidle0', timeout: 60000 });
  await sleep(600);
  await p.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await p.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await p.click('#form-setup [name=ack]');
  await p.click('#form-setup [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });

  const body = () => p.$eval('#note-body', (e) => e.value);
  const stats = () => p.$eval('#note-stats', (e) => e.textContent);
  const undoDisabled = () => p.$eval('#btn-undo', (e) => e.disabled);
  const ctrl = async (key, shift = false) => {
    await p.keyboard.down('Control'); if (shift) await p.keyboard.down('Shift');
    await p.keyboard.press(key);
    if (shift) await p.keyboard.up('Shift'); await p.keyboard.up('Control');
    await sleep(150);
  };

  await p.click('#btn-fab'); await sleep(200);
  check('undo disabled on a fresh note', await undoDisabled());
  await p.keyboard.type('Hello world');
  await sleep(1300);                      // idle gap -> next typing is a new step
  await p.keyboard.type(' again');
  await sleep(200);
  check('counts shown', (await stats()) === '17 chars · 3 words', await stats());

  await ctrl('KeyZ');
  check('Ctrl+Z undoes the last burst', (await body()) === 'Hello world', JSON.stringify(await body()));
  await ctrl('KeyZ');
  check('Ctrl+Z again back to empty', (await body()) === '');
  check('undo disabled at start', await undoDisabled());
  await ctrl('KeyY');
  check('Ctrl+Y redoes', (await body()) === 'Hello world');
  await ctrl('KeyZ', true);
  check('Ctrl+Shift+Z redoes', (await body()) === 'Hello world again');
  check('redo disabled at end', await p.$eval('#btn-redo', (e) => e.disabled));

  // toolbar action is its own step
  await p.keyboard.down('Shift'); for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowLeft'); await p.keyboard.up('Shift');
  await sleep(200);
  check('selection stats shown', (await stats()).startsWith('Selected 5 chars · 1 word of 17 chars'), await stats());
  await p.click('#toolbar [data-md=bold]'); await sleep(200);
  check('bold applied', (await body()) === 'Hello world **again**');
  await p.click('#btn-undo'); await sleep(200);
  check('undo button reverts toolbar step only', (await body()) === 'Hello world again', JSON.stringify(await body()));
  await p.click('#btn-redo'); await sleep(200);

  // title is undoable too
  await p.click('#note-title'); await p.keyboard.type('Greeting'); await sleep(1200);
  await ctrl('KeyZ');
  check('title change undone', (await p.$eval('#note-title', (e) => e.value)) === '');
  await ctrl('KeyY');

  // checkbox tick in view mode is undoable
  await p.click('#note-body');
  await p.keyboard.press('End'); await p.keyboard.press('Enter'); await p.keyboard.type('- [ ] task one');
  await sleep(1200);
  await p.click('#btn-mode'); await sleep(300); // -> view
  await p.click('#preview input[type=checkbox]'); await sleep(200);
  check('checkbox ticked', (await body()).includes('- [x] task one'));
  await ctrl('KeyZ');
  check('Ctrl+Z in view mode unticks', (await body()).includes('- [ ] task one') && !!(await p.$('#preview input[type=checkbox]:not(:checked)')));

  // emoji / Hindi count as one char / one word each
  await p.click('#btn-mode'); await sleep(200);
  await p.click('#note-body');
  await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control');
  await p.keyboard.type('नमस्ते 👍🏽 ok');
  await sleep(300);
  check('graphemes + any-script words', (await stats()) === '8 chars · 2 words', await stats());

  // history survives close/reopen within the session, then is wiped by lock
  await sleep(1200);
  await p.keyboard.press('Escape'); await sleep(400);
  await (await p.$('.card-note')).click({ count: 2 }); await sleep(500);
  check('history kept after reopening the note', !(await undoDisabled()));
  await ctrl('KeyZ');
  check('undo works after reopen', (await body()) !== 'नमस्ते 👍🏽 ok');
  await ctrl('KeyY');
  await p.keyboard.press('Escape'); await sleep(400);
  await p.click('#btn-brand'); await sleep(2800);
  await p.type('#form-unlock [name=passphrase]', 'violet tractor ocean pencil 42');
  await p.click('#form-unlock [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  await sleep(500);
  await (await p.$('.card-note')).click({ count: 2 }); await sleep(500);
  check('history wiped by lock', await undoDisabled());
  check('nothing written to storage', await p.evaluate(() => !Object.values(localStorage).some((v) => v.includes('Hello') || v.includes('task one'))));

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
