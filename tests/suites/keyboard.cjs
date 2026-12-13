// Phone keyboard: the note dialog must shrink to the visible area so the end of a long note stays reachable.
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
(async () => {
  const b = await launch();
  const m = await b.newPage();
  const errors = []; m.on('pageerror', (e) => errors.push(e.message));
  const phone = (h) => m.emulate({ viewport: { width: 390, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' });
  await phone(844);
  await m.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(500);
  await m.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await m.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await m.click('#form-setup [name=ack]');
  await m.click('#form-setup [type=submit]');
  await m.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });

  await m.tap('#btn-fab'); await sleep(300);
  // a note just longer than the screen
  await m.evaluate(() => {
    const ta = document.getElementById('note-body');
    ta.value = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\nLAST LINE';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(200);
  // caret at the top (as if you tapped the first line), then the keyboard opens
  await m.evaluate(() => { const ta = document.getElementById('note-body'); ta.focus(); ta.setSelectionRange(0, 0); document.getElementById('note-scroll').scrollTop = 0; });
  await phone(450); await sleep(500);
  const r = await m.evaluate(() => {
    const d = document.getElementById('dlg-note').getBoundingClientRect();
    const foot = document.querySelector('#dlg-note .nd-foot').getBoundingClientRect();
    return { vh: window.visualViewport.height, dBottom: d.bottom, footBottom: foot.bottom };
  });
  check('dialog fits above the keyboard', r.dBottom <= r.vh + 1 && r.footBottom <= r.vh + 1, JSON.stringify(r));
  // scroll the note to the end: LAST LINE must be visible above the keyboard
  await m.evaluate(() => { const s = document.getElementById('note-scroll'); s.scrollTop = s.scrollHeight; });
  await sleep(200);
  const last = await m.evaluate(() => {
    const mirror = document.getElementById('note-mirror').firstChild;
    const i = mirror.textContent.indexOf('LAST LINE');
    const rg = new Range(); rg.setStart(mirror, i); rg.setEnd(mirror, i + 9);
    const rect = rg.getBoundingClientRect();
    const sc = document.getElementById('note-scroll').getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, scBottom: sc.bottom, vh: window.visualViewport.height };
  });
  check('end of the note can be scrolled into view', last.bottom <= last.scBottom + 1 && last.bottom <= last.vh, JSON.stringify(last));
  await m.screenshot({ path: out('kb-1-keyboard.png') });

  // caret near the bottom when the keyboard opens → scrolled into view
  await phone(844); await sleep(400);
  await m.evaluate(() => { const ta = document.getElementById('note-body'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); document.getElementById('note-scroll').scrollTop = 99999; });
  await sleep(200);
  await phone(450); await sleep(600);
  const caret = await m.evaluate(() => {
    const ta = document.getElementById('note-body');
    const mirror = document.getElementById('note-mirror').firstChild;
    const rg = new Range(); rg.setStart(mirror, ta.selectionEnd - 1); rg.setEnd(mirror, ta.selectionEnd);
    const rect = rg.getBoundingClientRect();
    return { bottom: rect.bottom, vh: window.visualViewport.height };
  });
  check('caret stays visible when the keyboard opens', caret.bottom <= caret.vh, JSON.stringify(caret));
  await phone(844); await sleep(400);
  const back = await m.evaluate(() => document.getElementById('dlg-note').getBoundingClientRect().height);
  check('dialog grows back when the keyboard closes', Math.abs(back - 844) < 2, String(back));


  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
