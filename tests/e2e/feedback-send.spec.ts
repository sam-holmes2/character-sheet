import { expect, test, type Page, type Route } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { card, open, tick } from './feedbackPage';

/** Runs the source with a made-up inbox, since a real build has none until the maker's page is live. */
const INBOX = 'https://inbox.test';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
let server: ViteDevServer | undefined;
let cacheDir = '';
let origin = '';
let notes: unknown[] = [];
let answer: (route: Route) => Promise<void> | void;

test.use({ serviceWorkers: 'block' });
// This file starts its own development server, whose first pages are slow on a busy computer.
test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'feedback-send-'));
  server = await createServer({
    configFile: false, envFile: false, cacheDir,
    define: { 'import.meta.env.VITE_TEST_FEEDBACK_INBOX': JSON.stringify(INBOX), 'import.meta.env.VITE_DEFAULT_SHEET': JSON.stringify('steve') },
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react/jsx-runtime'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls!.local[0]!).origin;
});
test.afterAll(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});
test.beforeEach(async ({ context }) => {
  notes = [];
  answer = (route) => route.fulfill({ status: 201, headers: CORS });
  await context.addInitScript(() => localStorage.setItem('cs-welcome-seen-v1', '1'));
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === INBOX) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      notes.push(request.postDataJSON());
      return answer(route);
    }
    if (url.origin !== origin || request.method() !== 'GET') return route.abort();
    if (url.pathname.startsWith('/__')) return route.fulfill({ json: {} });
    return route.continue();
  });
});

async function openForm(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Tell the maker what you think' }).click();
  return page.getByRole('dialog', { name: 'Alpha feedback' });
}
async function write(page: Page, words: string) {
  const form = await openForm(page);
  await form.getByLabel('Your feedback').fill(words);
  return form;
}

