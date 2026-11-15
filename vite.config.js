import { defineConfig } from 'vite';

export default defineConfig({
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
