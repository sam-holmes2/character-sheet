import { test, expect, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { asOwnSheet } from './ownSheet';

/** After Submit or Next, Compass opens the top question still waiting in the chosen tab, new arrivals included. Made-up cards. */
let server: ViteDevServer;
let cacheDir: string;
let origin: string;
test.use({ serviceWorkers: 'block', launchOptions: { executablePath: process.env.CS_CHROMIUM } });
// This file starts its own development server, whose first pages are slow on a busy computer.
test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'card-next-'));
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

type Card = { id: string; kind: string; title: string; context: string; category: string; options: { label: string }[]; recommendation: number };
const card = (title: string, category = 'Body'): Card =>
  ({ id: 'c_' + title.toLowerCase(), kind: 'question', title, context: 'Choose a path.', category, options: [{ label: 'Cross' }], recommendation: 0 });

/** A small card store: the array is the ranking, and an answered card leaves it. */
async function compass(page: Page, cards: Card[], tab: string) {
  const store = { cards, fail: false, posts: [] as Record<string, unknown>[] };
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date().setHours(10, 0, 0, 0));
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/*', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/__capabilities') return route.fulfill({ json: { cards: true } });
    if (url.pathname === '/__cards' && req.method() === 'POST') {
      store.posts.push(req.postDataJSON());
      if (store.fail) return route.fulfill({ status: 409, json: { ok: false } });
      store.cards = store.cards.filter((c) => c.id !== req.postDataJSON().id);
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === '/__cards') {
      const want = url.searchParams.get('category');
      const counts: Record<string, number> = {};
      for (const c of store.cards) counts[c.category] = (counts[c.category] ?? 0) + 1;
      return route.fulfill({ json: { cards: store.cards.filter((c) => !want || c.category === want), total: store.cards.length, counts, snoozed: [] } });
    }
    if (url.pathname.startsWith('/__')) return route.fulfill({ json: {} });
    return route.continue();
  });
  await asOwnSheet(page);
  await page.addInitScript(() => localStorage.setItem('cs-welcome-seen-v1', '1'));
  await page.goto(origin);
  await page.locator('.cs-compass-open').click();
  const reader = page.locator('dialog.cs-card-reader:modal');
  const tabButton = reader.getByRole('group', { name: 'Compass topics' }).getByRole('button', { name: new RegExp(`^${tab}`) });
  await reader.getByRole('button', { name: /^Filter/ }).click();
  await tabButton.click();
  const title = reader.locator('.cs-card-slot-title');
  const next = reader.getByRole('button', { name: 'Next question' });
  const answer = reader.getByRole('textbox', { name: 'Your own answer' });
  return { store, reader, tabButton, title, next, answer, errors };
}

for (const tab of ['All', 'Body']) {
  test(`card-next ${tab}: Submit and Next open the top waiting question, new ones included`, async ({ page }) => {
    const { store, reader, tabButton, title, next, answer, errors } = await compass(page, [card('Alder'), card('Birch'), card('Cedar'), card('Tax', 'Upkeep')], tab);
    await expect(title).toHaveText('Alder');
    await next.click();
    await expect(title).toHaveText('Birch');
    // One arrives at the top of this tab, one at the top of another tab.
    store.cards.unshift(card('Elm'));
    if (tab === 'Body') store.cards.unshift(card('Rates', 'Upkeep'));
    await next.click();
    await expect(title).toHaveText('Elm');
    store.cards.unshift(card('Fir'));
    await answer.fill('Go north');
    await reader.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(title).toHaveText('Fir');
    await reader.locator('.cs-card-option').click();
    // Alder and Birch were passed with Next, so they wait until the rest are done.
    await expect(title).toHaveText('Cedar');
    await expect(tabButton).toHaveAttribute('aria-pressed', 'true');
    expect(errors).toEqual([]);
  });

  test(`card-next ${tab}: a new round never starts on the question just left`, async ({ page }) => {
    const { title, next } = await compass(page, [card('Alder'), card('Birch')], tab);
    for (const now of ['Alder', 'Birch', 'Alder', 'Birch']) {
      await expect(title).toHaveText(now);
      await next.click();
    }
    await expect(title).toHaveText('Alder');
  });

  test(`card-next ${tab}: an arrival never replaces the question being read, typed in or refused`, async ({ page }) => {
    const { store, reader, tabButton, title, answer } = await compass(page, [card('Alder'), card('Birch')], tab);
    await expect(title).toHaveText('Alder');
    store.cards.unshift(card('Elm'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(tabButton).toContainText('3');
    await expect(title).toHaveText('Alder');
    await answer.fill('Half an ans');
    store.cards.unshift(card('Fir'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(300);
    await expect(title).toHaveText('Alder');
    await expect(answer).toHaveValue('Half an ans');
    store.fail = true;
    await reader.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(reader.getByText('That did not save. Try again.')).toBeVisible();
    await expect(title).toHaveText('Alder');
    await expect(answer).toHaveValue('Half an ans');
    // The words outlive a reload.
    await page.reload();
    expect(await page.evaluate(() => localStorage.getItem('cs-card-note-drafts'))).toContain('Half an ans');
  });
}

for (const tab of ['All', 'Body']) test(`card-next ${tab}: Back returns to the question just left, with its half-written answer`, async ({ page }) => {
  const { store, reader, title, next, answer } = await compass(page, [card('Alder'), card('Birch')], tab);
  const previous = reader.getByRole('button', { name: 'Previous question' });
  await expect(previous).toBeDisabled();
  await answer.fill('Half an ans');
  store.cards.unshift(card('Elm'));
  await next.click();
  await expect(title).toHaveText('Elm');
  await expect(answer).toHaveValue('');
  await previous.click();
  await expect(title).toHaveText('Alder');
  await expect(answer).toHaveValue('Half an ans');
  await next.click();
  await expect(title).toHaveText('Elm');
});

test('card-next: More shows the background, starts closed on every question, and is absent without one', async ({ page }) => {
  const prompt = (c: Card, rest: string) => `Use the cs-update skill. Card ${c.id}: ${c.title}\nContext: ${c.context}\n${rest}`;
  const alder = card('Alder');
  const birch = card('Birch');
  const cedar = card('Cedar');
  const { reader, title, next } = await compass(page, [
    // As sent by a server that only puts it in the Discuss text, whole and cut off, and by one that sends the field.
    { ...alder, chatPrompt: prompt(alder, 'Detail: The old path floods.\n- Sources: two maps\nSources: none\nTalk it through.') },
    { ...birch, chatPrompt: prompt(birch, 'Detail: The bridge was built in') },
    { ...cedar, detail: 'The ferry runs daily.' },
    card('Dogwood'),
  ] as Card[], 'All');
  const more = reader.getByRole('button', { name: 'More', exact: true });
  const panel = reader.getByRole('dialog', { name: 'More about this question' });
  for (const [name, text, cut] of [['Alder', 'The old path floods.', false], ['Birch', 'The bridge was built in', true], ['Cedar', 'The ferry runs daily.', false]] as const) {
    await expect(title).toHaveText(name);
    await expect(panel).toHaveCount(0);
    await more.click();
    await expect(panel.getByText(text)).toBeVisible();
    await expect(panel).not.toContainText('Talk it through');
    await expect(panel.getByText(/cut short/)).toHaveCount(cut ? 1 : 0);
    // Escape and Close both leave the question open.
    if (cut) await page.keyboard.press('Escape');
    else await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
    await expect(title).toHaveText(name);
    await expect(more).toBeFocused();
    await next.click();
  }
  await expect(title).toHaveText('Dogwood');
  await expect(more).toHaveCount(0);
});

test('card-next: a question reworded while it is answered keeps the words, shows the new wording and says so', async ({ page }) => {
  const old = 'a'.repeat(64);
  const alder = { ...card('Alder'), questionVersion: old, options: [{ label: 'Cross' }, { label: 'Wait' }] } as Card;
  const { store, reader, title, answer } = await compass(page, [alder, card('Birch')], 'All');
  const said = reader.locator('.cs-card-error');
  const reword = (name: string, version: string) => { store.cards[0] = { ...store.cards[0]!, title: name, questionVersion: version } as Card; };
  await expect(title).toHaveText('Alder');

  // Picked: the pick is named, and nothing counts as answered.
  reword('Alder, shorter', 'b'.repeat(64));
  store.fail = true;
  await reader.locator('.cs-card-option', { hasText: 'Wait' }).click();
  await expect(title).toHaveText('Alder, shorter');
  await expect(said).toContainText('reworded while you were answering');
  await expect(said).toContainText('You picked “Wait”.');

  // Typed: the words survive, and pressing Submit again saves them against the new wording.
  await answer.fill('Go round');
  reword('Alder, shortest', 'c'.repeat(64));
  await reader.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(title).toHaveText('Alder, shortest');
  await expect(said).toContainText('What you typed is kept.');
  await expect(answer).toHaveValue('Go round');
  await expect(said).toContainText('Changed title.');
  store.fail = false;
  await reader.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(title).toHaveText('Birch');
  await expect(said).toHaveCount(0);
  expect(store.posts.at(-1)).toMatchObject({ action: 'answer', id: 'c_alder', note: 'Go round', questionVersion: 'c'.repeat(64) });

  // Taken away meanwhile: say so, on the next question.
  store.cards = [card('Cedar')];
  store.fail = true;
  await answer.fill('Too late');
  await reader.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(title).toHaveText('Cedar');
  await expect(said).toContainText('answered or taken away');
});

test('card-next: words typed before an update survive it and a reload, against old wording and new', async ({ page }) => {
  // Exactly what the version before this one left in the browser: current, reworded since, and its oldest form.
  const now = 'b'.repeat(64);
  await page.addInitScript((version) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('cs-card-note-drafts', JSON.stringify({
      c_alder: { text: 'Typed on the old wording', questionVersion: 'a'.repeat(64) },
      c_birch: { text: 'Typed on this wording', questionVersion: version },
      c_cedar: 'Typed long ago',
    }));
  }, now);
  const cards = ['Alder', 'Birch', 'Cedar'].map((name) => ({ ...card(name), questionVersion: now }) as Card);
  const { store, reader, title, answer } = await compass(page, cards, 'All');
  const submit = reader.getByRole('button', { name: 'Submit', exact: true });
  for (let visit = 0; visit < 2; visit += 1) {
    await expect(title).toHaveText('Alder');
    await expect(answer).toHaveValue('Typed on the old wording');
    await expect(answer).toBeDisabled();
    if (!visit) {
      await page.reload();
      await page.locator('.cs-compass-open').click();
    }
  }
  await reader.getByRole('button', { name: 'Use my draft' }).click();
  await submit.click();
  await expect(title).toHaveText('Birch');
  await expect(answer).toHaveValue('Typed on this wording');

  // Refused, then reloaded before trying again: still there, and one press saves it.
  store.cards[0] = { ...store.cards[0]!, title: 'Birch, shorter', questionVersion: 'c'.repeat(64) } as Card;
  store.fail = true;
  await submit.click();
  await expect(title).toHaveText('Birch, shorter');
  await page.reload();
  await page.locator('.cs-compass-open').click();
  await expect(answer).toHaveValue('Typed on this wording');
  store.fail = false;
  await submit.click();
  await expect(title).toHaveText('Cedar');
  await expect(answer).toHaveValue('Typed long ago');
  await reader.getByRole('button', { name: 'Use my draft' }).click();
  await submit.click();
  await expect.poll(() => store.posts.filter((p) => p.action === 'answer').map((p) => p.note))
    .toEqual(['Typed on the old wording', 'Typed on this wording', 'Typed on this wording', 'Typed long ago']);
});

test('card-next: the question, one line above it and its answers, with every filter behind one button', async ({ page }) => {
  const cards = [{ ...card('Alder'), topic: 'Self', subject: 'Paths', element: 'Air' }, card('Birch'), card('Tax', 'Upkeep')] as Card[];
  const { reader, title } = await compass(page, cards, 'All');
  // Left open, it opens closed next time.
  await reader.getByRole('button', { name: 'Close Compass' }).click();
  await expect(page.getByRole('group', { name: 'Compass topics' })).toHaveCount(0);
  await page.locator('.cs-compass-open').click();
  await expect(title).toHaveText('Alder');
  await expect(reader.getByRole('group', { name: 'Compass topics' })).toHaveCount(0);
  await expect(reader.locator('select')).toHaveCount(0);
  await expect(reader.locator('.cs-compass-labels')).toHaveText(/^Body\s*Lead\s*Paths$/);
  await expect(reader.getByRole('button', { name: /Hide|Feedback|Helpful/ })).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Next question' })).toHaveCount(1);
  await reader.getByRole('button', { name: 'Filter', exact: true }).click();
  await reader.getByRole('group', { name: 'Compass topics' }).getByRole('button', { name: /^Upkeep/ }).click();
  await expect(title).toHaveText('Tax');
  await expect(reader.getByRole('button', { name: 'Filter: Upkeep' })).toHaveAttribute('aria-expanded', 'true');
});

test('card-next: a note typed before tapping a choice is saved with that choice', async ({ page }) => {
  const { store, reader, title, answer } = await compass(page, [{ ...card('Alder'), options: [{ label: 'Cross' }, { label: 'Wait' }] } as Card, card('Birch')], 'All');
  await expect(title).toHaveText('Alder');
  await expect(answer).toHaveAttribute('placeholder', 'Add a note, or your own answer');
  await answer.fill('Only if it is dry');
  await reader.locator('.cs-card-option', { hasText: 'Cross' }).click();
  await expect(title).toHaveText('Birch');
  expect(store.posts).toEqual([expect.objectContaining({ action: 'answer', id: 'c_alder', option: 'Cross', note: 'Only if it is dry' })]);
  await expect(answer).toHaveValue('');
});

test('card-next: a follow-up opens next and says which answer it follows, unless private things are hidden', async ({ page }) => {
  const { store, reader, title, answer } = await compass(page, [card('Alder'), card('Birch')], 'All');
  await expect(reader.locator('.cs-card-follows')).toHaveCount(0);
  await answer.fill('Make it calmer');
  store.cards.unshift({ ...card('Elm'), follows: { id: 'c_alder', said: 'make it calmer' } } as Card);
  await reader.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(title).toHaveText('Elm');
  await expect(reader.locator('.cs-card-follows')).toHaveText('Following your answer “make it calmer”');
  await page.evaluate(() => { localStorage.setItem('cs-sensitive-hidden', '1'); window.dispatchEvent(new Event('cs-sensitive-change')); });
  await expect(title).toHaveText('Elm');
  await expect(reader.locator('.cs-card-follows')).toHaveCount(0);
});

test('card-next: Later puts a question aside, keeps what was typed and opens the next one', async ({ page }) => {
  const { store, reader, title, answer, errors } = await compass(page, [card('Alder'), card('Birch')], 'All');
  await expect(title).toHaveText('Alder');
  await answer.fill('Half an answer');
  await reader.getByRole('button', { name: 'Later' }).click();
  await expect(title).toHaveText('Birch');
  expect(store.posts).toEqual([expect.objectContaining({ action: 'later', id: 'c_alder' })]);
  store.cards = [card('Alder')];
  await reader.getByRole('button', { name: 'Later' }).click();
  await expect(title).toHaveText('Alder');
  await expect(answer).toHaveValue('Half an answer');
  expect(errors).toEqual([]);
});
