import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0, // never inline assets as data: URIs (CSP img-src 'self')
    modulePreload: { polyfill: false }, // no injected inline helper
    chunkSizeWarningLimit: 800, // bundle is mostly the self-hosted Firebase SDK (~180 KB gzip)
  },
  worker: { format: 'es' }, // search worker is loaded as a module worker
  server: { port: 5173, strictPort: true },
});
