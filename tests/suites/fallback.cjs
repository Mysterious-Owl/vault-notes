// Search must keep working when the worker can't start (simulates a browser where it fails).
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await launch();
  for (const mode of ['none', 'throws', 'load-error']) {
    const p = await b.newPage();
    await p.setViewport({ width: 1280, height: 860 });
    const logs = [];
    p.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
    p.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
    await p.evaluateOnNewDocument((mode) => {
      if (mode === 'throws') window.Worker = function () { throw new DOMException('simulated', 'SecurityError'); };
      if (mode === 'load-error') { const W = window.Worker; window.Worker = function (u, o) { return new W('/does-not-exist.js', o); }; }
    }, mode);
    await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(500);
    await p.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
    await p.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
    await p.click('#form-setup [name=ack]');
    await p.click('#form-setup [type=submit]');
    await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
    await p.click('#btn-fab'); await sleep(150);
    await p.keyboard.type('banana bread and banana milk'); await sleep(1100);
    await p.keyboard.press('Escape'); await sleep(300);
    await p.click('#search'); await p.keyboard.type('banana'); await sleep(1200);
    await p.keyboard.type('s'); await sleep(800);           // second search (after a failure, goes straight to fallback)
    await p.keyboard.press('Backspace'); await sleep(800);
    const status = await p.$eval('#search-status', (e) => e.textContent);
    const toasts = await p.$$eval('.toast', (t) => t.map((x) => x.textContent));
    const marks = (await p.$$('.card-note mark')).length;
    const ok = status.startsWith('1 note · 2 matches') && marks === 2 && !toasts.some((t) => /failed/i.test(t));
    console.log(`${ok ? 'PASS' : 'FAIL'} [worker: ${mode}] status="${status}" marks=${marks} toasts=${JSON.stringify(toasts)}`);
    const interesting = logs.filter((l) => /warn|error/.test(l) && !/Password forms|forms should|does-not-exist|404/.test(l));
    if (interesting.length) console.log('   ' + interesting.join('\n   '));
    await p.close();
  }
  await b.close();
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
