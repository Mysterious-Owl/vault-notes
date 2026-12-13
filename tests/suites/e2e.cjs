// End-to-end UI test against the harness (real app code + in-memory Firebase fakes).
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const browser = await launch({ args: ['--no-first-run', '--no-default-browser-check'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 860 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  const $eval = (sel, fn) => page.$eval(sel, fn);
  const visible = () => page.evaluate(() => [...document.querySelectorAll('section.screen')].filter((s) => !s.hidden).map((s) => s.id.replace('screen-', '')));
  const noteDocs = () => page.evaluate(() => [...window.__store.keys()].filter((k) => k.includes('/notes/')).length);
  const dlgOpen = () => page.evaluate(() => document.getElementById('dlg-note').open);
  const mode = () => page.evaluate(() => document.getElementById('panes').dataset.view);
  const cards = () => page.$$('.card-note');

  await page.goto(BASE + '/', { waitUntil: 'networkidle0', timeout: 60000 });
  await sleep(800);
  check('vault setup screen shown', (await visible()).includes('vault'));

  // ---- create vault
  await page.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await page.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await page.click('#form-setup [name=ack]');
  await page.click('#form-setup [type=submit]');
  await page.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  check('app home shown after vault creation', true);
  await sleep(300);
  await page.screenshot({ path: out('e2e-1-empty-home.png') });

  // ---- top bar: no composer, no lock button, search expands with a second line
  check('composer bar removed', !(await page.$('#composer')) && !(await page.$('#btn-compose')));
  check('lock button removed (logo locks)', !(await page.$('#btn-lock')) && !!(await page.$('#btn-brand')));
  check('layout button moved to settings', !(await page.$('#btn-layout')) && !!(await page.$('#set-layout')));
  const searchW = () => page.$eval('#search-box', (e) => e.getBoundingClientRect().width);
  const searchL = () => page.$eval('#search-box', (e) => Math.round(e.getBoundingClientRect().left));
  const w0 = await searchW();
  const l0 = await searchL();
  check('search collapsed initially', await page.$eval('#search-meta', (e) => e.hidden));
  check('scope pill removed', !(await page.$('#opt-scope')));
  check('clear ✕ hidden while empty', await page.$eval('#search-clear', (e) => e.hidden));
  await page.click('#search');
  await sleep(90);
  const wMid = await searchW();
  await sleep(400);
  const w1 = await searchW();
  check('search expands on click', w1 > w0 + 50, `${Math.round(w0)}px -> ${Math.round(w1)}px`);
  check('expansion is animated (mid-way width in between)', wMid > w0 + 5 && wMid < w1 - 5, `${Math.round(w0)} → ${Math.round(wMid)} → ${Math.round(w1)}`);
  check('grows left to right (left edge fixed)', (await searchL()) === l0, `left ${l0} → ${await searchL()}`);
  check('second line shown in top panel', await page.$eval('#search-meta', (e) => !e.hidden && !!e.closest('#topbar')));
  await page.screenshot({ path: out('e2e-1b-search-open.png') });
  await page.click('#home');
  await sleep(400);
  check('empty search collapses on blur', (await page.$eval('#search-meta', (e) => e.hidden)) && (await searchW()) < w1);

  // ---- empty note is not saved
  await page.click('#btn-fab');
  await sleep(250);
  check('composer opens dialog in edit mode', (await dlgOpen()) && (await mode()) === 'edit');
  await page.keyboard.press('Escape');
  await sleep(300);
  check('Esc closes the note', !(await dlgOpen()));
  check('empty note not saved', (await noteDocs()) === 0, `docs=${await noteDocs()}`);
  check('still unlocked after closing note', (await visible()).includes('app'));

  // ---- whitespace-only note not saved
  await page.click('#btn-fab');
  await sleep(200);
  await page.keyboard.type('   \n  ');
  await sleep(1300);
  await page.keyboard.press('Escape');
  await sleep(300);
  check('whitespace-only note not saved', (await noteDocs()) === 0);

  // ---- create real notes
  async function createNote(title, body) {
    await page.click('#btn-fab');
    await sleep(200);
    if (title) { await page.click('#note-title'); await page.keyboard.type(title); await page.click('#note-body'); }
    await page.keyboard.type(body);
    await sleep(1200);
    await page.keyboard.press('Escape');
    await sleep(400);
  }
  await createNote('Shopping', '- [ ] milk\n- [ ] eggs\n\ncard ||4111 1111 1111 1111|| ok');
  check('note saved after typing', (await noteDocs()) === 1);
  check('card rendered on home', (await cards()).length === 1);
  await createNote('', 'Plain note with **bold** text and a link https://example.com');
  await createNote('Long', 'line\n'.repeat(60) + 'needle at the end');
  await createNote('Slow', 'a'.repeat(40) + 'b');
  check('4 notes saved', (await noteDocs()) === 4, `docs=${await noteDocs()}`);
  await page.screenshot({ path: out('e2e-2-home-grid.png') });

  // ---- single click = view mode, tick checkbox
  const shoppingCard = async () => {
    for (const c of await cards()) if ((await c.evaluate((e) => e.textContent)).includes('Shopping')) return c;
    return null;
  };
  await (await shoppingCard()).click();
  await sleep(500);
  check('single click opens view mode', (await dlgOpen()) && (await mode()) === 'preview');
  const boxes = await page.$$('#preview input[type=checkbox]');
  check('checkboxes rendered in view mode', boxes.length === 2);
  await boxes[0].click();
  await sleep(200);
  const bodyAfterTick = await $eval('#note-body', (e) => e.value);
  check('ticking updates the markdown', bodyAfterTick.startsWith('- [x] milk'), JSON.stringify(bodyAfterTick.slice(0, 20)));
  const secretBlurred = await $eval('#preview .secret', (e) => !e.classList.contains('revealed'));
  check('secret hidden in view mode', secretBlurred);
  await page.screenshot({ path: out('e2e-3-view-dialog.png') });
  await page.keyboard.press('Escape');
  await sleep(1300);

  // ---- double click = edit mode
  await (await shoppingCard()).click({ count: 2 });
  await sleep(500);
  check('double click opens edit mode', (await dlgOpen()) && (await mode()) === 'edit');
  await page.screenshot({ path: out('e2e-4-edit-dialog.png') });
  await page.keyboard.press('Escape');
  await sleep(300);

  // ---- double-click inside view switches to edit
  await (await shoppingCard()).click();
  await sleep(500);
  const p = await page.$('#preview p');
  await p.click({ count: 2 });
  await sleep(300);
  check('double-click in view switches to edit', (await mode()) === 'edit');
  await page.keyboard.press('Escape');
  await sleep(300);

  // ---- search: plain
  await page.click('#search');
  await page.keyboard.type('milk');
  await sleep(700);
  let status = await $eval('#search-status', (e) => e.textContent);
  check('plain search finds 1 note', status.startsWith('1 note'), status);
  check('grid filtered to 1 card', (await cards()).length === 1);
  check('match highlighted with <mark>', !!(await page.$('.card-note mark')));
  await page.screenshot({ path: out('e2e-5-search.png') });

  // ---- search: regex (secrets are always searched) + clear ✕
  await page.click('#opt-regex');
  await page.click('#search', { clickCount: 3 });
  await page.keyboard.type('\\d{4}');
  await sleep(700);
  status = await $eval('#search-status', (e) => e.textContent);
  check('regex \\d{4} finds the card number (inside a secret)', status.startsWith('1 note · 4 matches'), status);
  check('matches in secrets stay masked in snippets', !!(await page.$('.card-note .ni-secret.hit')) && !(await page.$$eval('.card-note', (c) => c.map((x) => x.textContent).join())).includes('4111'));
  check('clear ✕ shown with text', await page.$eval('#search-clear', (e) => !e.hidden));
  await page.click('#search-clear');
  await sleep(300);
  check('✕ clears the search and keeps focus', (await $eval('#search', (e) => e.value)) === '' && (await page.evaluate(() => document.activeElement?.id)) === 'search' && (await cards()).length === 4);
  check('✕ stays while the box is focused', await page.$eval('#search-clear', (e) => !e.hidden));
  await page.click('#search-clear'); await sleep(300);
  check('✕ on an empty box leaves search mode', (await page.evaluate(() => document.activeElement?.id)) !== 'search' && await page.$eval('#search-clear', (e) => e.hidden) && await page.$eval('#search-meta', (e) => e.hidden));

  // ---- invalid regex
  await page.click('#search', { clickCount: 3 });
  await page.keyboard.type('(');
  await sleep(400);
  check('invalid regex marks box red', await $eval('#search-box', (e) => e.classList.contains('invalid')));

  // ---- catastrophic regex is stopped, UI stays responsive
  await page.click('#search', { clickCount: 3 });
  await page.keyboard.type('(a+)+$');
  await sleep(2600);
  status = await $eval('#search-status', (e) => e.textContent);
  check('runaway regex stopped by worker timeout', status.startsWith('Too slow'), status);
  const t0 = Date.now();
  await page.evaluate(() => 1 + 1);
  check('UI responsive during runaway regex', Date.now() - t0 < 500);

  // ---- open note from search and navigate matches
  await page.click('#search', { clickCount: 3 });
  await page.keyboard.type('line');
  await sleep(700);
  await page.keyboard.press('Enter');
  await sleep(600);
  check('Enter in search opens matching note', await dlgOpen());
  const fc1 = await $eval('#find-count', (e) => e.textContent);
  await page.keyboard.down('Alt'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Alt');
  await sleep(200);
  const fc2 = await $eval('#find-count', (e) => e.textContent);
  check('find bar counts and navigates', fc1 === '1 of 60' && fc2 === '2 of 60', `${fc1} -> ${fc2}`);
  await page.screenshot({ path: out('e2e-6-find-in-note.png') });
  await page.keyboard.press('Escape');
  await sleep(300);
  // clear search: Esc clears, second Esc leaves box
  await page.click('#search');
  await page.keyboard.press('Escape');
  await sleep(300);
  check('Esc clears search', (await $eval('#search', (e) => e.value)) === '' && (await cards()).length === 4);
  check('Esc in search does not lock', (await visible()).includes('app'));
  await page.keyboard.press('Escape'); // leaves the box
  await sleep(100);
  check('second Esc only blurs search', (await visible()).includes('app'));

  // ---- delete with undo
  await (await shoppingCard()).click();
  await sleep(500);
  await page.click('#btn-delete');
  await sleep(400);
  check('delete removes note', (await noteDocs()) === 3 && (await cards()).length === 3);
  await page.screenshot({ path: out('e2e-7-undo-toast.png') });
  await page.click('.toast-action');
  await sleep(600);
  check('undo restores note', (await noteDocs()) === 4 && !!(await shoppingCard()));

  // ---- emptying an existing note deletes it (with undo)
  await (await shoppingCard()).click({ count: 2 });
  await sleep(500);
  await page.click('#note-title', { clickCount: 3 }); await page.keyboard.press('Backspace');
  await page.click('#note-body');
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await sleep(300);
  await page.keyboard.press('Escape');
  await sleep(500);
  check('emptied note deleted on close', (await noteDocs()) === 3);
  await page.click('.toast-action');
  await sleep(600);
  const restored = await shoppingCard();
  check('undo restores original content', !!restored);

  // ---- layout (in Settings)
  const setLayout = async (kind) => {
    await page.click('#btn-settings'); await sleep(300);
    await page.click(`#set-layout [data-layout=${kind}]`); await sleep(200);
    await page.click('#settings-close'); await sleep(300);
  };
  await setLayout('list');
  check('list layout = 1 column', (await $eval('#grid-others', (e) => e.dataset.cols)) === '1');
  await page.screenshot({ path: out('e2e-8-list-layout.png') });
  await setLayout('grid');

  // ---- mobile viewport
  await page.setViewport({ width: 390, height: 844 });
  await sleep(400);
  await page.screenshot({ path: out('e2e-9-mobile-home.png') });
  await (await shoppingCard()).click();
  await sleep(500);
  await page.screenshot({ path: out('e2e-10-mobile-note.png') });
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.setViewport({ width: 1280, height: 860 });

  // ---- Esc on home locks
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Escape');
  await sleep(2800);
  check('Esc on home locks the vault', (await visible()).includes('vault'));
  check('decrypted cards wiped on lock', (await page.$$('.card-note')).length === 0);

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS:\n' + errors.join('\n') : 'no page errors');
  await browser.close();
})().catch((e) => { console.error('E2E CRASH', e); process.exit(1); });
