// npm test: build the app with fake Firebase, serve it with the production headers, run every suite.
//   npm test                 all suites
//   npm test -- tags undo    only these suites
//   CHROME_PATH=...          Chrome/Chromium to drive (auto-detected otherwise)
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const config = path.join(__dirname, 'vite.test.config.mjs');
const vite = path.join(root, 'node_modules/vite/bin/vite.js');
const port = Number(process.env.VN_TEST_PORT) || 5174;
const url = `http://localhost:${port}`;

const all = fs.readdirSync(path.join(__dirname, 'suites')).filter((f) => f.endsWith('.cjs')).map((f) => f.slice(0, -4)).sort();
const wanted = process.argv.slice(2);
const unknown = wanted.filter((s) => !all.includes(s));
if (unknown.length) { console.error(`Unknown suite(s): ${unknown.join(', ')}. Available: ${all.join(', ')}`); process.exit(2); }
const suites = wanted.length ? wanted : all;

function run(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { cwd: root, env: { ...process.env, VN_TEST_URL: url } });
    let text = '';
    const onData = (d) => { text += d; };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => resolve({ code, text }));
  });
}

async function waitForServer(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url + '/')).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

(async () => {
  console.log('Building the app with fake Firebase...');
  const build = spawnSync(process.execPath, [vite, 'build', '--config', config, '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
  if (build.status !== 0) process.exit(build.status || 1);

  const server = spawn(process.execPath, [vite, 'preview', '--config', config], { cwd: root, stdio: 'ignore' });
  const stop = () => { try { server.kill(); } catch { /* already gone */ } };
  process.on('exit', stop);
  process.on('SIGINT', () => process.exit(130));
  if (!(await waitForServer(20000))) { console.error(`Preview server did not start on ${url} (port in use?)`); process.exit(1); }

  let passed = 0, failed = 0;
  const bad = [];
  for (const name of suites) {
    const started = Date.now();
    const { code, text } = await run(path.join(__dirname, 'suites', name + '.cjs'));
    const lines = text.split(/\r?\n/);
    const p = lines.filter((l) => l.startsWith('PASS')).length;
    const f = lines.filter((l) => l.startsWith('FAIL')).length;
    const pageErrors = lines.some((l) => l.startsWith('PAGE ERRORS'));
    const ok = code === 0 && f === 0 && p > 0 && !pageErrors;
    passed += p; failed += f;
    console.log(`${ok ? '✓' : '✗'} ${name.padEnd(14)} ${String(p).padStart(3)} passed${f ? `, ${f} failed` : ''}  (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    if (!ok) {
      bad.push(name);
      console.log(lines.filter((l) => l && !l.startsWith('PASS')).map((l) => '    ' + l).join('\n'));
    }
  }
  console.log(`\n${passed} checks passed, ${failed} failed${bad.length ? ` — failing suites: ${bad.join(', ')}` : ''}`);
  console.log(`Screenshots: ${path.join(__dirname, 'output')}`);
  stop();
  process.exit(bad.length ? 1 : 0);
})();
