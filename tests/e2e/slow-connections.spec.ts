import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { asOwnSheet } from './ownSheet';

/** A local server that stalls or fails. What was written stays, the app says what happened, and trying again works. */
let server: ViteDevServer | undefined;
let cacheDir: string;
let origin: string;

test.use({ serviceWorkers: 'block', launchOptions: { executablePath: process.env.CS_CHROMIUM } });
// This file starts its own development server, whose first pages are slow on a busy computer.
test.describe.configure({ timeout: 90_000 });
test.skip(({ isMobile }) => Boolean(isMobile), 'The local add-on runs on a computer');

test.beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'slow-'));
  process.env.VITE_DEFAULT_SHEET = 'steve';
  server = await createServer({
    configFile: false, envFile: false, cacheDir,
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react/jsx-runtime'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls!.local[0]).origin;
});

test.afterAll(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

/** Each path is answered by its function. Time limits run forty times faster. */
async function open(page: Page, caps: Record<string, unknown>, local: Record<string, (route: Route) => unknown>, saved: Record<string, string> = {}) {
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const answer = local[`${route.request().method()} ${url.pathname}`];
    if (answer) return answer(route);
    if (url.pathname === '/__capabilities') return route.fulfill({ json: caps });
    return url.pathname.startsWith('/__') ? route.fulfill({ json: {} }) : route.continue();
  });
  await asOwnSheet(page);
  await page.addInitScript((keep) => {
    const limit = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => limit(ms / 40);
    for (const [k, v] of Object.entries({ 'cs-welcome-seen-v1': '1', ...keep })) localStorage.setItem(k, v);
  }, saved);
  await page.goto(origin, { waitUntil: 'load' });
}

test('a note that stalls on its way to the journal stays, and Try again saves it', async ({ page }) => {
  const sent: { sessionId: string; messages: { text: string }[] }[] = [];
  await open(page, { journalChat: true }, {
    'POST /__journal-chat': (route) => {
      sent.push(route.request().postDataJSON());
      return sent.length === 1 ? undefined : route.fulfill({ json: { ok: true, saved: true } });
    },
  }, { 'cs.journal.lead': 'log' });
  await page.getByRole('navigation', { name: 'Primary actions' }).getByRole('button', { name: 'Chat' }).click();
  await page.locator('.cs-journal-input textarea').fill('Walked to the lake');
  await page.locator('.cs-journal-input textarea').press('Enter');
  await expect(page.getByRole('alert')).toContainText('Your words are still here');
  await expect(page.locator('.cs-journal-msg').getByText('Walked to the lake')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(page.getByText('Logged to Drive for bulk processing')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(sent.map((s) => s.messages.map((m) => m.text))).toEqual([['Walked to the lake'], ['Walked to the lake']]);
  expect(sent[1]!.sessionId).toBe(sent[0]!.sessionId);
});

test('a correction is sent once however often Send is pressed, and a stall says so', async ({ page }) => {
  let sent = 0;
  await open(page, { storySources: true, cards: true }, {
    'GET /__story-sources/model-read': (route) => route.fulfill({ json: {
      ok: true, files: [{ path: 'notes/about.md', blurb: 'Made up' }],
      sections: [{ path: 'notes/about.md', heading: 'Likes', body: 'Lakes', highlight: true }],
    } }),
    'POST /__cards': (route) => {
      sent += 1;
      return sent === 1 ? undefined : route.fulfill({ json: { ok: true, id: 'c_example' } });
    },
  });
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: /^Story/ }).click();
  await page.getByRole('button', { name: 'What AI Knows' }).click();
  await page.getByTestId('flag-section').click();
  await page.getByTestId('flag-note').fill('Rivers, not lakes');
  await page.getByTestId('flag-send').evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(page.getByTestId('flag-send')).toBeDisabled();
  await expect(page.getByTestId('flag-status')).toContainText('Try again');
  expect(sent).toBe(1);
  await expect(page.getByTestId('flag-note')).toHaveValue('Rivers, not lakes');
  await page.getByTestId('flag-send').click();
  await expect(page.getByTestId('flag-status')).toContainText('raised');
});
