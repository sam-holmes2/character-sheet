import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { asOwnSheet } from './ownSheet';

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
  cacheDir = await mkdtemp(join(tmpdir(), 'card-answers-'));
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

for (const width of [390, 741, 1440]) for (const companion of [false, true]) {
  test(`card answers at ${width} from ${companion ? 'companion' : 'launcher'}`, async ({ page, context }) => {
    let cards = ['Hidden', 'River', 'Valley', 'Forest'].map((title, i) => ({
      id: 'c_example' + i, kind: 'question', title, context: 'Choose a path.',
      category: 'Build', options: [{ label: 'Cross' }], private: !i,
    }));
    let revision = '';
    const posts: Record<string, unknown>[] = [];
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date().setHours(10, 0, 0, 0) });
    await context.routeWebSocket('**/*', () => {});
    await asOwnSheet(page);
    await context.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/__cards' && req.method() === 'POST') {
        const body = req.postDataJSON();
        posts.push(body);
        if (posts.length === 1) return route.fulfill({ status: 503, json: { ok: false } });
        if (revision && revision !== body.questionVersion) return route.fulfill({ status: 409, json: { ok: false } });
        if (body.answer || body.action === 'answer') cards = cards.filter(c => c.id !== body.id);
        return route.fulfill({ json: { ok: true } });
      }
      if (req.method() !== 'GET') return route.abort();
      if (url.pathname === '/__cards') return route.fulfill({ json: { cards: revision ? cards.map(c => ({
        ...c, questionVersion: revision, options: [{ label: 'Cross', effect: revision.startsWith('a') ? 'By foot' : 'By boat' }],
      })) : cards, total: cards.length, counts: { Build: cards.length } } });
      if (url.pathname === '/__capabilities') return route.fulfill({ json: { cards: true } });
      if (url.pathname.startsWith('/__')) return route.fulfill({ json: {} });
      return route.continue();
    });
    await context.addInitScript(() => {
      localStorage.setItem('cs-welcome-seen-v1', '1');
      localStorage.setItem('cs-sensitive-hidden', '1');
    });
    const reader = page.locator('dialog.cs-card-reader:modal');
    const title = reader.locator('.cs-card-slot-title');
    const answer = reader.getByLabel('Your own answer');
    const button = (name: string) => reader.getByRole('button', { name, exact: true });
    const open = async () => {
      await page.goto(origin + (companion ? '/?cards=1' : '/'));
      if (!companion) await page.locator('.cs-compass-open').click();
      await expect(title).toHaveText('River');
    };
    await open();
    // The first save fails: the words stay, and stay after a reload.
    await answer.fill('Take the ferry');
    await button('Submit').click();
    await expect(reader.locator('.cs-card-error')).toBeVisible();
    await open();
    await expect(answer).toHaveValue('Take the ferry');
    await button('Next question').click();
    await expect(title).toHaveText('Valley');
    await expect(answer).toHaveValue('');
    await answer.fill('Go east');
    expect(await reader.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await button('Submit').click();
    await expect(title).toHaveText('Forest');
    expect(posts[1]).toMatchObject({ action: 'answer', note: 'Go east', id: 'c_example2' });
    await answer.fill('Follow stream');
    await button('Submit').click();
    await expect(title).toHaveText('River');
    await expect(answer).toHaveValue('Take the ferry');
    expect(posts[2]).toMatchObject({ action: 'answer', note: 'Follow stream', id: 'c_example3' });
    expect(posts).toHaveLength(3);
    await page.evaluate(() => sessionStorage.removeItem('cs-cards-passed'));
    cards = [cards[1], { ...cards[1], id: 'c_next', title: 'Brook' }];
    revision = 'a'.repeat(64);
    await open();
    const hide = (value: boolean) => page.evaluate(hidden => {
      localStorage.setItem('cs-sensitive-hidden', hidden ? '1' : '0');
      window.dispatchEvent(new Event('cs-sensitive-change'));
    }, value);
    await expect(answer).toBeDisabled();
    await expect(answer).toHaveValue('');
    await hide(false);
    await button('Use my draft').click();
    await expect(answer).toHaveValue('Take the ferry');
    revision = 'b'.repeat(64);
    await button('Submit').click();
    await expect(reader.getByText(/Changed options/)).toBeVisible();
    await expect(reader.getByText('By boat')).toBeVisible();
    // Refused mid-answer: the new wording is on screen with the words kept, so the same button sends them.
    await expect(button('Submit')).toBeEnabled();
    await expect(answer).toHaveValue('Take the ferry');
    expect(posts[3].questionVersion).toBe('a'.repeat(64));
    // Reworded between visits: an older draft waits for review, and stays hidden with sensitive things hidden.
    revision = 'c'.repeat(64);
    await open();
    await expect(answer).toBeDisabled();
    await expect(answer).toHaveValue('');
    await hide(false);
    await expect(answer).toHaveValue('Take the ferry');
    await button('Use my draft').click();
    expect(posts).toHaveLength(4);
    await button('Submit').click();
    await expect(title).not.toHaveText('River');
    expect(posts).toHaveLength(5);
    expect(posts[4].questionVersion).toBe(revision);
    expect(errors).toEqual([]);
  });
}
