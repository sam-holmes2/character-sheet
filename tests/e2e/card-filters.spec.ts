import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { asOwnSheet } from './ownSheet';

/** CS-284: filter one ranked question at a time over the fictional Steve sheet. Compass is dev only. */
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
  cacheDir = await mkdtemp(join(tmpdir(), 'card-filters-'));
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
async function serve(page: Page, context: BrowserContext, open: Card[], snoozed: Card[], hiding: boolean) {
  // Use the daytime fixture so Steve’s scheduled Activity dialog does not cover Compass.
  await page.clock.setFixedTime(new Date().setHours(10, 0, 0, 0));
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

for (const width of [390, 741, 1440]) {
  for (const standalone of [false, true]) {
    test(`card-filters ${standalone ? 'standalone' : 'Sheet'} at ${width}`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 844 });
      const card = (title: string, topic?: string, subject?: string, element?: string) => ({
        id: 'c_' + title.toLowerCase(), kind: 'question', title, context: 'Choose a path.', topic, subject, element,
        recommendation: 0, options: [{ label: 'Cross', why: 'Reach shelter sooner.', effect: 'Use the bridge.' }],
      });
      const open = [
        card('Old'), { ...card('Secret', 'Life', 'Private subject', 'Fire'), private: true },
        card('River', 'Apps', 'Map', 'Water'), card('Hill', 'Apps', 'Trail', 'Air'),
        { ...card('Camp', 'Self', 'Story', 'Earth'), related: { kind: 'section', section: 'story' } },
        card('Lake', 'Apps', 'Map', 'Water'),
      ];
      const { posts, errors } = await serve(page, context, open, [], false);
      await page.goto(origin + (standalone ? '/?cards=1' : '/'));
      if (!standalone) await page.locator('.cs-compass-open').click();
      const reader = page.locator('dialog.cs-card-reader:modal');
      const title = reader.locator('.cs-card-slot-title');
      const pick = (name: string, value: string) => reader.getByRole('combobox', { name, exact: true }).selectOption(value);
      await expect(title).toHaveText(['Old']);
      await expect(reader.getByText('Reach shelter sooner.')).toBeVisible();
      await reader.getByRole('button', { name: 'Filter', exact: true }).click();
      await pick('Role', 'DPS');
      await expect(title).toHaveText(['Secret']);
      await page.evaluate(() => {
        localStorage.setItem('cs-sensitive-hidden', '1');
        window.dispatchEvent(new Event('cs-sensitive-change'));
      });
      await expect(title).toHaveText(['Old']);
      await expect(reader).not.toContainText('Private subject');
      await expect(reader.locator('option').filter({ hasText: 'DPS' })).toHaveCount(0);
      await pick('Topic', 'Apps');
      await expect(title).toHaveText(['River']);
      await pick('Role', 'Lead');
      await expect(title).toHaveText(['Hill']);
      await pick('Subject', 'Map');
      await expect(reader.getByText('No questions match these filters.')).toBeVisible();
      await expect(title).toHaveCount(0);
      await pick('Role', 'Support');
      await expect(title).toHaveText(['River']);
      expect(await reader.locator('.cs-compass-refine').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
      await reader.getByRole('group', { name: 'Compass topics' }).getByRole('button', { name: /^All/ }).click();
      await expect(title).toHaveText(['Old']);
      await pick('Subject', 'Map');
      await reader.getByRole('button', { name: 'Next question' }).click();
      await expect(title).toHaveText(['Lake']);
      await reader.getByRole('button', { name: 'Clear filters' }).click();
      await expect(title).toHaveText(['Old']);
      await page.evaluate(() => {
        localStorage.setItem('cs-sensitive-hidden', '0');
        window.dispatchEvent(new Event('cs-sensitive-change'));
      });
      await expect(reader.locator('option').filter({ hasText: 'Private subject' })).toHaveCount(1);
      await pick('Subject', 'Story');
      await expect(title).toHaveText(['Camp']);
      const link = reader.getByRole('button', { name: 'Open Story', exact: true });
      if (standalone) await expect(link).toHaveCount(0);
      else {
        await link.click();
        await expect(reader).toHaveCount(0);
        await expect(page.getByRole('dialog', { name: /^Story/ })).toBeVisible({ timeout: 4000 });
      }
      expect(posts).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

for (const [label, id] of [['Skill', 'steve-skill-knight'], ['Enemy', 'cs-losing-track-of-the-evening']]) {
  test(`card-filters opens the referenced ${label} only`, async ({ page, context }) => {
    test.skip(process.env.CS_TEST_DAILY === '1', 'Uses the fictional Sheet roster only');
    await page.setViewportSize({ width: label === 'Skill' ? 390 : 1440, height: 844 });
    const question = { id: 'c_abc123', title: 'River', kind: 'question', context: 'A path',
      related: { kind: label.toLowerCase(), id }, options: [{ label: 'Check' }] };
    const { posts, errors } = await serve(page, context, [question], [], false);
    await page.goto(origin);
    await page.locator('.cs-compass-open').click();
    await page.getByRole('button', { name: 'Open ' + label, exact: true }).click();
    await expect(page.locator('dialog.cs-card-reader')).toHaveCount(0);
    await expect(page.locator('.cs-modal-wide').getByRole('button', { name: 'Something is wrong' })).toBeVisible();
    expect(posts).toEqual([]);
    expect(errors).toEqual([]);
  });
}
