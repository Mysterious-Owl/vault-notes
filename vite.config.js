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
  worker: { format: 'es' }, // search worker is loaded as a module worker
  server: { port: 5173, strictPort: true },
});
