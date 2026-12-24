import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

/**
 * CS-542: with a private add-on running, loading Steve must show and store nothing of the owner's.
 * Everything "private" here is made up. The dev server is used because the add-on only exists there.
 */
const MARK = 'zebra-private';
let server: ViteDevServer | undefined;
let cacheDir: string;
let origin: string;

test.use({ serviceWorkers: 'block', launchOptions: { executablePath: process.env.CS_CHROMIUM } });
// This file starts its own development server, whose first pages are slow on a busy computer.
test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  if (process.env.CS_TEST_DAILY === '1') {
    origin = 'http://127.0.0.1:5173'; // every private route is still replaced below
    return;
  }
  cacheDir = await mkdtemp(join(tmpdir(), 'example-privacy-'));
  delete process.env.VITE_DEFAULT_SHEET;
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

test('switching to Steve leaves every private thing behind, and switching back restores the draft', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'The private add-on only runs on the desktop page');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date().setHours(10, 0, 0, 0));
  const asked: string[] = [];
  let steve = false;
  await context.routeWebSocket('**/*', () => {});
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/__')) return route.continue();
    if (steve && url.pathname !== '/__capabilities') asked.push(url.pathname);
    if (url.pathname === '/__capabilities') {
      return route.fulfill({ json: { cards: true, journalChat: true, storySources: true, aiUsage: true, wordCounts: true, modeSignal: true, pendingOps: true, workoutLog: true } });
    }
    if (url.pathname === '/__cards') {
      const card = { id: 'c_made_up', kind: 'question', title: `${MARK} card`, context: `${MARK} context`, options: [{ label: 'Yes' }] };
      return route.fulfill({ json: { cards: [card], total: 1, counts: {}, snoozed: [] } });
    }
    if (url.pathname === '/__pending-ops') {
      const entry = { id: `j_${steve}`, date: '2026-01-02', text: `${MARK} journal`, source: 'import' };
      const quest = { kind: 'side', title: `${MARK} quest ${steve}`, priority: 3, id: `q_${steve}` };
      return route.fulfill({
        json: { ops: [{ id: `op_${steve}`, queuedAt: '2026-01-02T10:00:00Z', op: { type: 'importQuests', batchId: `made-up-${steve}`, quests: [quest] } }], replays: [], entry },
      });
    }
    return route.fulfill({ json: {} });
  });
  await context.addInitScript(() => localStorage.setItem('cs-welcome-seen-v1', '1'));

  const inbox = page.getByRole('list', { name: 'Editable Inbox outliner' }).getByRole('textbox').first();
  const saved = () => page.evaluate(() => new Promise<string>((resolve) => {
    const open = indexedDB.open('character_sheet_v2');
    open.onsuccess = () => {
      const get = open.result.transaction('kv', 'readonly').objectStore('kv').get('sheet');
      get.onsuccess = () => resolve(JSON.stringify(get.result ?? null));
    };
  }));

  await page.goto(origin);
  // The made-up private things really are there on the owner's own sheet, so their absence below means something.
  const compass = page.locator('.cs-compass-launcher');
  await expect(compass).toBeVisible();
  await expect.poll(saved).toContain(`${MARK} quest`);
  await inbox.fill(`${MARK} draft`);

  await page.getByRole('button', { name: 'Settings' }).first().click();
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: /^Start again/ }).click();
  await page.getByRole('button', { name: 'Load the Steve example' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Steve').first()).toBeVisible();
  await expect(inbox).toHaveValue('');
  await expect(compass).toHaveCount(0);
  steve = true;
  await page.waitForTimeout(1500);
  const shown = () => page.evaluate(() => document.body.innerText + [...document.querySelectorAll('textarea,input')].map((e) => (e as HTMLInputElement).value).join('\n'));
  expect(await shown()).not.toContain(MARK);
  for (const tab of ['Quests', 'Story', 'Stats']) {
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: new RegExp(`^${tab}`) }).click();
    await page.waitForTimeout(300);
    expect(await shown(), tab).not.toContain(MARK);
    await page.keyboard.press('Escape');
  }
  expect(await saved()).toContain('"name":"Steve"');
  expect(await saved()).not.toContain(MARK);
  expect(asked).toEqual([]);

  // Undo goes back to the owner's sheet, with the unsent draft where it was left.
  await page.getByRole('button', { name: /Undo/i }).first().click();
  await expect(inbox).toHaveValue(`${MARK} draft`);
});
