// Phone: tapping search hides logo + settings and gives the bar the full width.
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
(async () => {
  const b = await launch();
  const p = await b.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(500);
  await p.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await p.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await p.click('#form-setup [name=ack]');
  await p.click('#form-setup [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  await sleep(300);

  const box = (sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { w: Math.round(r.width), l: Math.round(r.left), vis: cs.visibility, op: +cs.opacity }; });
  const bar = await box('#topbar .topbar-main');
  const before = { search: await box('#search-box'), logo: await box('#btn-brand'), set: await box('.top-actions') };
  check('logo + settings visible before', before.logo.w > 20 && before.set.w > 20 && before.logo.vis === 'visible');
  await p.screenshot({ path: out('msearch-1-closed.png') });

  await p.tap('#search');
  await sleep(450);
  const open = { search: await box('#search-box'), logo: await box('#btn-brand'), set: await box('.top-actions') };
  check('logo hidden when search tapped', open.logo.w === 0 && open.logo.vis === 'hidden', JSON.stringify(open.logo));
  check('settings hidden when search tapped', open.set.w === 0 && open.set.vis === 'hidden', JSON.stringify(open.set));
  check('search spans the full top bar', Math.abs(open.search.w - bar.w) <= 2 && Math.abs(open.search.l - bar.l) <= 2, `${before.search.w}px → ${open.search.w}px of ${bar.w}px`);
  check('options line shown', await p.$eval('#search-meta', (e) => !e.hidden));
  await p.keyboard.type('x');
  await sleep(300);
  await p.screenshot({ path: out('msearch-2-open.png') });
  check('hidden logo/settings not clickable', await p.evaluate(() => {
    const r = document.getElementById('btn-brand').getBoundingClientRect();
    const el = document.elementFromPoint(r.left + 2, r.top + 10);
    return !el || !el.closest('#btn-brand');
  }));

  // with text it stays open after blur; clearing + blur restores
  await p.tap('#home');
  await sleep(400);
  check('stays open while there is text', (await box('#btn-brand')).w === 0);
  await p.tap('#search');
  await p.tap('#search-clear');
  await sleep(200);
  await p.tap('#home');
  await sleep(450);
  const after = { search: await box('#search-box'), logo: await box('#btn-brand'), set: await box('.top-actions') };
  check('logo + settings return when search closes', after.logo.w === before.logo.w && after.set.w === before.set.w && after.logo.vis === 'visible', JSON.stringify(after));

  // desktop unchanged
  await p.setViewport({ width: 1280, height: 860, isMobile: true, hasTouch: true }); // changing isMobile would reload the page
  await sleep(300);
  await p.tap('#search');
  await sleep(450);
  const d = { logo: await box('#btn-brand'), set: await box('.top-actions') };
  check('desktop keeps logo + settings while searching', d.logo.w > 100 && d.set.w > 20 && d.logo.vis === 'visible');

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
