import type { VerifyConfig } from './tests/e2e/harness';

const config: VerifyConfig = {
  appName: 'character-sheet',
  target: {
    kind: 'dist',
    buildCommand: 'npm run build',
    // The verify build ships the demo sheet, never a real one.
    buildEnv: { VITE_DEFAULT_SHEET: 'steve' },
    buildStamp: '.vite/verify-steve',
    servedDir: 'dist',
    entry: 'index.html',
    watchPaths: ['src', 'public', 'index.html', 'package.json', 'vite.config.ts', 'scripts/core-build.ts', 'verify.config.ts'],
    doctorTitle: 'Character Sheet',
    devUrl: 'http://127.0.0.1:5173',
  },
  routes: ['/'],
  readySelector: '.cs-hud-header:visible, .csm-bar:visible',
  // Google endpoints are fulfilled by FakeDriveHttp in tests/e2e/fixtures.ts; nothing else may leave the page.
  allowedOrigins: [],
  ignoreConsoleErrors: [],
  crawl: {
    enabled: true,
    maxLaunchersPerRoute: 12,
    primarySelectors: [],
  },
};

export default config;
