// Fingerprint-unlock test using Chrome's virtual WebAuthn authenticator (with PRF).
const { launch, BASE, out } = require('../lib.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`); };

(async () => {
  const b = await launch();
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 844 });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const cdp = await p.createCDPSession();
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
  });

  await p.goto(BASE + '/', { waitUntil: 'networkidle0', timeout: 60000 });
  await sleep(600);
  await p.type('#form-setup [name=passphrase]', 'violet tractor ocean pencil 42');
  await p.type('#form-setup [name=confirm]', 'violet tractor ocean pencil 42');
  await p.click('#form-setup [name=ack]');
  await p.click('#form-setup [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 });

  // a note to verify decryption after biometric unlock
  await p.click('#btn-fab'); await sleep(150);
  await p.keyboard.type('secret pin ||9876||'); await sleep(1100);
  await p.keyboard.press('Escape'); await sleep(300);

  // ---- layout toggle on mobile: grid = 2 columns, list = 1
  const cols = () => p.$eval('#grid-others', (e) => e.dataset.cols);
  const c1 = await cols();
  const setLayout = async (kind) => {
    await p.click('#btn-settings'); await sleep(300);
    await p.click(`#set-layout [data-layout=${kind}]`); await sleep(200);
    await p.click('#settings-close'); await sleep(300);
  };
  await setLayout(c1 === '1' ? 'grid' : 'list');
  const c2 = await cols();
  await setLayout(c1 === '1' ? 'list' : 'grid');
  check('mobile layout toggle changes columns', c1 !== c2, `${c1} -> ${c2}`);

  // ---- settings: enable fingerprint
  await p.click('#btn-settings'); await sleep(400);
  check('enable form shown', await p.$eval('#form-bio', (e) => !e.hidden));
  await p.type('#form-bio [name=pass]', 'wrong passphrase here');
  await p.click('#form-bio [type=submit]'); await sleep(1500);
  check('wrong passphrase rejected', (await p.$eval('#bio-msg', (e) => e.textContent)).includes('Incorrect'));
  await p.click('#form-bio [name=pass]', { clickCount: 3 });
  await p.type('#form-bio [name=pass]', 'violet tractor ocean pencil 42');
  await p.click('#form-bio [type=submit]');
  await p.waitForFunction(() => /on for this device|Fingerprint unlock is on/i.test(document.getElementById('bio-msg').textContent + document.getElementById('bio-status').textContent) || /PRF|Could not|Cancel/i.test(document.getElementById('bio-msg').textContent), { timeout: 20000 });
  const bioMsg = await p.$eval('#bio-msg', (e) => e.textContent);
  check('fingerprint enabled', bioMsg.includes('is on'), bioMsg);
  const stored = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('vn-bio:')).map((k) => JSON.parse(localStorage.getItem(k))));
  check('device record stored (wrapped key only)', stored.length === 1 && !!stored[0].wrapped && !JSON.stringify(stored[0]).includes('violet'));
  check('device set to stay signed in', (await p.evaluate(() => [window.__persistence, localStorage.getItem('vn-remember-device')])).join() === 'LOCAL,1');
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  check('passkey created on device authenticator', credentials.length === 1);
  await p.click('#settings-close'); await sleep(200);

  // ---- lock, then unlock with fingerprint
  await p.click('#btn-brand'); await sleep(2800);
  check('locked', await p.$eval('#screen-vault', (e) => !e.hidden));
  check('fingerprint button shown on unlock screen', await p.$eval('#btn-bio-unlock', (e) => !e.hidden));
  await p.screenshot({ path: out('bio-unlock-screen.png') });
  await p.click('#btn-bio-unlock');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 15000 }).catch(() => {});
  check('unlocked with fingerprint', await p.$eval('#screen-app', (e) => !e.hidden), await p.$eval('#vault-msg', (e) => e.textContent));
  await sleep(500);
  check('notes decrypted after fingerprint unlock', (await p.$$eval('.card-note', (els) => els.map((e) => e.textContent).join())).includes('secret pin'));

  // ---- failed verification is handled
  await p.click('#btn-brand'); await sleep(2800);
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await p.click('#btn-bio-unlock'); await sleep(2500);
  check('unverified fingerprint does not unlock', await p.$eval('#screen-vault', (e) => !e.hidden), await p.$eval('#vault-msg', (e) => e.textContent));
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });

  // ---- passphrase still works
  await p.type('#form-unlock [name=passphrase]', 'violet tractor ocean pencil 42');
  await p.click('#form-unlock [type=submit]');
  await p.waitForFunction(() => !document.getElementById('screen-app').hidden, { timeout: 20000 }).catch(() => {});
  check('passphrase still unlocks', await p.$eval('#screen-app', (e) => !e.hidden));

  // ---- turn off
  await p.click('#btn-settings'); await sleep(400);
  await p.click('#btn-bio-off'); await sleep(300);
  check('turn off removes device record + remember', (await p.evaluate(() => [Object.keys(localStorage).some((k) => k.startsWith('vn-bio:')), localStorage.getItem('vn-remember-device'), window.__persistence])).join() === 'false,,SESSION');

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(errors.length ? 'PAGE ERRORS: ' + errors.join('; ') : 'no page errors');
  await b.close();
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
