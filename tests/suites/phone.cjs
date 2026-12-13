// Phone batch: copy selection, smaller tick, select-all clamp, compact footer, Back closes,
// keyboard hides save line, search line overlays the gap, ✕ exits search.
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
(async () => {
  const b = await launch();
  const ctx = b.defaultBrowserContext();
  await ctx.overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const m = await b.newPage();
  const errors = []; m.on('pageerror', (e) => errors.push(e.message));
  m.on('console', (x) => { if (x.type() === 'error') errors.push('console: ' + x.text()); });
  const phone = (h) => m.emulate({ viewport: { width: 390, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' });
  await phone(844);
  await m.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(500);
  await m.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await m.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await m.click('#form-setup [name=ack]');
  await m.click('#form-setup [type=submit]');
  await m.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  for (const [t, body] of [['Alpha', 'first body'], ['Beta', 'second ||4111||'], ['Gamma', 'third']]) {
    await m.tap('#btn-fab'); await sleep(250);
    await m.keyboard.type(body);
    await m.focus('#note-title'); await m.keyboard.type(t);
    await m.keyboard.press('Escape'); await sleep(250);
  }
  await sleep(300);

  // search: cards don't move, option line is compact, ✕ exits on empty
  const cardTop = () => m.$eval('#home .card-note', (c) => Math.round(c.getBoundingClientRect().top));
  const top0 = await cardTop();
  await m.tap('#search'); await sleep(400);
  const top1 = await cardTop();
  const meta = await m.$eval('#search-meta', (e) => { const r = e.getBoundingClientRect(); return { h: Math.round(r.height), bottom: Math.round(r.bottom), hidden: e.hidden }; });
  check('opening search does not move the cards', top0 === top1, `${top0} → ${top1}`);
  check('option line is compact and ends above the first card', !meta.hidden && meta.h <= 28 && meta.bottom <= top1, JSON.stringify(meta));
  check('✕ shown on the empty, focused search', await m.$eval('#search-clear', (e) => !e.hidden));
  await m.screenshot({ path: out('p2-1-search.png') });
  await m.keyboard.type('Beta'); await sleep(500);
  check('search still filters', (await m.$$eval('#home .card-note', (c) => c.length)) === 1);
  await m.tap('#search-clear'); await sleep(300);
  check('✕ clears text, stays in search', (await m.$eval('#search', (e) => e.value)) === '' && (await m.evaluate(() => document.activeElement.id)) === 'search');
  await m.tap('#search-clear'); await sleep(400);
  check('✕ on empty exits search mode', (await m.evaluate(() => document.activeElement.id)) !== 'search' && (await m.$eval('#search-meta', (e) => e.hidden)) && !(await m.$eval('#topbar', (e) => e.classList.contains('search-open'))));
  check('brand + settings back', await m.$eval('#btn-settings', (e) => e.getBoundingClientRect().width > 20));

  // tick size
  const tick = await m.$eval('#home .card-note .cn-check', (e) => e.getBoundingClientRect().width);
  check('tick is smaller', tick <= 18, String(tick));

  // copy selection as plain text
  const box = await (await m.$('#home .card-note')).boundingBox();
  await m.touchscreen.touchStart(box.x + 40, box.y + 20); await sleep(650); await m.touchscreen.touchEnd(); await sleep(300);
  await m.tap('#sel-all'); await sleep(200);
  check('selection bar has Copy', !!(await m.$('#sel-copy')));
  await m.evaluate(() => { const w = navigator.clipboard.writeText.bind(navigator.clipboard); window.__clip = []; navigator.clipboard.writeText = (t) => { window.__clip.push(t); return w(t); }; });
  await m.tap('#sel-copy'); await sleep(500);
  const clip = await m.evaluate(() => window.__clip[0] || '');
  check('copied all 3 notes as one plain-text block', /# Gamma/.test(clip) && /# Beta/.test(clip) && /# Alpha/.test(clip) && (clip.match(/\n---\n/g) || []).length === 2, JSON.stringify(clip.slice(0, 80)));
  check('selection cleared after copy', await m.$eval('#selbar', (e) => e.hidden));
  const toastTxt = await m.$$eval('.toast', (t) => t.map((x) => x.textContent).join('|'));
  check('toast says copied + clipboard clears', /Copied 3 notes — clipboard clears in 30s/.test(toastTxt), toastTxt);

  // open a note: compact footer, icon-only edit, no close button
  await (await m.$$('#home .card-note'))[0].tap(); await sleep(600);
  check('note opened', await m.$eval('#dlg-note', (d) => d.open));
  const foot = await m.evaluate(() => {
    const f = document.querySelector('#dlg-note .nd-foot').getBoundingClientRect();
    const mode = document.getElementById('btn-mode');
    const close = document.getElementById('btn-close');
    return { h: Math.round(f.height), modeText: mode.textContent.trim(), modeLabel: mode.getAttribute('aria-label'), closeShown: close.getBoundingClientRect().width > 0 };
  });
  check('footer row is shorter', foot.h <= 46, String(foot.h));
  check('Edit is icon-only (labelled)', foot.modeText === '' && foot.modeLabel === 'Edit', JSON.stringify(foot));
  check('no Close button on the phone', !foot.closeShown);

  // select-all clamp in view mode: a whole-document selection is cut down to the note text
  await m.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.body); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await sleep(200);
  const sel = await m.evaluate(() => {
    const s = getSelection(); const r = s.getRangeAt(0);
    const p = document.getElementById('preview');
    return { inPreview: p.contains(r.commonAncestorContainer) || r.commonAncestorContainer === p, text: s.toString() };
  });
  check('page-wide "Select all" is kept inside the note', sel.inPreview && /first body|third|second/.test(sel.text) && !/End-to-end|notes/.test(sel.text), JSON.stringify(sel.text.slice(0, 60)));
  await m.evaluate(() => getSelection().removeAllRanges());

  // keyboard open in edit mode hides the save line
  await m.tap('#btn-mode'); await sleep(300);
  check('mode button now shows View', (await m.$eval('#btn-mode', (e) => e.getAttribute('aria-label'))) === 'View');
  await m.focus('#note-body');
  await phone(450); await sleep(500);
  check('keyboard open → save line hidden', await m.$eval('#dlg-note .nd-meta', (e) => getComputedStyle(e).display === 'none'));
  await m.screenshot({ path: out('p2-2-keyboard.png') });
  await phone(844); await sleep(500);
  check('keyboard closed → save line back', await m.$eval('#dlg-note .nd-meta', (e) => getComputedStyle(e).display !== 'none'));
  await m.evaluate(() => document.activeElement.blur());

  // Back closes the note (and only the note)
  await m.goBack(); await sleep(500);
  check('Back closes the note', !(await m.$eval('#dlg-note', (d) => d.open)) && !(await m.$eval('#screen-app', (e) => e.hidden)));
  await (await m.$$('#home .card-note'))[1].tap(); await sleep(600);
  await m.goBack(); await sleep(500);
  check('Back closes a second note too', !(await m.$eval('#dlg-note', (d) => d.open)) && !(await m.$eval('#screen-app', (e) => e.hidden)));
  // open → Esc (keyboard) → open → Back still works
  await (await m.$$('#home .card-note'))[0].tap(); await sleep(500);
  await m.keyboard.press('Escape'); await sleep(300);
  await (await m.$$('#home .card-note'))[2].tap(); await sleep(500);
  await m.goBack(); await sleep(500);
  check('Back works after a note was closed another way', !(await m.$eval('#dlg-note', (d) => d.open)) && !(await m.$eval('#screen-app', (e) => e.hidden)));

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
