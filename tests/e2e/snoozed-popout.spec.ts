import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { asOwnSheet } from './ownSheet';

/** CS-236: snoozed questions open one at a time over the fictional Steve sheet. Compass is dev only. */
let server: ViteDevServer | undefined;
let cacheDir: string;
let origin: string;

test.use({ serviceWorkers: 'block', launchOptions: { executablePath: process.env.CS_CHROMIUM } });
// This file starts its own development server, whose first pages are slow on a busy computer.
test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  if (process.env.CS_TEST_DAILY === '1') {
    origin = 'http://127.0.0.1:5173';
    return;
  }
  cacheDir = await mkdtemp(join(tmpdir(), 'snoozed-'));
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

type Card = { id: string; kind: string; title: string; context: string; category?: string; options: { label: string }[]; private?: boolean; snoozedUntil?: string };
const snooze = (title: string, i: number, priv = false): Card => ({
  id: 'c_snooze' + i, kind: 'question', title, context: `${title} brief.`, options: [{ label: 'Go' }, { label: 'Wait' }],
  private: priv, snoozedUntil: '2027-01-15T12:00:00+00:00',
});

async function serve(page: Page, context: BrowserContext, open: Card[], snoozed: Card[], hiding: boolean) {
  // Use the daytime fixture so Steve’s scheduled Activity dialog does not cover Compass.
  await page.clock.install({ time: new Date().setHours(10, 0, 0, 0) });
  const posts: Record<string, unknown>[] = [];
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await context.routeWebSocket('**/*', () => {});
  await asOwnSheet(page);
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/__cards' && req.method() === 'POST') {
      const body = req.postDataJSON();
      posts.push(body);
      if (body.action === 'restore') {
        open.push(...snoozed.filter(c => c.id === body.id));
        snoozed.splice(0, snoozed.length, ...snoozed.filter(c => c.id !== body.id));
      }
      return route.fulfill({ json: { ok: true } });
    }
    if (req.method() !== 'GET') return route.abort();
    if (url.pathname === '/__cards') return route.fulfill({ json: { cards: open, total: open.length, counts: open.length ? { Build: open.length } : {}, snoozed } });
    if (url.pathname === '/__capabilities') return route.fulfill({ json: { cards: true } });
    if (url.pathname.startsWith('/__')) return route.fulfill({ json: {} });
    return route.continue();
  });
  await context.addInitScript((hide) => {
    localStorage.setItem('cs-welcome-seen-v1', '1');
    localStorage.setItem('cs-sensitive-hidden', hide ? '1' : '0');
  }, hiding);
  return { posts, errors };
}

const marked = /Snoozed · back on its own .*(Jan.*15|15.*Jan)/;

for (const width of [390, 1440]) {
  test(`snoozed-popout mixed queue opens by keyboard and brings one back at ${width}`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 844 });
    const open: Card[] = [{ id: 'c_open1', kind: 'question', title: 'River', context: 'Choose a path.', category: 'Build', options: [{ label: 'Cross' }] }];
    const { posts, errors } = await serve(page, context, open, [snooze('Lantern', 1)], false);
    const reader = page.locator('dialog.cs-card-reader:modal');
    const launcher = page.locator('.cs-compass-open');
    await page.goto(origin + '/');
    await launcher.focus();
    await page.keyboard.press('Enter');
    await expect(reader.locator('.cs-card-slot-title')).toHaveText('River');
    await expect(reader.getByRole('button', { name: '1 snoozed', exact: true })).toHaveCount(0);
    await reader.getByRole('button', { name: /^Filter/ }).click();
    await reader.getByRole('button', { name: /^All/ }).click();
    const count = reader.getByRole('button', { name: '1 snoozed', exact: true });
    await count.focus();
    await page.keyboard.press('Enter');
    const item = reader.locator('.cs-card-snoozed-item');
    await expect(item).toHaveCount(1);
    await expect(reader.locator('.cs-card-slot-title')).toHaveText('Lantern');
    await expect(item.locator('.cs-card-snoozed-mark')).toHaveText(marked);
    await expect(item).toContainText('Lantern brief.');
    await expect(reader.getByLabel('Your own answer')).toHaveCount(0);
    await expect(reader.locator('details')).toHaveCount(0);
    expect(await reader.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(reader).toHaveCount(0);
    await expect(launcher).toBeFocused();
    expect(posts).toEqual([]);
    await launcher.click();
    await reader.getByRole('button', { name: /^Filter/ }).click();
    await reader.getByRole('button', { name: '1 snoozed', exact: true }).click();
    await item.getByRole('button', { name: 'Bring back' }).click();
    await expect(reader.getByRole('button', { name: /snoozed/ })).toHaveCount(0);
    await expect(reader.getByRole('group', { name: 'Compass navigation' })).toContainText('1 of 2');
    expect(posts).toEqual([{ action: 'restore', id: 'c_snooze1' }]);
    expect(errors).toEqual([]);
  });

  test(`snoozed-popout snoozed-only Sheet entry opens one question at ${width}`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 844 });
    const { posts, errors } = await serve(page, context, [], [snooze('Lantern', 1), snooze('Ferry', 2)], false);
    const reader = page.locator('dialog.cs-card-reader:modal');
    const entry = page.getByRole('button', { name: 'Open snoozed questions, 2 snoozed' });
    await page.goto(origin + '/');
    await expect(entry).toContainText('Snoozed');
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(reader.locator('.cs-card-snoozed-item')).toHaveCount(1);
    await expect(reader.locator('.cs-card-slot-title')).toHaveText('Lantern');
    await expect(reader.locator('.cs-card-snoozed-mark')).toHaveText(marked);
    await expect(reader.locator('.cs-card-snoozed-count')).toHaveText('2 snoozed');
    await expect(reader.locator('details')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(reader).toHaveCount(0);
    await expect(entry).toBeFocused();
    expect(posts).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('snoozed-popout direct ?cards=1 with only snoozes shows one marked question', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { posts, errors } = await serve(page, context, [], [snooze('Lantern', 1)], false);
  await page.goto(origin + '/?cards=1');
  const reader = page.locator('dialog.cs-card-reader:modal');
  await expect(reader.locator('.cs-card-snoozed-item')).toHaveCount(1);
  await expect(reader.locator('.cs-card-slot-title')).toHaveText('Lantern');
  await expect(reader.locator('.cs-card-snoozed-mark')).toHaveText(marked);
  await expect(reader.getByLabel('Your own answer')).toHaveCount(0);
  await expect(reader.locator('.cs-card-option')).toHaveCount(0);
  await expect(reader.locator('details')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});

test('snoozed-popout keeps every private snooze hidden while Hiding sensitive', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { posts, errors } = await serve(page, context, [], [snooze('Secret cave', 1, true), snooze('Hidden lake', 2, true)], true);
  const reader = page.locator('dialog.cs-card-reader:modal');
  const entry = page.getByRole('button', { name: 'Open snoozed questions, 2 snoozed' });
  await page.goto(origin + '/');
  await entry.click();
  await expect(reader.locator('.cs-card-list-hidden')).toHaveText('2 hidden while Hiding sensitive');
  await expect(reader.locator('.cs-card-empty')).toHaveText('No visible questions while Hiding sensitive.');
  await expect(reader.locator('.cs-card-snoozed-item')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/Secret cave|Hidden lake/);
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});
