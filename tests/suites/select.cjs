// Multi-select, scroll restore and Ctrl+A test (production build + real headers + Firebase fakes).
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
(async () => {
  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 1280, height: 800 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(500);
  await p.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await p.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await p.click('#form-setup [name=ack]');
  await p.click('#form-setup [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });

  // make 24 notes with a few lines each so the home page scrolls
  for (let i = 0; i < 24; i++) {
    await p.keyboard.down('Alt'); await p.keyboard.press('KeyN'); await p.keyboard.up('Alt');
    await sleep(120);
    await p.keyboard.type(`Note ${i}\nline two\nline three\nline four`);
    await p.keyboard.press('Escape'); await sleep(150);
  }
  await sleep(500);
  const count = await p.$$eval('#home .card-note', (c) => c.length);
  check('24 notes created', count === 24, String(count));

  // ---- scroll position kept after opening and closing a note
  await p.evaluate(() => { document.getElementById('home').scrollTop = 600; });
  await sleep(200);
  const before = await p.$eval('#home', (e) => e.scrollTop);
  const target = await p.evaluateHandle(() => [...document.querySelectorAll('#home .card-note')].find((c) => { const r = c.getBoundingClientRect(); return r.top > 120 && r.bottom < 760; }));
  const tid = await target.evaluate((c) => c.dataset.id);
  const card = () => p.$(`.card-note[data-id="${tid}"]`);
  await target.click(); await sleep(500);
  check('note opened (view)', await p.$eval('#dlg-note', (d) => d.open));
  // edit something so the list re-renders on close
  await p.keyboard.down('Alt'); await p.keyboard.press('KeyP'); await p.keyboard.up('Alt'); await sleep(100);
  await p.keyboard.type(' edited'); await sleep(200);
  await p.keyboard.press('Escape'); await sleep(500);
  const after = await p.$eval('#home', (e) => e.scrollTop);
  check('scroll position kept after closing the note', Math.abs(after - before) < 2, `${before} → ${after}`);
  const c2 = await p.evaluateHandle(() => [...document.querySelectorAll('#home .card-note')].find((c) => { const r = c.getBoundingClientRect(); return r.top > 120 && r.bottom < 760; }));
  const before2 = await p.$eval('#home', (e) => e.scrollTop);
  await c2.click({ count: 2 }); await sleep(400);
  check('double-click opened edit mode', await p.$eval('#note-body', (t) => document.activeElement === t));
  await p.click('#btn-close'); await sleep(500);
  const after2 = await p.$eval('#home', (e) => e.scrollTop);
  check('scroll kept after double-click edit + close button', before2 > 0 && Math.abs(after2 - before2) < 2, `${before2} → ${after2}`);

  // ---- Ctrl+A inside a note selects only the note
  await (await card()).click(); await sleep(500);
  await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control');
  let sel = await p.evaluate(() => { const s = getSelection(); const r = s.rangeCount && s.getRangeAt(0); return { text: s.toString(), inPreview: !!r && document.getElementById('preview').contains(r.commonAncestorContainer) || r.commonAncestorContainer === document.getElementById('preview') }; });
  check('Ctrl+A in view mode selects only the note text', sel.inPreview && /Note \d+/.test(sel.text) && !/notes/.test(sel.text) && !/End-to-end/.test(sel.text), JSON.stringify(sel.text.slice(0, 60)));
  await p.keyboard.down('Alt'); await p.keyboard.press('KeyP'); await p.keyboard.up('Alt'); await sleep(100);
  await p.focus('#btn-close');
  await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control');
  sel = await p.evaluate(() => { const t = document.getElementById('note-body'); return { active: document.activeElement === t, all: t.selectionStart === 0 && t.selectionEnd === t.value.length, len: t.value.length }; });
  check('Ctrl+A in edit mode selects the note body', sel.active && sel.all, JSON.stringify(sel));
  await p.focus('#note-title');
  await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control');
  sel = await p.evaluate(() => { const t = document.getElementById('note-title'); return document.activeElement === t && t.selectionEnd === t.value.length; });
  check('Ctrl+A in the title still selects just the title', sel);
  await p.keyboard.press('Escape'); await sleep(400);

  // ---- multi-select
  await p.evaluate(() => { document.getElementById('home').scrollTop = 0; });
  await sleep(100);
  const cards = await p.$$('#home .card-note');
  await cards[0].hover(); await sleep(150);
  const checkVisible = await p.$eval('#home .card-note .cn-check', (e) => getComputedStyle(e).opacity);
  check('✓ shows on hover', Number(checkVisible) > 0.9, checkVisible);
  await p.click('#home .card-note .cn-check'); await sleep(300);
  check('clicking ✓ selects without opening', !(await p.$eval('#dlg-note', (d) => d.open)) && (await p.$$eval('.card-note.selected', (c) => c.length)) === 1);
  check('selection bar shows count', !(await p.$eval('#selbar', (e) => e.hidden)) && (await p.$eval('#sel-count', (e) => e.textContent)) === '1 selected');
  await cards[1].click(); await sleep(300);
  check('plain click toggles while selecting', (await p.$eval('#sel-count', (e) => e.textContent)) === '2 selected' && !(await p.$eval('#dlg-note', (d) => d.open)));
  await cards[1].click(); await sleep(300);
  check('click again unselects', (await p.$eval('#sel-count', (e) => e.textContent)) === '1 selected');
  // range follows reading order (sorted), not masonry DOM order: pick the 5th note in sort order
  await p.keyboard.press('Escape'); await sleep(100);
  await p.keyboard.down('Control'); await cards[0].click(); await p.keyboard.up('Control'); await sleep(150); // anchor
  const firstId = await p.$eval('.card-note.selected', (c) => c.dataset.id);
  const fifth = await p.evaluate((first) => {
    const cards = [...document.querySelectorAll('#home .card-note')];
    const sorted = cards.map((c) => ({ id: c.dataset.id, t: +new Date(c.querySelector('time').getAttribute('datetime')) })).sort((a, b) => b.t - a.t).map((x) => x.id);
    return sorted[sorted.indexOf(first) + 4];
  }, firstId);
  await p.keyboard.down('Shift'); await p.click(`.card-note[data-id="${fifth}"]`); await p.keyboard.up('Shift'); await sleep(300);
  const shownOrder = await p.evaluate(() => [...document.querySelectorAll('.card-note.selected')].length);
  check('Shift+click selects a range (in reading order)', shownOrder === 5, String(shownOrder));
  await p.keyboard.press('Escape'); await sleep(300);
  check('Esc clears the selection (does not lock)', (await p.$eval('#selbar', (e) => e.hidden)) && !(await p.$eval('#screen-app', (e) => e.hidden)) && (await p.$$eval('.card-note.selected', (c) => c.length)) === 0);
  await p.keyboard.down('Control'); await cards[2].click(); await p.keyboard.up('Control'); await sleep(300);
  check('Ctrl+click starts selecting', (await p.$eval('#sel-count', (e) => e.textContent)) === '1 selected');
  await p.click('#sel-clear'); await sleep(200);

  // Ctrl+A on home → select all
  await p.click('#home', { offset: { x: 5, y: 5 } }).catch(() => {});
  await p.evaluate(() => document.activeElement.blur());
  await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control'); await sleep(300);
  check('Ctrl+A on home selects all notes', (await p.$eval('#sel-count', (e) => e.textContent)) === '24 selected');
  const pageSel = await p.evaluate(() => getSelection().toString().length);
  check('…and no page text gets selected', pageSel === 0, String(pageSel));
  await p.screenshot({ path: out('sel-1-all.png') });
  await p.keyboard.press('Escape'); await sleep(200);

  // pin 3
  for (const i of [5, 6, 7]) { await p.keyboard.down('Control'); await (await p.$$('#home .card-note'))[i].click(); await p.keyboard.up('Control'); await sleep(150); }
  const pinIds = await p.$$eval('.card-note.selected', (c) => c.map((x) => x.dataset.id));
  await p.click('#sel-pin'); await sleep(600);
  const pinnedIds = await p.$$eval('#grid-pinned .card-note', (c) => c.map((x) => x.dataset.id));
  check('pin selected → moved to Pinned', pinIds.length === 3 && pinIds.every((id) => pinnedIds.includes(id)) && pinnedIds.length === 3, `${pinnedIds.length}`);
  check('selection cleared after action', await p.$eval('#selbar', (e) => e.hidden));
  // select the 3 pinned → button says Unpin
  for (const id of pinIds) { await p.keyboard.down('Control'); await p.click(`.card-note[data-id="${id}"]`); await p.keyboard.up('Control'); await sleep(120); }
  check('all-pinned selection shows Unpin', (await p.$eval('#sel-pin', (e) => e.title)) === 'Unpin');
  await p.click('#sel-pin'); await sleep(600);
  check('unpin selected', (await p.$$eval('#grid-pinned .card-note', (c) => c.length)) === 0);

  // export menu
  await p.keyboard.down('Control'); await (await p.$$('#home .card-note'))[0].click(); await (await p.$$('#home .card-note'))[1].click(); await p.keyboard.up('Control'); await sleep(200);
  await p.evaluate(() => {
    window.__dl = [];
    const blobs = new Map();
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { const u = orig(b); blobs.set(u, b); return u; };
    HTMLAnchorElement.prototype.click = function () { if (this.download) blobs.get(this.href).text().then((t) => window.__dl.push({ name: this.download, text: t })); };
  });
  await p.click('#sel-export'); await sleep(200);
  check('export menu opens', !(await p.$eval('#sel-export-menu', (e) => e.hidden)));
  await p.screenshot({ path: out('sel-2-menu.png') });
  await p.keyboard.press('Escape'); await sleep(150);
  check('Esc closes the menu first, keeps selection', (await p.$eval('#sel-export-menu', (e) => e.hidden)) && (await p.$eval('#sel-count', (e) => e.textContent)) === '2 selected');
  await p.click('#sel-export'); await sleep(150);
  await p.click('[data-sel-export="all-json"]'); await sleep(300);
  await p.click('#confirm-ok'); await sleep(800);
  const dls = await p.evaluate(() => window.__dl);
  const exported = dls[0] ? JSON.parse(dls[0].text) : null;
  check('JSON export has only the 2 selected notes', dls.length === 1 && dls[0].name.includes('2-selected') && exported?.length === 2, dls.map((d) => d.name).join(','));
  // encrypted backup of 1 selected
  await p.keyboard.down('Control'); await (await p.$$('#home .card-note'))[3].click(); await p.keyboard.up('Control'); await sleep(150);
  await p.click('#sel-export'); await sleep(150);
  await p.click('[data-sel-export="encrypted"]'); await sleep(900);
  const enc = await p.evaluate(() => window.__dl[1]);
  const encJ = enc ? JSON.parse(enc.text) : null;
  check('encrypted backup of the selection: 1 ciphertext note, no plaintext', encJ?.format === 'vault-notes-encrypted-backup' && encJ.notes.length === 1 && !!encJ.notes[0].ct && !/Note \d/.test(enc.text), enc?.name);

  // delete + undo
  await p.keyboard.down('Control'); for (const i of [0, 1, 2]) { await (await p.$$('#home .card-note'))[i].click(); await sleep(100); } await p.keyboard.up('Control');
  await p.click('#sel-delete'); await sleep(500);
  check('delete selected removes 3', (await p.$$eval('#home .card-note', (c) => c.length)) === 21);
  const toastTxt = await p.$eval('.toast.has-action span', (e) => e.textContent).catch(() => '');
  check('one toast "3 notes deleted."', toastTxt === '3 notes deleted.', toastTxt);
  await p.click('.toast-action'); await sleep(600);
  check('Undo restores all 3', (await p.$$eval('#home .card-note', (c) => c.length)) === 24);

  // search narrows: hidden notes drop out of the selection
  await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control'); await sleep(200);
  await p.click('#sel-clear'); await sleep(100);
  await p.click('#search'); await p.keyboard.type('Note 1'); await sleep(600);
  await p.evaluate(() => document.activeElement.blur());
  await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control'); await sleep(200);
  const shown = await p.$$eval('#home .card-note', (c) => c.length);
  check('Ctrl+A while searching selects only the matches', (await p.$eval('#sel-count', (e) => e.textContent)) === `${shown} selected` && shown < 24, `${shown}`);
  await p.keyboard.press('Escape'); await sleep(100);
  await p.click('#search-clear'); await sleep(300);

  // lock clears selection
  await p.keyboard.down('Control'); await (await p.$$('#home .card-note'))[0].click(); await p.keyboard.up('Control'); await sleep(100);
  await p.click('#btn-brand').catch(() => {});
  await p.evaluate(() => document.getElementById('sel-clear')); // bar covers the logo: use Alt+L
  await p.keyboard.down('Alt'); await p.keyboard.press('KeyL'); await p.keyboard.up('Alt'); await sleep(1200);
  check('lock hides the selection bar', await p.$eval('#selbar', (e) => e.hidden));

  // ---- mobile: long-press selects, tap toggles
  const m = await b.newPage();
  await m.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' });
  m.on('pageerror', (e) => errors.push('mobile: ' + e.message));
  await m.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(500);
  await m.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await m.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await m.click('#form-setup [name=ack]');
  await m.click('#form-setup [type=submit]');
  await m.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  for (let i = 0; i < 3; i++) {
    await m.tap('#btn-fab'); await sleep(200);
    await m.keyboard.type(`Phone ${i}`); await m.keyboard.press('Escape'); await sleep(200);
  }
  await sleep(300);
  const box = await (await m.$('#home .card-note')).boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await m.touchscreen.touchStart(cx, cy); await sleep(650); await m.touchscreen.touchEnd(); await sleep(300);
  check('mobile: long-press selects', (await m.$$eval('.card-note.selected', (c) => c.length)) === 1 && !(await m.$eval('#dlg-note', (d) => d.open)));
  const second = await m.$$('#home .card-note');
  await second[1].tap(); await sleep(300);
  check('mobile: tap toggles while selecting', (await m.$$eval('.card-note.selected', (c) => c.length)) === 2);
  await m.screenshot({ path: out('sel-3-mobile.png') });
  await m.tap('#sel-clear'); await sleep(200);
  await second[1].tap(); await sleep(600);
  check('mobile: tap opens again after clearing', await m.$eval('#dlg-note', (d) => d.open));

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
