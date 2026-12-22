import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

let server: ViteDevServer | undefined;
let cacheDir: string;
let origin: string;

test.use({ serviceWorkers: 'block', launchOptions: { executablePath: process.env.CS_CHROMIUM } });

test.beforeAll(async () => {
  if (process.env.CS_TEST_DAILY === '1') {
    origin = 'http://127.0.0.1:5173';
    return;
  }
  cacheDir = await mkdtemp(join(tmpdir(), 'feedback-'));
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
  test(`feedback and answers at ${width} from ${companion ? 'companion' : 'launcher'}`, async ({ page, context }) => {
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
    const feedback = reader.getByLabel('Feedback about the question');
    const button = (name: string) => reader.getByRole('button', { name, exact: true });
    const open = async () => {
      await page.goto(origin + (companion ? '/?cards=1' : '/'));
      if (!companion) await page.locator('.cs-compass-open').click();
      await expect(title).toHaveText('River');
    };
    await open();
    await answer.fill('Take the ferry');
    await button('Feedback').click();
    await feedback.fill('Show distance');
    await button('Send feedback only').click();
    await expect(reader.locator('.cs-card-error')).toBeVisible();
    await open();
    await expect(feedback).toHaveValue('Show distance');
    await expect(answer).toHaveValue('Take the ferry');
    await button('Send feedback only').click();
    await expect(feedback).toHaveCount(0);
    expect(posts[0]).toEqual({ action: 'feedback', id: 'c_example1', text: 'Show distance', submissionId: expect.any(String) });
    expect(posts[1]).toEqual(posts[0]);
    await expect(answer).toHaveValue('Take the ferry');
    await button('Helpful question').click();
    await expect(button('Helpful question')).toBeEnabled();
    await button('Unhelpful question').click();
    await expect(title).toHaveText('Valley');
    for (const [i, rating] of ['up', 'down'].entries()) {
      expect(posts[i + 2]).toEqual({ action: 'feedback', id: 'c_example1', rating, text: '', submissionId: expect.any(String) });
    }
    await expect(answer).toHaveValue('');
    await button('Feedback').click();
    await feedback.fill('Explain terrain');
    await answer.fill('Go east');
    expect(await reader.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await button('Submit').click();
    await expect(title).toHaveText('Forest');
    expect(posts[4]).toMatchObject({ action: 'feedback', text: 'Explain terrain', answer: { note: 'Go east' }, id: 'c_example2' });
    await answer.fill('Follow stream');
    await button('Submit').click();
    await expect(title).toHaveText('River');
    await expect(answer).toHaveValue('Take the ferry');
    expect(posts[5]).toMatchObject({ action: 'answer', note: 'Follow stream', id: 'c_example3' });
    expect(posts).toHaveLength(6);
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
    await button('Use drafts here').click();
    await expect(answer).toHaveValue('Take the ferry');
    if (width !== 390) {
      await button('Feedback').click();
      await feedback.fill('Show crossing time');
    }
    revision = 'b'.repeat(64);
    const send = button(width === 741 ? 'Send feedback only' : 'Submit');
    await send.click();
    await expect(reader.getByText(/Changed options/)).toBeVisible();
    await expect(reader.getByText('By boat')).toBeVisible();
    await expect(send).toBeDisabled();
    expect(posts[6].questionVersion).toBe('a'.repeat(64));
    await hide(true);
    await expect(answer).toHaveValue('');
    await expect(feedback).toHaveCount(0);
    await open();
    await expect(answer).toBeDisabled();
    await hide(false);
    await expect(answer).toHaveValue('Take the ferry');
    if (width !== 390) await expect(feedback).toHaveValue('Show crossing time');
    await button('Use drafts here').click();
    expect(posts).toHaveLength(7);
    await send.click();
    if (width === 741) {
      await expect(feedback).toHaveCount(0);
      await expect(answer).toHaveValue('Take the ferry');
      expect(posts[7].answer).toBeUndefined();
    } else await expect(title).not.toHaveText('River');
    expect(posts).toHaveLength(8);
    expect(posts[7].questionVersion).toBe(revision);
    if (width !== 390) expect(posts[7].submissionId).not.toBe(posts[6].submissionId);
    expect(errors).toEqual([]);
  });
}
