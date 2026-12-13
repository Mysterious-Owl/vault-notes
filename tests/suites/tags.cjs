// Tags (in the ⓘ panel, with suggestions), tag search, Back leaves search, tap-a-line to tick,
// and no keyboard when viewing a note.
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
(async () => {
  const b = await launch();
  const m = await b.newPage();
  const errors = []; m.on('pageerror', (e) => errors.push(e.message));
  m.on('console', (x) => { if (x.type() === 'error') errors.push('console: ' + x.text()); });
  await m.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' });
  await m.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(500);
  await m.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await m.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await m.click('#form-setup [name=ack]');
  await m.click('#form-setup [type=submit]');
  await m.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });

  const chips = () => m.$$eval('#tag-chips .tag-name', (c) => c.map((x) => x.textContent));
  const sugg = () => m.$$eval('#tag-suggest li', (c) => c.map((x) => x.textContent));
  const visible = (sel) => m.$eval(sel, (e) => !!e.offsetParent);

  // note 1
  await m.tap('#btn-fab'); await sleep(250);
  await m.evaluate(() => { const t = document.getElementById('note-body'); t.value = '- [ ] milk\n- [ ] eggs'; t.dispatchEvent(new Event('input', { bubbles: true })); });
  await m.focus('#note-title'); await m.keyboard.type('Shopping');
  check('tags are not on the note page', !(await visible('#tag-input')));
  await m.tap('#btn-info'); await sleep(200);
  check('tags editor is in the ⓘ panel', await visible('#tag-input') && await m.$eval('#note-info', (p) => p.contains(document.getElementById('tag-input'))));
  await m.tap('#tag-input'); await sleep(100);
  await m.keyboard.type('#Groceries'); await m.keyboard.press('Enter'); await sleep(100);
  await m.keyboard.type('home,'); await sleep(100);
  check('tags added by Enter and comma (leading # dropped)', JSON.stringify(await chips()) === '["Groceries","home"]', JSON.stringify(await chips()));
  await m.keyboard.type('groceries'); await m.keyboard.press('Enter'); await sleep(100);
  check('duplicate (any case) ignored', (await chips()).length === 2);
  await m.evaluate(() => { document.getElementById('tag-input').value = ''; });
  await m.keyboard.press('Backspace'); await sleep(100);
  check('Backspace on empty removes the last tag', JSON.stringify(await chips()) === '["Groceries"]');
  await m.keyboard.type('home'); await m.keyboard.press('Enter'); await sleep(100);
  await m.keyboard.press('Escape'); await sleep(100);
  check('Esc in the tag box keeps the note (and panel) open', await m.$eval('#dlg-note', (d) => d.open) && await visible('#note-info'));
  await m.goBack(); await sleep(500);
  const cardTags = await m.$$eval('.card-note .cn-tags li', (c) => c.map((x) => x.textContent));
  check('tags shown on the card', JSON.stringify(cardTags) === '["Groceries","home"]', JSON.stringify(cardTags));

  // note 2: suggestions
  await m.tap('#btn-fab'); await sleep(250);
  await m.keyboard.type('bank stuff');
  await m.tap('#btn-info'); await sleep(150);
  await m.tap('#tag-input'); await sleep(150);
  check('focus shows existing tags', JSON.stringify((await sugg()).sort()) === '["Groceries","home"]', JSON.stringify(await sugg()));
  await m.keyboard.type('gro'); await sleep(100);
  check('typing narrows suggestions', JSON.stringify(await sugg()) === '["Groceries"]', JSON.stringify(await sugg()));
  await m.keyboard.press('Enter'); await sleep(100);
  check('Enter picks the highlighted suggestion', JSON.stringify(await chips()) === '["Groceries"]');
  check('already-used tag not suggested again', !(await sugg()).includes('Groceries'));
  await m.keyboard.type('ho'); await sleep(100);
  await m.tap('#tag-suggest li'); await sleep(150);
  check('tapping a suggestion adds it', JSON.stringify(await chips()) === '["Groceries","home"]');
  await m.tap('#tag-chips .tag-x'); await sleep(150);
  check('✕ on a chip removes it and keeps typing focus', JSON.stringify(await chips()) === '["home"]' && (await m.evaluate(() => document.activeElement.id)) === 'tag-input');
  await m.keyboard.type('Finance'); await m.keyboard.press('Enter'); await sleep(100);
  await m.evaluate(() => document.activeElement.blur());
  await m.goBack(); await sleep(500);

  // search finds tags; matching tag highlighted on the card
  await m.tap('#search'); await sleep(200);
  await m.keyboard.type('finance'); await sleep(600);
  const found = await m.$$eval('.card-note', (cs) => cs.map((c) => c.textContent));
  check('search finds a note by its tag', found.length === 1 && found[0].includes('bank stuff'), String(found.length));
  check('matching tag highlighted on the card', (await m.$$eval('.cn-tags li.hit', (l) => l.map((x) => x.textContent))).join() === 'Finance');
  // Back leaves search mode
  await m.goBack(); await sleep(400);
  const st = await m.evaluate(() => ({ open: document.getElementById('topbar').classList.contains('search-open'), q: document.getElementById('search').value, cards: document.querySelectorAll('.card-note').length, app: !document.getElementById('screen-app').hidden }));
  check('Back leaves search mode (cleared, all notes back)', !st.open && st.q === '' && st.cards === 2 && st.app, JSON.stringify(st));
  // search → open a result → Back closes the note, keeps the search; Back again leaves search
  await m.tap('#search'); await sleep(200);
  await m.keyboard.type('groceries'); await sleep(600);
  await m.evaluate(() => document.activeElement.blur());
  await (await m.$('.card-note')).tap(); await sleep(600);
  await m.goBack(); await sleep(400);
  const st2 = await m.evaluate(() => ({ dlg: document.getElementById('dlg-note').open, q: document.getElementById('search').value }));
  check('Back from a search result returns to the results', !st2.dlg && st2.q === 'groceries', JSON.stringify(st2));
  await m.goBack(); await sleep(400);
  check('…and Back again leaves search', (await m.$eval('#search', (e) => e.value)) === '' && !(await m.$eval('#screen-app', (e) => e.hidden)));

  // tags survive lock + unlock (inside the encrypted payload)
  await m.keyboard.down('Alt'); await m.keyboard.press('KeyL'); await m.keyboard.up('Alt'); await sleep(1500);
  await m.type('#form-unlock [name=passphrase]', 'violet tractor ocean pencil 42').catch(() => {});
  await m.keyboard.press('Enter');
  await m.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  await sleep(800);
  const all = await m.$$eval('.card-note', (cs) => cs.map((c) => [...c.querySelectorAll('.cn-tags li')].map((x) => x.textContent).join(',')).sort());
  check('tags survive lock/unlock (decrypted from the payload)', JSON.stringify(all) === '["Groceries,home","home,Finance"]', JSON.stringify(all));

  // viewing a note: no text field focused (no keyboard)
  const shopping = (await m.evaluateHandle(() => [...document.querySelectorAll('.card-note')].find((c) => c.textContent.includes('Shopping')))).asElement();
  await shopping.tap(); await sleep(600);
  const act = await m.evaluate(() => ({ tag: document.activeElement.tagName, id: document.activeElement.id }));
  check('viewing a note focuses no text field (no keyboard)', act.tag !== 'INPUT' && act.tag !== 'TEXTAREA', JSON.stringify(act));

  // tap on the task text ticks it
  const line = (await m.evaluateHandle(() => [...document.querySelectorAll('#preview li.task span')].find((s) => s.textContent === 'eggs'))).asElement();
  await line.tap(); await sleep(300);
  check('tapping the line text ticks the checkbox', /- \[x\] eggs/.test(await m.$eval('#note-body', (t) => t.value)));
  const line2 = (await m.evaluateHandle(() => [...document.querySelectorAll('#preview li.task span')].find((s) => s.textContent === 'eggs'))).asElement();
  await line2.tap(); await sleep(300);
  check('tapping again unticks it', /- \[ \] eggs/.test(await m.$eval('#note-body', (t) => t.value)));
  await m.tap('#preview li.task input'); await sleep(300);
  check('the box itself still works', /- \[x\] milk/.test(await m.$eval('#note-body', (t) => t.value)));
  await m.tap('#btn-info'); await sleep(200);
  check('panel shows this note’s tags', JSON.stringify(await chips()) === '["Groceries","home"]', JSON.stringify(await chips()));
  await m.screenshot({ path: out('tags-1.png') });

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