test.describe('Sending feedback', () => {
  test('waits for a finished Quest, then "Not now" is remembered', async ({ page }) => {
    await open(page, {}, origin);
    await expect(card(page)).toBeHidden();
    await tick(page);
    await expect(card(page)).toContainText('How am I doing?');
    await card(page).getByRole('button', { name: 'Not now' }).click();
    await expect(card(page)).toBeHidden();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Moss' }).first()).toBeVisible();
    await expect(card(page)).toBeHidden();
  });

  for (const [when, how] of [['on a hard day', { clarity: 20 }], ['late at night', { time: '22:30:00' }], ['after "Don’t ask again"', { mark: { stopped: true } }]] as const) {
    test(`stays away ${when}`, async ({ page }) => {
      await open(page, how, origin);
      await tick(page);
      await expect.poll(() => page.evaluate(() => localStorage.getItem('feedback-mark'))).toContain('wonMs');
      await expect(card(page)).toBeHidden();
    });
  }

  test('shows one small line on the day of setting up', async ({ page }) => {
    await open(page, { mark: { days: [], setUpOn: '2026-06-20' } }, origin);
    const line = page.getByText('Anything confusing?');
    await expect(line).toBeVisible();
    await page.locator('.cs-feedback-line').getByRole('button', { name: 'Close' }).click();
    await expect(line).toBeHidden();
  });

  test('the form shows everything before anything goes, and keeps what was written', async ({ page }) => {
    await open(page, { mark: { stopped: true } }, origin);
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByRole('button', { name: 'Tell the maker what you think' }).click();
    const form = page.getByRole('dialog', { name: 'Alpha feedback' });
    await expect(form.getByText('A screenshot shows everything on it')).toBeVisible();
    const next = form.getByRole('button', { name: 'See what would go' });
    await expect(next).toBeDisabled();
    await form.getByLabel('Your feedback').fill('The Quests screen helps.');

    // Not a picture: said plainly, and the words stay.
    const file = form.locator('input[type="file"]');
    await file.setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
    await expect(form.getByRole('alert')).toContainText('could not be opened');

    await file.setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: await page.screenshot() });
    await expect(form.getByAltText('The screenshot you added')).toBeVisible();
    await form.getByRole('button', { name: 'Remove screenshot' }).click();
    await expect(form.getByAltText('The screenshot you added')).toBeHidden();
    await form.getByLabel(/How to reach you/).fill('robin@example.com');

    await form.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByRole('button', { name: 'Tell the maker what you think' }).click();
    await expect(form.getByLabel('Your feedback')).toHaveValue('The Quests screen helps.');

    await next.click();
    await expect(form).toContainText('The Quests screen helps.');
    await expect(form).toContainText('robin@example.com');
    await expect(form.getByRole('definition').nth(1)).toHaveText('None');
    expect(notes).toEqual([]);
  });

  test('a note on its way is locked, even if the form is closed, and goes once', async ({ page }) => {
    let land = () => {};
    answer = async (route) => { await new Promise<void>((done) => { land = done; }); await route.fulfill({ status: 201, headers: CORS }); };
    await open(page, { mark: { stopped: true } }, origin);
    const form = await write(page, 'I want to kill myself');
    await expect(form.locator('.cs-chat-help')).toBeVisible();
    await form.getByRole('button', { name: 'See what would go' }).click();
    await expect(form.locator('.cs-chat-help')).toBeVisible();
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('button', { name: 'Sending' })).toBeDisabled();
    await expect(form.getByRole('button', { name: 'Change it' })).toBeDisabled();
    await form.getByRole('button', { name: 'Close' }).click();
    await openForm(page);
    await expect(form.getByRole('button', { name: 'Sending' })).toBeDisabled();
    await expect(form.getByLabel('Your feedback')).toBeHidden();
    await expect.poll(() => notes.length).toBe(1);
    land();
    await expect(form.getByRole('status')).toHaveText('Sent. Thank you.');
    await expect(form.locator('.cs-chat-help')).toBeVisible();
    expect(notes).toEqual([{ words: 'I want to kill myself', contact: '' }]);
    await form.getByRole('button', { name: 'Close' }).click();
    await openForm(page);
    await expect(form.getByLabel('Your feedback')).toHaveValue('');
  });

  test('a very detailed picture is made small enough to send', async ({ page }) => {
    await open(page, { mark: { stopped: true } }, origin);
    const form = await write(page, 'Look at this.');
    const noise = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1600;
      const pen = canvas.getContext('2d')!;
      const dots = pen.createImageData(1600, 1600);
      for (let i = 0; i < dots.data.length; i += 1) dots.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
      pen.putImageData(dots, 0, 0);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    await form.locator('input[type="file"]').setInputFiles({ name: 'noise.png', mimeType: 'image/png', buffer: Buffer.from(noise, 'base64') });
    await expect(form.getByAltText('The screenshot you added')).toBeVisible();
    await form.getByRole('button', { name: 'See what would go' }).click();
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('status')).toHaveText('Sent. Thank you.');
    const { picture } = notes[0] as { picture: string };
    expect(picture.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(picture.length).toBeLessThanOrEqual(1_400_000);
  });

  test('a note that fails is still there to try again', async ({ page }) => {
    answer = (route) => route.fulfill({ status: 500, headers: CORS });
    await open(page, { mark: { stopped: true } }, origin);
    const form = await write(page, 'The Quests screen helps.');
    await form.getByRole('button', { name: 'See what would go' }).click();
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('alert')).toContainText('It was not sent');
    await form.getByRole('button', { name: 'Change it' }).click();
    await expect(form.getByLabel('Your feedback')).toHaveValue('The Quests screen helps.');
  });

  test('a full page says so, and offers the words back', async ({ page }) => {
    answer = (route) => route.fulfill({ status: 507, headers: CORS });
    await open(page, { mark: { stopped: true } }, origin);
    const form = await write(page, 'The Quests screen helps.');
    await form.getByRole('button', { name: 'See what would go' }).click();
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('alert')).toContainText('can’t take any more right now');
    await expect(form.getByRole('button', { name: 'Copy my words' })).toBeEnabled();
    await expect(form.getByRole('button', { name: 'Send' })).toBeHidden();
  });

  test('closing the form gives up on a picture still opening', async ({ page }) => {
    let land = () => {};
    answer = async (route) => { await new Promise<void>((done) => { land = done; }); await route.fulfill({ status: 201, headers: CORS }); };
    await page.addInitScript(() => {
      const real = window.createImageBitmap.bind(window);
      const slow = window as unknown as { openPicture?: () => void };
      window.createImageBitmap = (async (file: Blob) => { await new Promise<void>((done) => { slow.openPicture = done; }); return real(file); }) as typeof window.createImageBitmap;
    });
    await open(page, { mark: { stopped: true } }, origin);
    const form = await write(page, 'The Quests screen helps.');
    await form.locator('input[type="file"]').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: await page.screenshot() });
    await expect(form.getByText('Opening', { exact: true })).toBeVisible();
    await form.getByRole('button', { name: 'Close' }).click();
    await openForm(page);
    await form.getByRole('button', { name: 'See what would go' }).click();
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('button', { name: 'Sending' })).toBeDisabled();
    await page.evaluate(() => (window as unknown as { openPicture: () => void }).openPicture());
    await page.waitForTimeout(500);
    await expect(form.getByRole('definition').nth(1)).toHaveText('None');
    await expect(form.getByRole('button', { name: 'Sending' })).toBeDisabled();
    land();
    await expect(form.getByRole('status')).toHaveText('Sent. Thank you.');
    expect(notes).toEqual([{ words: 'The Quests screen helps.', contact: '' }]);
  });
});
