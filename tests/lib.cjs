// Shared helpers for the browser suites.
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const BASE = process.env.VN_TEST_URL || 'http://localhost:5174';
const OUT = path.join(__dirname, 'output');
fs.mkdirSync(OUT, { recursive: true });

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const local = process.env.LOCALAPPDATA || '';
  const candidates = {
    win32: [
      path.join(local, 'Google/Chrome/Application/chrome.exe'),
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ],
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  }[process.platform] || [];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome not found. Set CHROME_PATH to a Chrome/Chromium executable.');
  return found;
}

// A fresh temporary profile every launch, so no state leaks between runs.
const launch = (opts = {}) => puppeteer.launch({ executablePath: chromePath(), headless: 'new', ...opts });

// Screenshots go to tests/output/ (git-ignored).
const out = (name) => path.join(OUT, name);

module.exports = { launch, BASE, out };
