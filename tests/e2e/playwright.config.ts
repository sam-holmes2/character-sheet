// @verify-web-version: 1.0.0
import { browserPath } from '../../scripts/browser-path.ts';
import { resolve } from 'node:path';
import { chromium, defineConfig } from '@playwright/test';
import config from '../../verify.config';
import { defaultViewports, type VerifyOptions } from './harness';

// The build's private-content scan is told where the owner's sheet is. No test may load it.
delete process.env.CS_LOCAL_DATA;

const full = process.env.VERIFY_FULL === '1';
// `npm run check` runs the suite in parts, such as 2/4, and lets other checkouts have a turn in between.
const part = process.env.VERIFY_PART?.split('/').map(Number);
const executablePath = browserPath(process.env.VERIFY_CHROMIUM, chromium.executablePath());
const outputDir = process.env.CODEX_QA_OUTPUT_DIR
  ? resolve(process.env.CODEX_QA_OUTPUT_DIR)
  : resolve(process.cwd(), 'test-results');

const viewports = (config.viewports?.length ? config.viewports : defaultViewports()).filter((v) => full || !v.fullOnly);

export default defineConfig<VerifyOptions>({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  workers: Number(process.env.VERIFY_WORKERS) || (process.env.CI ? 2 : 3),
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  shard: part ? { current: part[0]!, total: part[1]! } : null,
  // Each failure waits out its timeout. Ten are enough to act on, and others are queueing.
  maxFailures: process.env.CI || process.env.VERIFY_ALL_FAILURES ? 0 : 10,
  timeout: 30_000,
  outputDir,
  globalSetup: './global-setup.ts',
  reporter: [['./verify-reporter.ts']],
  use: {
    baseURL: process.env.VERIFY_BASE_URL,
    allowedOrigins: config.allowedOrigins ?? [],
    ignoreConsoleErrors: config.ignoreConsoleErrors ?? [],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath },
  },
  projects: viewports.map((vp) => ({
    name: vp.name,
    use: {
      viewport: { width: vp.width, height: vp.height },
      ...(vp.isMobile !== undefined ? { isMobile: vp.isMobile } : {}),
      ...(vp.hasTouch !== undefined ? { hasTouch: vp.hasTouch } : {}),
      ...(vp.deviceScaleFactor !== undefined ? { deviceScaleFactor: vp.deviceScaleFactor } : {}),
      ...(vp.reducedMotion !== undefined ? { reducedMotion: vp.reducedMotion } : {}),
    },
  })),
});
