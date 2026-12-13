// Test build: the app's own vite.config.js (production build, service worker included) with
// Firebase swapped for the in-memory fakes in tests/fakes/, served by `vite preview` with the
// exact headers from firebase.json (CSP, Trusted Types, COOP/COEP...).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const base = (await import(pathToFileURL(path.join(root, 'vite.config.js')).href)).default;
const fb = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
const headers = Object.fromEntries(fb.hosting.headers.find((x) => x.source === '**').headers
  .filter((x) => x.key !== 'Strict-Transport-Security') // HSTS is meaningless on http://localhost
  .map((x) => [x.key, x.value]));

export default {
  ...base,
  root,
  resolve: {
    alias: [
      { find: /^firebase\/app$/, replacement: path.join(here, 'fakes/app.js') },
      { find: /^firebase\/auth$/, replacement: path.join(here, 'fakes/auth.js') },
      { find: /^firebase\/firestore$/, replacement: path.join(here, 'fakes/firestore.js') },
    ],
  },
  build: { ...base.build, outDir: path.join(here, '.dist'), emptyOutDir: true, rolldownOptions: undefined },
  server: undefined,
  preview: { port: Number(process.env.VN_TEST_PORT) || 5174, strictPort: true, headers },
};
