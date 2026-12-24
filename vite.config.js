import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

/** Every file under public/ as a site path (icons, manifest, favicon). */
function publicFiles(dir = 'public', base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
    ? publicFiles(path.join(dir, e.name), `${base}/${e.name}`)
    : [`${base}/${e.name}`]));
}

/**
 * Offline mode: emit /sw.js from src/sw.template.js with the exact list of files this build
 * produced, and a version derived from them, so each deploy gets a fresh cache.
 */
function offlineServiceWorker() {
  return {
    name: 'vn-offline-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html' && f !== 'sw.js').map((f) => `/${f}`);
      const files = ['/', ...built, ...publicFiles().filter((f) => f !== '/share-sw.js')].sort();
      const hash = createHash('sha256').update(files.join('\n'));
      // these keep their name when their content changes
      for (const f of publicFiles()) hash.update(fs.readFileSync(path.join('public', f)));
      hash.update(fs.readFileSync('index.html'));
      const version = hash.digest('hex').slice(0, 16);
      const source = fs.readFileSync('src/sw.template.js', 'utf8')
        .replace("'__VN_VERSION__'", JSON.stringify(version))
        .replace("'__VN_FILES__'", JSON.stringify(JSON.stringify(files)));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  plugins: [offlineServiceWorker()],
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0, // never inline assets as data: URIs (CSP img-src 'self')
    modulePreload: { polyfill: false }, // no injected inline helper
    rolldownOptions: {
      output: {
        // The Firebase SDK (~550 KB) changes far less often than the app code.
        // Keeping it in its own hashed file means a deploy only re-downloads the app.
        codeSplitting: {
          groups: [{ name: 'firebase', test: /node_modules[\\/](@firebase|firebase)[\\/]/ }],
        },
      },
    },
    chunkSizeWarningLimit: 700, // the firebase chunk is ~550 KB (~170 KB gzip)
  },
  worker: {
    format: 'es', // search worker is loaded as a module worker
    // Workers live in /worker/ (not /assets/), which firebase.json serves with
    // `Cache-Control: no-cache`: under Cross-Origin-Embedder-Policy a worker needs the
    // *current* response headers, and an immutable cached copy would keep stale ones.
    rolldownOptions: { output: { entryFileNames: 'worker/[name]-[hash].js', chunkFileNames: 'worker/[name]-[hash].js' } },
  },
  server: { port: 5173, strictPort: true },
});
