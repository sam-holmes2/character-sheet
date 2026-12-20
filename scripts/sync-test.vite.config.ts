import { defineConfig } from 'vite';

/** Serves sync-test.html only: none of the app's local-data endpoints. */
export default defineConfig({
  root: new URL('..', import.meta.url).pathname,
  cacheDir: '/tmp/cs-sync-test-vite',
  server: { host: 'localhost', port: 5183, strictPort: true, hmr: false, open: false },
});
