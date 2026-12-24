// Offline mode: turn on in Settings → app shell cached by the service worker → works with no network.
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };
const PASS = 'violet tractor ocean pencil 42';
(async () => {
  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 1000, height: 800 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (x) => { if (x.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(x.text())) errors.push('console: ' + x.text()); });
  const unlock = async () => {
    await p.waitForFunction(() => !document.getElementById('screen-vault').hidden || !document.getElementById('screen-app').hidden, { timeout: 20000 });
    if (await p.$eval('#screen-app', (e) => e.hidden)) {
      await p.type('#form-unlock [name=passphrase]', PASS);
      await p.keyboard.press('Enter');
    }
    await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
    await sleep(500);
  };

  await p.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await sleep(400);
  await p.type('#form-setup [name=passphrase]', PASS);
  await p.type('#form-setup [name=confirm]', PASS);
  await p.click('#form-setup [name=ack]');
  await p.click('#form-setup [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });
  await p.click('#btn-fab'); await sleep(200);
  await p.keyboard.type('Online note'); await p.keyboard.press('Escape'); await sleep(400);

  check('no service worker by default', (await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).filter((r) => !r.scope.endsWith('/share')).length)) === 0);
  check('memory-only cache by default', (await p.evaluate(() => window.__fsPersistent)) === false);

  // turn on
  await p.click('#btn-settings'); await sleep(300);
  const before = await p.$eval('#offline-status', (e) => e.textContent);
  check('settings explain offline access', /without internet/.test(before) && /encrypted/.test(before), before.slice(0, 60));
  await p.click('#btn-offline-on');
  await p.waitForFunction(() => !document.getElementById('btn-offline-off').hidden, { timeout: 15000 });
  const sw = await p.evaluate(async () => {
    const regs = (await navigator.serviceWorker.getRegistrations()).filter((r) => !r.scope.endsWith('/share')); // the share receiver is always there
    const keys = await caches.keys();
    const files = keys.length ? (await (await caches.open(keys[0])).keys()).map((r) => new URL(r.url).pathname) : [];
    return { regs: regs.length, active: regs[0]?.active?.scriptURL, keys, files };
  });
  check('service worker installed and active', sw.regs === 1 && /\/sw\.js$/.test(sw.active || ''), JSON.stringify(sw.active));
  check('app files cached (page, scripts, css, worker, icons)', sw.files.includes('/') && sw.files.some((f) => f.startsWith('/assets/') && f.endsWith('.js')) && sw.files.some((f) => f.endsWith('.css')) && sw.files.some((f) => f.startsWith('/worker/')) && sw.files.includes('/manifest.webmanifest'), sw.files.join(' '));
  check('device stays signed in', (await p.evaluate(() => window.__persistence)) === 'LOCAL');
  check('status says to reopen once', /next time you open the app/.test(await p.$eval('#offline-status', (e) => e.textContent)));
  await p.keyboard.press('Escape'); await sleep(200);

  // Fake Firestore stands in for IndexedDB: seed it with what the real cache would hold after one online run.
  await p.evaluate(() => {
    const ser = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v && typeof v.toDate === 'function' ? { __ts: +v.toDate() } : v]));
    localStorage.setItem('__fakefs', JSON.stringify([...window.__store].map(([k, d]) => [k, ser(d)])));
  });

  // reopen online: on-device cache active, page controlled by the SW
  await p.reload({ waitUntil: 'networkidle0' });
  await unlock();
  check('reopened: on-device cache active', (await p.evaluate(() => window.__fsPersistent)) === true);
  check('page is controlled by the service worker', await p.evaluate(() => !!navigator.serviceWorker.controller));
  check('still cross-origin isolated', await p.evaluate(() => crossOriginIsolated));

  // ---- go offline and reopen the app
  await p.setOfflineMode(true);
  await p.reload({ waitUntil: 'domcontentloaded' });
  await unlock();
  const off = await p.evaluate(() => ({ cards: [...document.querySelectorAll('.card-note')].map((c) => c.textContent), iso: crossOriginIsolated, online: navigator.onLine }));
  check('offline: app opens and unlocks with the passphrase', off.online === false && off.cards.some((t) => t.includes('Online note')), JSON.stringify(off));
  check('offline: still cross-origin isolated (headers kept in the cache)', off.iso);
  // search works offline (worker from the cache)
  await p.click('#search'); await p.keyboard.type('online'); await sleep(800);
  const s = await p.$eval('#search-status', (e) => e.textContent);
  check('offline: search works', /^1 note/.test(s), s);
  const workerOk = await p.evaluate(() => !document.body.textContent.includes('Search failed'));
  check('offline: no search failure', workerOk);
  await p.click('#search-clear'); await p.click('#search-clear'); await sleep(200);
  // edit offline
  await p.click('#btn-fab'); await sleep(200);
  await p.keyboard.type('Written offline'); await p.keyboard.press('Escape'); await sleep(500);
  await p.reload({ waitUntil: 'domcontentloaded' });
  await unlock();
  const after = await p.$$eval('.card-note', (c) => c.map((x) => x.textContent).join('|'));
  check('offline: a note written offline is still there after reopening offline', /Written offline/.test(after) && /Online note/.test(after));
  await p.screenshot({ path: out('offline-1.png') });

  // turning off needs a connection
  await p.click('#btn-settings'); await sleep(300);
  await p.click('#btn-offline-off'); await sleep(300);
  check('turning off while offline is refused', /Connect to the internet first/.test(await p.$eval('#offline-msg', (e) => e.textContent)));
  await p.keyboard.press('Escape'); await sleep(200);

  // ---- back online: turn off → everything removed
  await p.setOfflineMode(false);
  await p.reload({ waitUntil: 'networkidle0' });
  await unlock();
  await p.click('#btn-settings'); await sleep(300);
  await p.click('#btn-offline-off'); await sleep(300);
  await p.click('#confirm-ok');
  await sleep(2500);
  const gone = await p.evaluate(async () => ({
    regs: (await navigator.serviceWorker.getRegistrations()).filter((r) => !r.scope.endsWith('/share')).length,
    share: (await navigator.serviceWorker.getRegistrations()).some((r) => r.scope.endsWith('/share')),
    caches: (await caches.keys()).length,
    flag: localStorage.getItem('vn-offline'),
    fs: localStorage.getItem('__fakefs'),
    persistent: window.__fsPersistent,
  }));
  check('turned off: service worker, cached files and on-device notes removed', gone.regs === 0 && gone.caches === 0 && gone.flag === null && gone.fs === null && gone.persistent === false, JSON.stringify(gone));
  check('the share receiver stays', gone.share);

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
