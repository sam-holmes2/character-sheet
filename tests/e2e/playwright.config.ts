// @verify-web-version: 1.0.0
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, defineConfig } from '@playwright/test';
import config from '../../verify.config';
import { defaultViewports, type VerifyOptions } from './harness';

function browserPath(): string | undefined {
  if (process.env.VERIFY_CHROMIUM) return process.env.VERIFY_CHROMIUM;
  const defaultExec = chromium.executablePath();
  if (defaultExec && existsSync(defaultExec)) return undefined;
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  if (!existsSync(cache)) return undefined;
  for (const dir of readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse()) {
    for (const rel of [
      join('chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
      join('chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
      join('chrome-headless-shell-linux', 'chrome-headless-shell'),
    ]) {
      const p = join(cache, dir, rel);
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

const full = process.env.VERIFY_FULL === '1';
const executablePath = browserPath();
const outputDir = process.env.CODEX_QA_OUTPUT_DIR
  ? resolve(process.env.CODEX_QA_OUTPUT_DIR)
  : resolve(process.cwd(), 'test-results');

const viewports = (config.viewports?.length ? config.viewports : defaultViewports()).filter((v) => full || !v.fullOnly);

export default defineConfig<VerifyOptions>({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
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
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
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
