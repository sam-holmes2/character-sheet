/**
 * Real-flow smoke check against the running CS (http://127.0.0.1:5173), in a throwaway browser
 * profile so the user's real sheet is never touched. Catches the "it compiles but the flow is broken" class:
 * page errors, dead tabs, and the card answer round trip through the dev bridge into cards.py.
 *
 *   node scripts/smoke.ts            # exit 1 on any failure
 *   node scripts/smoke.ts --card     # also raise a CS flag card listing what failed
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page, type Route } from 'playwright-core';
import { browserPath } from './browser-path.ts';
import { asOwnSheet } from '../tests/e2e/ownSheet.ts';
import { FakeDriveHttp } from '../src/dev/fakeDriveHttp.ts';
import { findSamosDir } from './samosDir.ts';
import { makeStandInData, refuseOwnersServer, refuseRealData } from './standInData.ts';

// The build's private-content scan is told where the owner's sheet is. No test may load it.
delete process.env.CS_LOCAL_DATA;
const executablePath = browserPath(process.env.CS_CHROMIUM, chromium.executablePath());
const ROOT = join(import.meta.dirname, '..');
/** One the system says nobody is using, so two checkouts never meet on it. */
const freePort = () => new Promise<number>((ok, no) => {
  const s = createServer().once('error', no).listen(0, '127.0.0.1', () => {
    const { port } = s.address() as { port: number };
    s.close(() => ok(port));
  });
});
const STAND_IN = makeStandInData();
process.on('exit', STAND_IN.remove);
/** Starts this checkout's own Vite on a free port, on stand-in data only; `stop` also runs if the check dies part way. */
async function startVite(env: Record<string, string>): Promise<{ url: string; stop(): void }> {
  const port = await freePort();
  const serverEnv = { ...process.env, CS_PLUGIN: existsSync(join(ROOT, 'personal/samos-plugin/plugin.ts')) ? 'personal/samos-plugin/plugin.ts' : '', SAMOS_DIR: undefined, SAMOS_VAULT: undefined, CS_CARDS_VAULT: undefined, ...STAND_IN.env, ...env };
  refuseRealData(serverEnv);
  const vite = spawn(join(ROOT, 'node_modules', '.bin', 'vite'), ['--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT, env: serverEnv, stdio: 'ignore',
  });
  const stop = () => vite.kill();
  process.on('exit', stop);
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 240 && !(await fetch(url).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 250));
  return { url, stop };
}

/**
 * CS-199 (20 Dec 2026): 5173 serves a private sheet, so the check used to pass on personal data
 * and fail on a clean core. Without CS_URL it runs its own server on the fictional Steve sheet, as releases do.
 */
if (process.env.CS_URL) refuseOwnersServer(process.env.CS_URL);
const OWN_SERVER = process.env.CS_URL ? null : await startVite({ VITE_DEFAULT_SHEET: 'steve' });
const BASE = process.env.CS_URL ?? OWN_SERVER!.url;
/** WelcomeTour's WELCOME_SEEN_KEY: a clean browser otherwise opens the tour, whose scrim blocks every click. */
const skipWelcome = () => localStorage.setItem('cs-welcome-seen-v1', '1');
const SAMOS = findSamosDir() ?? join(homedir(), 'SamOS');
const CARDS = join(SAMOS, '.scripts/cards.py');
const failures: string[] = [];

let ran = 0;
/** `--only words` runs just the steps with those words in their name, while working on one. */
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] ?? '' : '';

async function step(name: string, fn: () => Promise<void>) {
  if (!name.includes(ONLY)) return;
  ran += 1;
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    const [first, ...more] = (e as Error).message.split('\n');
    failures.push(`${name}: ${first}`);
    // What it was waiting for, so a timeout says where.
    console.log(`FAIL ${name}: ${[first, ...more.filter((l) => /waiting for|intercepts/.test(l)).slice(0, 2)].join(' ')}`);
  }
}

/** Steps that need the private SamOS overlay (card bridge, cards.py); skipped in the public core. */
const HAS_OVERLAY = existsSync(join(import.meta.dirname, '..', 'personal', 'samos-plugin', 'plugin.ts'));
async function overlayStep(name: string, fn: () => Promise<void>) {
  if (!HAS_OVERLAY && name.includes(ONLY)) return void console.log(`skip ${name} (needs the private overlay)`);
  await step(name, fn);
}

/** `vault` runs cards.py against a throwaway store; without it, the real one (only the --card failure flag uses that). */
function cards(args: string[], input?: string, vault?: string): unknown {
  const env = vault ? { ...process.env, SAMOS_VAULT: vault } : process.env;
  return JSON.parse(execFileSync('python3', [CARDS, ...args], { cwd: SAMOS, input, encoding: 'utf8', env }) || 'null');
}

const browser = await chromium.launch({ executablePath, headless: true });
const mainContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await mainContext.addInitScript(skipWelcome);
await asOwnSheet(mainContext); // cards, usage and the private chat are off on Steve
const page = await mainContext.newPage();
/** Every step starts with the saved sheet in, or on a busy Mac it lands on top of what the step has just added. */
const plainGoto = page.goto.bind(page);
page.goto = async (...args) => {
  const response = await plainGoto(...args);
  await page.waitForFunction(() => '__csApplyOperations' in window, undefined, { timeout: 20_000 });
  return response;
};
// Mid-morning, so the evening wind-down pop-up never covers the page under test.
const MORNING = new Date();
MORNING.setHours(10, 0, 0, 0);
await page.clock.install({ time: MORNING });
const pageErrors: string[] = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && pageErrors.push(m.text()));

await step('loads with the right title', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const title = await page.title();
  if (!title.startsWith('Character Sheet')) throw new Error(`title was "${title}"`);
  await page.waitForSelector('.cs-hud-header', { timeout: 10_000 });
});

await step('floating pill shows live Claude usage left per account, not the header', async () => {
  // Made-up readings: the real ones never reach a test server.
  const soon = (h: number) => new Date(MORNING.getTime() + h * 3_600_000).toISOString();
  const entries = [['claude-personal', 'Personal'], ['claude-work', 'Work'], ['codex', 'Codex']].map(([id, label], i) => ({
    id, label, fiveHourUsed: [10, 25, 60][i], weekUsed: [20, 90, 30][i], status: 'ok', credits: i === 2 ? 12345 : null, ageSec: 5, fiveHourReset: soon(2), weekReset: soon(72),
  }));
  await page.route('**/__capabilities', async (r) => {
    const own = (await r.fetch().then((x) => x.json()).catch(() => ({}))) as object;
    await r.fulfill({ json: { ...own, aiUsage: true } });
  });
  await page.route('**/__local-ai-usage.json', (r) => r.fulfill({ json: { entries } }));
  await page.reload({ waitUntil: 'networkidle' });
  if (await page.locator('.cs-hud-header [data-testid=ai-usage-strip]').count()) throw new Error('usage strip is back in the header');
  const strip = page.locator('.cs-floating-status [data-testid=ai-usage-strip]');
  await strip.waitFor({ timeout: 5_000 });
  const labels = await strip.locator('.cs-ai-usage-item').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
  for (const e of entries) {
    const label = labels.find((l) => l.startsWith(`${e.label}:`));
    if (!label) throw new Error(`usage pill is missing ${e.label}`);
    if ((label.match(/\d+% left/g) ?? []).length < 2) throw new Error(`expected 5h and week headroom left, got: ${label}`);
  }
  if (await strip.locator('.is-claude-work .cs-ai-usage-batt').count() !== 2) throw new Error('Missing Work windows');
  if (await strip.locator('[data-testid=credit-battery] .cs-ai-usage-batt').count() !== 1) throw new Error('Missing Codex credit battery');
  const resets = await strip.locator('.cs-ai-usage-reset').allInnerTexts();
  if (resets.length < entries.length * 2 || resets.some((r) => !/^\d+(d|h|m)/.test(r))) throw new Error(`expected a reset countdown per battery, got: ${resets.join(', ')}`);
  const area = async (id: string) => {
    const b = await strip.locator(`.cs-ai-usage-item.is-${id} .cs-ai-usage-batt`).first().boundingBox();
    if (!b || b.width < 40) throw new Error(`${id} battery too small to read: ${JSON.stringify(b)}`);
    return b.width * b.height;
  };
  const accent = (id: string) => strip.locator(`.cs-ai-usage-item.is-${id}`).evaluate((el) => getComputedStyle(el).borderTopColor);
  if (entries.some((e) => e.label === 'Work') && entries.some((e) => e.label === 'Personal')) {
    const ratio = (await area('claude-work')) / (await area('claude-personal'));
    // Work holds 5x as much. Batteries share one readable height, so only the width grows with it.
    if (ratio < 2 || ratio > 6) throw new Error(`Work battery should be clearly the bigger, got ${ratio.toFixed(2)}x`);
    if ((await accent('claude-work')) === (await accent('claude-personal'))) throw new Error('Work and Personal pills share a colour');
  }
  const box = await strip.boundingBox();
  // CS-485: a row of at least 44px for each of the three.
  if (!box || box.height > 160) throw new Error(`usage pills are not compact: ${JSON.stringify(box)}`);
  const dock = await page.locator('.cs-dock-btn').first().boundingBox();
  if (!dock || (box.y + box.height > dock.y && box.x + box.width > dock.x)) throw new Error('usage covers the dock buttons');
});

await step('every section tab responds', async () => {
  const tabs = await page.$$eval('.cs-section-tab', (els) => els.map((e) => (e as HTMLElement).dataset.tab ?? ''));
  if (tabs.length < 6) throw new Error(`only ${tabs.length} tabs`);
  for (const id of tabs) {
    await page.click(`.cs-section-tab[data-tab="${id}"]`);
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
  }
});

await step('Inventory gallery previews gear and can change art without changing the item', async () => {
  await page.click('.cs-section-tab[data-tab="inventory"]');
  for (const kind of ['Weapon', 'Armor']) {
    await page.getByRole('button', { name: '+ Add ' + kind, exact: true }).click();
    const form = page.locator('.cs-inventory-view form.cs-object-editor');
    const grid = form.locator('.cs-gear-grid');
    const first = grid.locator('button').first();
    await first.waitFor();
    const name = await first.innerText();
    await first.click();
    await form.locator('.cs-gear-preview img').evaluate(img => (img as HTMLImageElement).decode());
    await form.getByText('Choose icon', { exact: true }).click();
    await grid.locator('button').last().click();
    if (await form.locator('input[list]').inputValue() !== name) throw Error('Choosing art renamed the item');
    await form.getByText('Cancel', { exact: true }).first().click();
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('.cs-modal', { state: 'detached', timeout: 5_000 });
});

await step('Stats opens on the Time split', async () => {
  await page.click('.cs-section-tab[data-tab="stats"]');
  await page.waitForSelector('.cs-time', { timeout: 5_000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('.cs-modal', { state: 'detached', timeout: 5_000 });
});

await step('Stats > Regular quests shows grouped/flat read-only heatmap, short names, one row per workout, and hide/restore', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // Steve keeps one "Strength workout" row by design; only a quest naming both Push and Pull splits, under his own workout names.
  await page.evaluate(() =>
    (window as unknown as { __csApplyOperations: (ops: unknown[]) => void }).__csApplyOperations([
      { type: 'addQuest', quest: { id: 'q-smoke-pushpull', kind: 'regular', title: 'Push / Pull workout', priority: 1, xpReward: 0, daysOfWeek: [0, 1, 2, 3, 4, 5, 6] } },
    ]),
  );
  await page.click('.cs-section-tab[data-tab="stats"]');
  await page.click('.cs-stats-subnav button:has-text("Regular quests")');
  await page.waitForSelector('.cs-habits-heatmap .cs-habits-row', { timeout: 5_000 });
  if ((await page.locator('.cs-habits-group-head').count()) < 1) throw new Error('no habit groups rendered in Grouped mode');

  const titles = await page.$$eval('.cs-habits-row .cs-habits-title', (els) => els.map((e) => e.textContent?.trim() ?? ''));
  if (!titles.includes('Upper body') || !titles.includes('Legs')) {
    // Names only when they are Steve's: this once printed a real sheet's Quests into a log.
    throw new Error(`expected a row for each of Steve's workouts, got ${titles.length} other rows`);
  }

  // Flat mode preserves strict P1 -> P5 priority ordering
  await page.click('.cs-habits-toolbar button:has-text("Flat")');
  const prios = await page.$$eval('.cs-habits-row .cs-habits-prio', (els) => els.map((e) => Number(e.textContent?.replace('P', '') ?? 9)));
  if (prios.length === 0) throw new Error('no habit rows rendered');
  for (let i = 1; i < prios.length; i++) {
    if (prios[i]! < prios[i - 1]!) throw new Error(`regular quests not priority-ordered: ${prios.join(',')}`);
  }

  // Hide and restore round-trip
  const beforeCount = await page.locator('.cs-habits-row').count();
  await page.locator('.cs-habits-row .cs-habits-hide-btn').first().click();
  await page.waitForSelector('.cs-habits-toolbar button:has-text("Show hidden (1)")', { timeout: 5_000 });
  if ((await page.locator('.cs-habits-row').count()) !== beforeCount - 1) throw new Error('hiding row did not reduce visible rows');
  await page.click('.cs-habits-toolbar button:has-text("Show hidden (1)")');
  await page.waitForSelector('.cs-habits-row.is-hidden .cs-habits-hide-btn', { timeout: 5_000 });
  await page.click('.cs-habits-row.is-hidden .cs-habits-hide-btn');
  if ((await page.locator('.cs-habits-row').count()) !== beforeCount) throw new Error('restoring hidden row did not restore count');

  // Switch back to Grouped and verify Calendar mode
  await page.click('.cs-habits-toolbar button:has-text("Grouped")');
  await page.click('.cs-habits-toolbar button:has-text("Calendar")');
  await page.waitForSelector('.cs-habits-cal-grid .cs-habits-cal-card', { timeout: 5_000 });
  await page.keyboard.press('Escape');
});

/**
 * A second CS server whose card bridge writes to a throwaway store (17 Dec 2026: the check used to
 * write its answers into the real cards store). Same code as the live server, only CS_CARDS_VAULT differs.
 */
async function isolatedCardsServer(): Promise<{ url: string; vault: string; stop(): void }> {
  const vault = mkdtempSync(join(tmpdir(), 'cs-smoke-cards-'));
  mkdirSync(join(vault, 'AISB', 'cards'), { recursive: true });
  const vite = await startVite({ CS_CARDS_VAULT: vault, VITE_DEFAULT_SHEET: 'steve' });
  return { url: vite.url, vault, stop: () => { vite.stop(); rmSync(vault, { recursive: true, force: true, maxRetries: 4 }); } };
}

await overlayStep('CS-266: answer a card in another tab without disturbing the editor', async () => {
  const iso = await isolatedCardsServer();
  const context = await browser.newContext();
  try {
    await context.addInitScript(skipWelcome);
    await asOwnSheet(context);
    const [{ id }] = cards(['add'], JSON.stringify({
      key: 'companion-card', kind: 'triage', title: 'Keep this fictional draft?', context: 'Local test',
      options: ['Keep', 'Drop'], impact: 1, uncertainty: 1, createdBy: 'cs-smoke', audience: 'personal',
    }), iso.vault) as { id: string }[];
    const editor = await context.newPage();
    // Daytime clock before navigation, or a midnight run opens the Activity dialog over the editor.
    await editor.clock.install({ time: MORNING });
    await editor.goto(iso.url);
    await editor.locator('.cs-quest-add-btn').first().click({ timeout: 12000 });
    const draft = editor.getByLabel('New quest title');
    await draft.fill('Unsubmitted draft');
    const other = await context.newPage();
    await other.clock.install({ time: MORNING });
    // cs-smoke rows never appear in the live list. Only supply the fictional GET.
    await other.route('**/__cards*', r => r.request().method() === 'GET'
      ? r.fulfill({ json: { available: true, cards: [{ id, kind: 'triage', title: 'Keep this fictional draft?', options: [{ label: 'Keep' }], quick: true }] } })
      : r.continue());
    await other.goto(iso.url);
    await other.getByRole('link', { name: 'Open Compass here' }).click({ timeout: 10000 });
    await other.locator('.cs-card-slot.is-fullscreen .cs-card-own textarea').waitFor();
    if (await other.locator('.cs-card-expand:not(.is-active), .cs-decision, .cs-open-question').count()) throw new Error('Companion requires expansion');
    await other.locator('.cs-sheet-backdrop[inert]').waitFor();
    await other.locator('.cs-card-own textarea').fill('Keep the lantern');
    const [saved] = await Promise.all([
      other.waitForResponse(r => r.url().includes('/__cards') && r.request().method() === 'POST'),
      other.locator('.cs-card-own button[type="submit"]').click(),
    ]);
    const record = cards(['show', id], undefined, iso.vault) as { answer?: { note?: string } };
    if (!saved.ok() || record.answer?.note !== 'Keep the lantern') throw new Error('Card answer missing');
    if (await draft.inputValue() !== 'Unsubmitted draft') throw new Error('Lost the editor draft');
    if (await other.locator('.cs-hud-header, .csm-header, .cs-card-discuss').count()) throw new Error('Second editor or Journal');
    await editor.close();
    if ((await other.evaluate(() => navigator.locks.query())).held?.some(l => l.name === 'cs-sheet')) throw new Error('Cards took the Sheet lock');
  } finally {
    await context.close();
    iso.stop();
  }
});

await overlayStep('a long own-words answer stays visible and reaches the store whole', async () => {
  const iso = await isolatedCardsServer();
  // Bare-string options on purpose: the 13 Dec bug was exactly this producer shape.
  const [{ id }] = cards(['add'], JSON.stringify({
    key: `cs-smoke-${Date.now()}`, kind: 'triage', title: 'Automated check, please ignore', context: 'smoke', options: ['Yes', 'No'],
    impact: 1, uncertainty: 1, createdBy: 'cs-smoke', audience: 'personal',
  }), iso.vault) as { id: string }[];
  const answer = `${'A long honest answer with a café in it. '.repeat(300)}\n\nSecond thought, same answer.\nThe very end.`;
  try {
    // Only the "which card is on top" read is faked; typing, Submit and the bridge into cards.py are real.
    await page.route('**/__cards*', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { available: true, cards: [{ id, kind: 'triage', title: 'Automated check, please ignore', options: [{ label: 'Yes' }], quick: true, sensitive: false }] } })
        : route.continue(),
    );
    await page.goto(iso.url, { waitUntil: 'domcontentloaded' });
    await page.locator('.cs-compass-open').click({ timeout: 15_000 });
    const box = page.locator('.cs-card-own textarea');
    await box.waitFor({ timeout: 15_000 });
    const before = (await box.boundingBox())?.height ?? 0;
    await box.fill(answer);
    const size = await box.evaluate((el) => ({ shown: el.clientHeight, needed: el.scrollHeight, kept: (el as HTMLTextAreaElement).value.length }));
    if (size.kept !== answer.length) throw new Error(`box kept ${size.kept} of ${answer.length} characters`);
    if (size.shown < size.needed || size.shown <= before) throw new Error(`box shows ${size.shown}px of ${size.needed}px`);
    const [saved] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/__cards') && r.request().method() === 'POST'),
      page.click('.cs-card-own button[type="submit"]'),
    ]);
    const status = saved.status();
    if (status !== 200) throw new Error(`bridge answered ${status}`);
    const stored = (cards(['show', id], undefined, iso.vault) as { answer?: { note?: string } }).answer?.note;
    if (stored !== answer) throw new Error(`store holds ${stored?.length ?? 0} of ${answer.length} characters`);
  } finally {
    await page.unroute('**/__cards*');
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cs-hud-header', { timeout: 10_000 });
    iso.stop();
  }
});

await overlayStep('card topic filters switch', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const all = await page.evaluate(async () => (await fetch('/__cards')).json()) as { total?: number; counts?: Record<string, number> };
  // A topic the store has now: their names change.
  const topic = Object.entries(all.counts ?? {}).find(([, n]) => n > 0)?.[0];
  if (topic) {
    const r = await page.evaluate(async (t) => (await fetch(`/__cards?category=${encodeURIComponent(t)}`)).json(), topic);
    const found = (r as { cards?: { category?: string }[] }).cards ?? [];
    if (!found.length || found.some((c) => c.category !== topic)) throw new Error('The topic filter returned none, or other topics');
  }
  if ((all.total ?? 0) > 0) {
    await page.waitForSelector('.cs-compass-open', { timeout: 8_000 });
    return;
  }
  await page.route('**/__cards*', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            available: true,
            total: 1,
            counts: { Build: 1 },
            cards: [{ id: 'c_smoke_filter', kind: 'triage', category: 'Build', title: 'Filter check', options: [{ label: 'Ok' }], quick: true, sensitive: false }],
          },
        })
      : route.continue(),
  );
  try {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForSelector('.cs-compass-open', { timeout: 8_000 });
  } finally {
    await page.unroute('**/__cards*');
    await page.goto(BASE, { waitUntil: 'networkidle' });
  }
});

await overlayStep('card fullscreen expands, preserves actions, and exits cleanly on desktop and narrow viewports', async () => {
  const iso = await isolatedCardsServer();
  const longContext = Array.from({ length: 18 }, (_, i) => `Paragraph ${i + 1}: Long context line to verify fullscreen removes the cramped scroll box.`).join('\n\n');
  const [{ id: id1 }] = cards(['add'], JSON.stringify({
    key: `cs-smoke-fs-1-${Date.now()}`, kind: 'question', category: 'Build', title: 'Fullscreen card one', context: longContext, options: ['Option A', 'Option B'],
    impact: 2, uncertainty: 2, createdBy: 'cs-smoke', audience: 'personal',
  }), iso.vault) as { id: string }[];
  const [{ id: id2 }] = cards(['add'], JSON.stringify({
    key: `cs-smoke-fs-2-${Date.now()}`, kind: 'review', category: 'Inner', title: 'Fullscreen card two', context: 'Second card context', options: ['Keep', 'Drop'],
    impact: 1, uncertainty: 1, createdBy: 'cs-smoke', audience: 'personal',
  }), iso.vault) as { id: string }[];
  const openCards = [
    { id: id1, kind: 'question', category: 'Build', title: 'Fullscreen card one', context: longContext, options: [{ label: 'Option A' }, { label: 'Option B' }], quick: true, sensitive: false },
    { id: id2, kind: 'review', category: 'Inner', title: 'Fullscreen card two', context: 'Second card context', options: [{ label: 'Keep' }, { label: 'Drop' }], quick: true, sensitive: false },
  ];
  const handled = new Set<string>();
  try {
    await page.route('**/__local-word-counts.json*', (route) => route.fulfill({ json: { available: false, series: [] } }));
    await page.route('**/__cards*', (route) => {
      if (route.request().method() !== 'GET') {
        const body = route.request().postDataJSON() as { id?: string } | null;
        if (body?.id) handled.add(body.id);
        return route.continue();
      }
      const cat = new URL(route.request().url()).searchParams.get('category') || '';
      const remaining = openCards.filter((c) => !handled.has(c.id));
      const counts = remaining.reduce<Record<string, number>>((acc, c) => {
        acc[c.category] = (acc[c.category] ?? 0) + 1;
        return acc;
      }, {});
      const filtered = cat ? remaining.filter((c) => c.category === cat) : remaining;
      return route.fulfill({ json: { available: true, cards: filtered, total: remaining.length, counts } });
    });
    await page.evaluate(() => {
      localStorage.removeItem('cs-cards-collapsed');
      localStorage.removeItem('cs-cards-category');
      sessionStorage.removeItem('cs-cards-passed');
    });
    await page.goto(iso.url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cs-card-slot .cs-card-expand', { timeout: 15_000 });

    // CS-48: the Compass launcher opens the complete question directly, then check the explicit control and draft.
    await page.locator('.cs-compass-open').click();
    const reader = page.locator('dialog.cs-card-reader:modal');
    await reader.waitFor({ timeout: 5_000 });
    const fillsScreen = await reader.evaluate((el) => el.clientWidth === innerWidth && el.clientHeight === innerHeight);
    if (!fillsScreen) throw new Error('Card reader does not fill the viewport');
    await reader.locator('textarea.cs-card-text').fill('Unsent draft');
    await page.keyboard.press('Escape');
    await page.locator('.cs-card-expand').click();
    const draft = reader.locator('textarea.cs-card-text');
    if (await draft.inputValue() !== 'Unsent draft') throw new Error('Card lost draft on close');
    await draft.fill('');
    const fsSlot = page.locator('.cs-backdrop-fullscreen .cs-card-slot.is-fullscreen');
    await fsSlot.waitFor({ timeout: 5_000 });
    const whyMetrics = await fsSlot.locator('.cs-card-slot-why').evaluate((el) => ({
      clientH: el.clientHeight,
      scrollH: el.scrollHeight,
      maxH: getComputedStyle(el).maxHeight,
    }));
    if (whyMetrics.maxH !== 'none' || whyMetrics.clientH < whyMetrics.scrollH) {
      throw new Error(`fullscreen context still clamped: maxHeight=${whyMetrics.maxH}, client=${whyMetrics.clientH}, scroll=${whyMetrics.scrollH}`);
    }

    // Category filter works inside fullscreen
    await fsSlot.locator('.cs-card-filter-toggle').click();
    await fsSlot.locator('.cs-card-filters button:has-text("Inner")').click();
    await fsSlot.locator('.cs-card-slot-title:has-text("Fullscreen card two")').waitFor({ timeout: 5_000 });
    // All opens the complete first decision immediately.
    await fsSlot.locator('.cs-card-filters button:has-text("All")').click();
    await fsSlot.locator('.cs-card-slot-title:has-text("Fullscreen card one")').waitFor({ timeout: 5_000 });

    // Next cycles cards inside fullscreen
    await fsSlot.locator('button:has-text("Next")').click();
    await fsSlot.locator('.cs-card-slot-title:has-text("Fullscreen card two")').waitFor({ timeout: 5_000 });

    // Escape exits fullscreen, Collapse button also exits
    await page.keyboard.press('Escape');
    await page.waitForSelector('.cs-card-slot.is-fullscreen', { state: 'detached', timeout: 5_000 });
    await page.click('.cs-card-expand');
    await fsSlot.waitFor({ timeout: 5_000 });
    await fsSlot.locator('.cs-card-expand').click();
    await page.waitForSelector('.cs-card-slot.is-fullscreen', { state: 'detached', timeout: 5_000 });

    // Discuss in chat closes fullscreen and opens JournalChat
    await page.click('.cs-card-expand');
    await fsSlot.waitFor({ timeout: 5_000 });
    await fsSlot.locator('.cs-card-discuss').click();
    await page.waitForSelector('.cs-journal', { timeout: 5_000 });
    if ((await page.locator('.cs-card-slot.is-fullscreen').count()) !== 0) {
      throw new Error('card fullscreen stayed open behind JournalChat');
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('.cs-journal', { state: 'detached', timeout: 5_000 });

    // Narrow viewport (640x1100): expand and answer via Other + Enter
    await page.setViewportSize({ width: 640, height: 1100 });
    await page.click('.cs-card-expand');
    await fsSlot.waitFor({ timeout: 5_000 });
    const narrowBox = await fsSlot.evaluate((el) => ({
      scrollW: el.scrollWidth,
      clientW: el.clientWidth,
      rectW: el.getBoundingClientRect().width,
    }));
    if (narrowBox.scrollW > narrowBox.clientW + 2 || narrowBox.rectW > 640) {
      throw new Error(`narrow fullscreen overflowed: ${JSON.stringify(narrowBox)}`);
    }
    const ownInput = fsSlot.locator('.cs-card-own textarea');
    await ownInput.fill('Saved from narrow fullscreen');
    const [saved] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/__cards') && r.request().method() === 'POST'),
      ownInput.press('Enter'),
    ]);
    if (saved.status() !== 200) throw new Error(`narrow fullscreen answer returned ${saved.status()}`);
    const stored = (cards(['show', id1], undefined, iso.vault) as { answer?: { note?: string } }).answer?.note;
    if (stored !== 'Saved from narrow fullscreen') {
      throw new Error(`expected note saved from fullscreen for ${id1}, got ${JSON.stringify(stored)} (id2=${id2})`);
    }
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.unroute('**/__local-word-counts.json*');
    await page.unroute('**/__cards*');
    await page.evaluate(() => {
      localStorage.removeItem('cs-cards-collapsed');
      localStorage.removeItem('cs-cards-category');
      sessionStorage.removeItem('cs-cards-passed');
    });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    iso.stop();
  }
});

/** A fresh browser (or phone) whose Google traffic goes to `drive` instead of the real one. */
async function device(drive: FakeDriveHttp, phone?: { signIns: string[] }): Promise<Page> {
  const ctx = await browser.newContext(
    phone ? { viewport: { width: 412, height: 839 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } },
  );
  await ctx.addInitScript(skipWelcome);
  await ctx.route('https://accounts.google.com/gsi/client', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: `window.google={accounts:{oauth2:{initTokenClient:(c)=>({requestAccessToken:()=>c.callback({access_token:'tok',expires_in:3600})})}}};`,
    }),
  );
  await ctx.route('https://www.googleapis.com/**', async (r) => {
    const q = r.request();
    const h = q.headers();
    const res = await drive.fetch(q.url(), {
      method: q.method(),
      body: q.postData() ?? undefined,
      headers: { Authorization: h.authorization, ...(h['if-match'] ? { 'If-Match': h['if-match'] } : {}) },
    });
    await r.fulfill({ status: res.status, body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
  });
  if (phone) {
    // Stands in for the Android side: Capacitor sees a native platform and one Google sign-in plugin.
    await ctx.exposeFunction('__csNativeCall', (method: string, opts: { interactive?: boolean }) => {
      if (method === 'authorize') phone.signIns.push(opts.interactive ? 'prompt' : 'silent');
      if (method === 'authorize' && !opts.interactive && !phone.signIns.includes('prompt')) return { error: 'SIGN_IN_NEEDED' };
      return { accessToken: 'tok' };
    });
    await ctx.addInitScript(() => {
      const w = window as unknown as Record<string, unknown> & { __csNativeCall(m: string, o: unknown): Promise<{ error?: string }> };
      const methods = (...names: string[]) => names.map((name) => ({ name, rtype: 'promise' }));
      w.androidBridge = { postMessage: () => undefined };
      w.Capacitor = {
        PluginHeaders: [
          { name: 'GoogleDriveAuth', methods: methods('authorize', 'clearToken') },
          { name: 'Haptics', methods: methods('impact', 'notification') },
          { name: 'App', methods: [...methods('minimizeApp', 'removeListener'), { name: 'addListener', rtype: 'callback' }] },
          {
            name: 'LocalNotifications',
            methods: [
              ...methods('createChannel', 'checkPermissions', 'requestPermissions', 'getPending', 'cancel', 'schedule', 'getDeliveredNotifications', 'removeDeliveredNotifications', 'removeListener'),
              { name: 'addListener', rtype: 'callback' },
            ],
          },
        ],
        nativePromise: async (plugin: string, method: string, opts: unknown) => {
          if (plugin === 'LocalNotifications') {
            if (method === 'checkPermissions' || method === 'requestPermissions') return { display: 'prompt' };
            if (method === 'getPending' || method === 'getDeliveredNotifications') return { notifications: [] };
            return {};
          }
          if (plugin !== 'GoogleDriveAuth') return {};
          const res = await w.__csNativeCall(method, opts);
          if (res.error) throw Object.assign(new Error(res.error), { code: res.error });
          return res;
        },
        nativeCallback: () => 'cb',
      };
    });
  }
  const p = await ctx.newPage();
  p.on('pageerror', (e) => pageErrors.push(e.message));
  p.on('dialog', (d) => void d.accept());
  await p.clock.install({ time: MORNING });
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.waitForSelector(phone ? '.csm-bar' : '.cs-hud-header');
  await p.waitForFunction(() => '__csApplyOperations' in window, undefined, { timeout: 20_000 });
  return p;
}

const desktopSync = async (p: Page) => {
  if (!(await p.$('.cs-modal [data-drive-status]'))) await p.click('.cs-dock-btn:has(img[src*="uiSettings"])');
  await p.click('.cs-settings-row:has-text("Advanced")');
  await p.click('.cs-settings-row:has-text("Your own servers")');
  const input = p.getByPlaceholder(/Google OAuth/);
  if (!(await input.inputValue())) await input.fill('smoke.apps.googleusercontent.com');
  await p.click('.cs-settings > header button:has-text("Back")');
  await p.click('button:has-text("Sign in and sync"), button:has-text("Sync now")');
  await p.waitForSelector('.cs-modal [data-drive-status="synced"]', { timeout: 10_000 });
};

const applyOps = (p: Page, ops: unknown[]) =>
  p.evaluate((o) => (window as unknown as { __csApplyOperations: (ops: unknown[]) => unknown }).__csApplyOperations(o) && undefined, ops);

await overlayStep('Next moves past a card without taking it out of the queue, and Ops commands copy', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // Faked card list only; nothing is written to the store by Next.
  const two = [
    {
      id: 'c_smokenext1',
      kind: 'notice',
      title: 'Smoke first',
      options: [{ label: 'Done' }],
      quick: true,
      sensitive: false,
      command: 'echo smoke',
      images: [
        { src: '/assets/emblems/warlock-flame-1.webp', label: 'Variant 1' },
        { src: '/assets/emblems/warlock-flame-2.webp', label: 'Variant 2' },
      ],
    },
    { id: 'c_smokenext2', kind: 'notice', title: 'Smoke second', options: [{ label: 'Done' }], quick: true, sensitive: false },
  ];
  let posts = 0;
  await page.route('**/__cards*', (route) => {
    if (route.request().method() !== 'GET') posts++;
    return route.request().method() === 'GET' ? route.fulfill({ json: { available: true, cards: two, total: 2, counts: {} } }) : route.fulfill({ json: { ok: true } });
  });
  try {
    await page.evaluate(() => sessionStorage.removeItem('cs-cards-passed'));
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.cs-compass-open').click({ timeout: 8_000 });
    if ((await page.locator('.cs-card-command code').innerText()) !== 'echo smoke') throw new Error('command block missing');
    const loadedImgs = await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll<HTMLImageElement>('.cs-card-image-tile img')];
      return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    }, { timeout: 5_000 }).catch(() => null);
    if (!loadedImgs) throw new Error('side-by-side card comparison images did not load');
    await page.getByRole('button', { name: 'Next question' }).click();
    await page.waitForSelector('.cs-card-slot-title:has-text("Smoke second")', { timeout: 5_000 });
    await page.getByRole('button', { name: 'Next question' }).click();
    await page.waitForSelector('.cs-card-slot-title:has-text("Smoke first")', { timeout: 5_000 });
    if (posts) throw new Error(`Next wrote to the card store ${posts} times`);
  } finally {
    await page.unroute('**/__cards*');
    await page.evaluate(() => sessionStorage.removeItem('cs-cards-passed'));
  }
});

await overlayStep('CS-79: All shows one full decision and respects sensitive hiding', async () => {
  // The All count matches the server's own store, so "no cards" can only mean none are open.
  const open = (cards(['top', '--n', '9999', '--json'], undefined, STAND_IN.env.SAMOS_DIR) as unknown[]).length;
  await page.reload({ waitUntil: 'networkidle' });
  if (open > 0) {
    const shown = await page.locator('.cs-compass-open .cs-card-filter-count').innerText({ timeout: 8_000 });
    if (Number(shown) !== open) throw new Error(`All shows ${shown}, store has ${open} open`);
  }
  const three = [
    { id: 'c_smokeall2', kind: 'question', category: 'Inner', title: 'All two private', context: 'Private context', options: [{ label: 'Yes' }], quick: true, sensitive: true },
    { id: 'c_smokeall1', kind: 'question', category: 'Build', title: 'All one', context: 'First', options: [{ label: 'Yes' }], quick: true, sensitive: false },
    { id: 'c_smokeall3', kind: 'review', category: 'Build', title: 'All three', context: 'Third', options: [{ label: 'Keep' }], quick: true, sensitive: false },
  ];
  const allPosts: unknown[] = [];
  await page.route('**/__cards*', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true, cards: three, total: 3, counts: { Build: 2, Inner: 1 } } });
    allPosts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.evaluate(() => {
      localStorage.removeItem('cs-cards-collapsed');
      localStorage.removeItem('cs-cards-category');
      localStorage.setItem('cs-sensitive-hidden', '0');
      sessionStorage.removeItem('cs-cards-passed');
    });
    await page.reload({ waitUntil: 'networkidle' });
    // Default view stays one card at a time, and Showing all shows a sensitive card with no reveal tap.
    await page.locator('.cs-compass-open').click({ timeout: 8_000 });
    await page.waitForSelector('.cs-card-slot-title:has-text("All two private")', { timeout: 8_000 });
    const defaultCards = await page.locator('.cs-card-slot-title, .cs-card-list-item').count();
    if (defaultCards !== 1) throw new Error(`default view shows ${defaultCards} cards, expected exactly 1`);
    if (await page.locator('.cs-card-reveal').count()) throw new Error('Showing all still asks to reveal a sensitive card');
    await page.click('.cs-card-filter-toggle');
    await page.click('.cs-card-filters button:has-text("All")');
    const rows = page.locator('.cs-card-slot.is-fullscreen .cs-card-slot-title');
    await rows.first().waitFor({ timeout: 5_000 });
    if (await rows.count() !== 1 || !(await page.locator('.cs-card-slot-why').innerText()).includes('Private context')) throw new Error('All did not open the full first card');
    for (const title of ['All one', 'All three']) {
      await page.click('.cs-card-slot [aria-label="Next question"]');
      await rows.filter({ hasText: title }).waitFor({ timeout: 5_000 }).catch(async () => { throw new Error(`Wrong card after Next: wanted ${title}, got ${await rows.allInnerTexts()}`); });
      if (await rows.count() !== 1) throw new Error('More than one card after Next');
      await page.locator('.cs-card-own textarea').waitFor();
    }
    // Sensitive on: the private card leaves the list but still counts, and Compass opens the next visible question.
    await page.evaluate(() => { localStorage.setItem('cs-sensitive-hidden', '1'); sessionStorage.removeItem('cs-cards-passed'); });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.cs-compass-open').click({ timeout: 8_000 });
    await page.waitForSelector('.cs-card-slot-title:has-text("All one")', { timeout: 8_000 });
    const hiddenText = async () => /All two private|Private context/.test(await page.locator('dialog.cs-card-reader').innerText());
    if (await page.locator('.cs-card-reveal').count() || await hiddenText()) throw new Error('Private mode left the sensitive card on screen');
    await page.waitForSelector('.cs-card-list-hidden:has-text("1 hidden while Hiding sensitive")', { timeout: 5_000 });
    // CS-326: four Next clicks cycle the visible questions without stalling on the hidden one or posting anything.
    for (const title of ['All three', 'All one', 'All three', 'All one']) {
      await page.click('.cs-card-slot [aria-label="Next question"]');
      await page.waitForSelector(`.cs-card-slot-title:has-text("${title}")`, { timeout: 5_000 }).catch(() => { throw new Error(`Next stalled before ${title}`); });
      if (await hiddenText()) throw new Error('Next reached the hidden card');
    }
    if (allPosts.length) throw new Error(`Next posted ${JSON.stringify(allPosts)}`);
    await page.click('.cs-card-filter-toggle');
    await page.click('.cs-card-filters button:has-text("All")');
    await rows.first().waitFor({ timeout: 5_000 });
    if (await rows.count() !== 1 || !(await page.locator('[aria-label="Compass navigation"]').innerText()).includes('1 of 2') || (await rows.innerText()).includes('private')) throw new Error('Sensitive on still lists the private card');
    await page.waitForSelector('.cs-card-list-hidden:has-text("1 hidden while Hiding sensitive")', { timeout: 5_000 });
  } finally {
    await page.unroute('**/__cards*');
    await page.evaluate(() => localStorage.setItem('cs-sensitive-hidden', '0'));
    await page.reload({ waitUntil: 'networkidle' });
  }
});

await overlayStep('CS-79: All counts snoozed cards and brings one back; default still one card', async () => {
  // The bridge serves the real snoozed list (read only).
  const realSnoozed = (cards(['top', '--snoozed', '--n', '9999', '--json'], undefined, STAND_IN.env.SAMOS_DIR) as unknown[]).length;
  const served = await page.evaluate(async () => ((await (await fetch('/__cards')).json()) as { snoozed?: unknown[] }).snoozed?.length);
  if (served !== realSnoozed) throw new Error(`bridge serves ${served} snoozed, store has ${realSnoozed}`);
  const openList = [{ id: 'c_smokesn1', kind: 'question', title: 'Open one', options: [{ label: 'Yes' }], quick: true, sensitive: false }];
  let snoozed = [{ id: 'c_smokesn2', kind: 'question', title: 'Snoozed one', options: [{ label: 'Yes' }], quick: true, sensitive: false, snoozedUntil: '2027-01-15T21:06:07+00:00' }];
  const posts: { action?: string; id?: string }[] = [];
  await page.route('**/__cards*', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: { available: true, cards: openList, total: openList.length, counts: {}, snoozed } });
    }
    const body = route.request().postDataJSON() as { action?: string; id?: string };
    posts.push(body);
    if (body.action === 'restore') {
      openList.push(...snoozed.filter((c) => c.id === body.id));
      snoozed = snoozed.filter((c) => c.id !== body.id);
    }
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.evaluate(() => {
      localStorage.removeItem('cs-cards-collapsed');
      localStorage.removeItem('cs-cards-category');
      sessionStorage.removeItem('cs-cards-passed');
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.cs-compass-open').click({ timeout: 8_000 });
    await page.waitForSelector('.cs-card-slot-title:has-text("Open one")', { timeout: 8_000 });
    if (await page.locator('.cs-card-snoozed').count()) throw new Error('snoozed list shows outside All');
    if ((await page.locator('.cs-card-slot-title, .cs-card-list-item').count()) !== 1) throw new Error('default view shows more than one card');
    await page.click('.cs-card-filter-toggle');
    await page.click('.cs-card-filters button:has-text("All")');
    await page.waitForSelector('.cs-card-snoozed:has-text("1 snoozed")', { timeout: 5_000 });
    // CS-236: the visible count opens one complete snoozed question, marked with its return date, and no native details.
    await page.getByRole('button', { name: '1 snoozed', exact: true }).click();
    const snoozedItem = page.locator('dialog.cs-card-reader .cs-card-snoozed-item');
    await snoozedItem.waitFor({ timeout: 5_000 });
    if (await page.locator('dialog.cs-card-reader .cs-card-slot-title').count() !== 1 || await snoozedItem.count() !== 1) throw new Error('Snoozed overlaps waiting cards');
    if (!/Snoozed · back on its own/.test(await snoozedItem.locator('.cs-card-snoozed-mark').innerText())) throw new Error('snoozed question is not marked with its return date');
    if (await page.locator('dialog.cs-card-reader details').count()) throw new Error('snoozed view still uses native details');
    if (posts.length) throw new Error(`opening snoozed wrote ${JSON.stringify(posts)}`);
    await snoozedItem.getByRole('button', { name: 'Bring back' }).click();
    await page.click('.cs-card-slot [aria-label="Next question"]');
    await page.waitForSelector('.cs-card-slot-title:has-text("Snoozed one")', { timeout: 5_000 });
    if (await page.locator('.cs-card-snoozed').count()) throw new Error('snoozed section stayed after the last one came back');
    if (posts.length !== 1 || posts[0].action !== 'restore' || posts[0].id !== 'c_smokesn2') throw new Error(`bring back sent ${JSON.stringify(posts)}`);
  } finally {
    await page.unroute('**/__cards*');
    await page.reload({ waitUntil: 'networkidle' });
  }
});

/**
 * CS-48: Compass opens one complete question straight from the launcher and from ?cards=1, short and long,
 * at phone and desktop widths. Collapse is its own control; Hiding sensitive is the one privacy control
 * (private counts as sensitive) across Compass, lists and drawers. "Something is wrong" on a Skill, Quest and
 * Enemy reaches the private bridge and a throwaway store. Fictional Steve only; every proof item must be seen.
 */
await overlayStep('Card privacy and flags', async () => {
  const iso = await isolatedCardsServer();
  const seen = new Set<string>();
  const proved = (name: string) => { seen.add(name); console.log(`proof ${name}`); };
  const long = Array.from({ length: 14 }, (_, i) => `Line ${i + 1}: a longer fictional brief about Steve's lantern route.`).join('\n');
  const fictional = [
    { id: 'c_cs48short', kind: 'question', category: 'Build', title: 'Short Steve question', context: 'Short brief', options: [{ label: 'Yes' }], quick: true, sensitive: false },
    { id: 'c_cs48long', kind: 'question', category: 'Build', title: 'Long Steve question', context: long, options: [{ label: 'North' }, { label: 'South' }, { label: 'Stay' }], quick: false, sensitive: false },
    // Marked private only: Compass must treat it as sensitive.
    { id: 'c_cs48priv', kind: 'question', category: 'Inner', title: 'Steve lantern confession', context: 'Hidden brief', options: [{ label: 'Yes' }], quick: true, private: true },
  ];
  const context = await browser.newContext();
  await context.addInitScript(skipWelcome);
  await asOwnSheet(context);
  let posts = 0;
  const errors: string[] = [];
  const open = async (width: number, height: number, url: string, routed = true) => {
    const p = await context.newPage();
    await p.setViewportSize({ width, height });
    p.on('pageerror', (e) => errors.push(`${width}: ${e.message}`));
    await p.clock.install({ time: MORNING });
    if (routed) {
      await p.route('**/__cards*', (r) => {
        if (r.request().method() === 'GET') {
          const topic = new URL(r.request().url()).searchParams.get('category');
          return r.fulfill({ json: { available: true, cards: topic ? fictional.filter((f) => f.category === topic) : fictional, total: 3, counts: { Build: 2, Inner: 1 } } });
        }
        posts++;
        return r.fulfill({ json: { ok: true } });
      });
    }
    await p.goto(url, { waitUntil: 'domcontentloaded' });
    await p.evaluate(() => {
      for (const k of ['cs-cards-collapsed', 'cs-cards-category', 'cs-card-note-drafts']) localStorage.removeItem(k);
      localStorage.setItem('cs-sensitive-hidden', '0');
      sessionStorage.removeItem('cs-cards-passed');
    });
    await p.reload({ waitUntil: 'domcontentloaded' });
    return p;
  };
  const setHidden = async (p: Page, on: boolean) => {
    const dock = p.locator('.cs-dock-sensitive');
    if (await dock.count()) {
      if ((await dock.getAttribute('aria-pressed')) !== String(on)) await dock.click();
    } else {
      await p.evaluate((v) => { localStorage.setItem('cs-sensitive-hidden', v ? '1' : '0'); window.dispatchEvent(new Event('cs-sensitive-change')); }, on);
    }
  };
  const reader = (p: Page) => p.locator('dialog.cs-card-reader:modal');
  const oneQuestion = async (p: Page, title: string, where: string) => {
    const titles = reader(p).locator('.cs-card-slot-title');
    await titles.filter({ hasText: title }).waitFor({ timeout: 8_000 }).catch(async () => { throw new Error(`${where}: wanted "${title}", got "${await titles.allInnerTexts()}"`); });
    if (await titles.count() !== 1) throw new Error(`${where}: ${await titles.count()} questions open`);
    if (!(await reader(p).locator('.cs-card-own textarea').isVisible())) throw new Error(`${where}: "${title}" opened without its answer box`);
    if (await p.locator('.cs-decision, .cs-open-question').count()) throw new Error(`${where}: an intermediate preview is back`);
  };
  // A hidden question owns no action: no option, answer box, Not now or Discuss while Hiding sensitive.
  const noHiddenActions = async (p: Page, where: string) => {
    if (await p.getByText(/Steve lantern confession|Hidden brief/).count()) throw new Error(`${where}: hidden private text on screen`);
    if (await reader(p).locator('.cs-card-reveal').count()) throw new Error(`${where}: hidden reveal placeholder is back`);
    const actions = await reader(p).locator('.cs-card-option:enabled, textarea:enabled, .cs-card-hide[title*="days"]:enabled, .cs-card-discuss:enabled').count();
    if (actions) throw new Error(`${where}: ${actions} actions with no visible question`);
  };
  const closeCompass = async (p: Page) => {
    await reader(p).locator('.cs-card-expand.is-active').click();
    await p.locator('dialog.cs-card-reader').waitFor({ state: 'detached', timeout: 5_000 });
  };
  const wholeBrief = async (p: Page, where: string) => {
    const m = await reader(p).locator('.cs-card-slot-why').evaluate((el) => ({ c: el.clientHeight, s: el.scrollHeight }));
    if (m.c < m.s) throw new Error(`${where}: long brief clipped ${m.c}/${m.s}`);
    if (await reader(p).locator('.cs-card-option').count() !== 3) throw new Error(`${where}: long question lost options`);
  };
  try {
    for (const [width, height, label] of [[390, 844, 'phone'], [1440, 900, 'desktop']] as const) {
      // Entry 1: the Sheet's Compass launcher.
      const p = await open(width, height, iso.url);
      const launcher = p.locator('.cs-compass-launcher');
      await launcher.waitFor({ timeout: 15_000 });
      if (!(await launcher.innerText()).includes('Compass') || (await p.locator('.cs-compass-open').getAttribute('aria-label')) !== 'Open Compass, 3 waiting') throw new Error(`${label}: launcher is not named Compass with its count`);
      if (await launcher.locator('.cs-card-slot-title, textarea').count()) throw new Error(`${label}: launcher previews the question`);
      await p.locator('.cs-compass-open').click();
      await oneQuestion(p, 'Short Steve question', `${label} launcher short`);
      if ((await reader(p).getAttribute('aria-label')) !== 'Short Steve question') throw new Error(`${label}: reader not labelled by its question`);
      if (!(await p.locator(width < 700 ? '.csm-bar' : '.cs-hud-header').count())) throw new Error(`${label}: Sheet not under Compass`);
      await reader(p).locator('.cs-card-own textarea').fill('Draft kept through collapse');
      // Hide belongs to the Sheet's launcher; an open question has Close only.
      if (await reader(p).locator('.cs-card-hide').count()) throw new Error(`${label}: Hide is back on the open question`);
      await closeCompass(p);
      await launcher.locator('.cs-card-hide').click();
      const collapsed = p.locator('.cs-card-slot-collapsed');
      await collapsed.waitFor({ timeout: 5_000 });
      if (await p.locator('.cs-compass-launcher, dialog.cs-card-reader').count() || !(await collapsed.innerText()).includes('Compass · 3 waiting')) throw new Error(`${label}: collapse left Compass showing`);
      // Collapse is independent of the app-wide privacy control, both ways.
      await setHidden(p, true);
      await setHidden(p, false);
      if (!(await collapsed.isVisible()) || (await p.evaluate(() => localStorage.getItem('cs-cards-collapsed'))) !== '1') throw new Error(`${label}: privacy toggle changed collapse`);
      await collapsed.click();
      await reader(p).waitFor({ timeout: 5_000 });
      if (await reader(p).locator('.cs-card-own textarea').inputValue() !== 'Draft kept through collapse') throw new Error(`${label}: reopening lost the answer`);
      await reader(p).locator('.cs-card-own textarea').fill('');
      proved(`${label} collapse hides Compass and reopening keeps the answer`);
      await reader(p).locator('[aria-label="Next question"]').click();
      await oneQuestion(p, 'Long Steve question', `${label} launcher long`);
      await wholeBrief(p, `${label} launcher long`);
      await reader(p).locator('[aria-label="Next question"]').click();
      await oneQuestion(p, 'Steve lantern confession', `${label} launcher private`);
      if (await p.locator('.cs-card-reveal').count()) throw new Error(`${label}: Showing all still needs a tap`);
      await reader(p).locator('.cs-card-own textarea').fill('Private Steve draft');
      proved(`${label} launcher opens short and long questions directly; Showing all shows private without a tap`);
      // Hiding sensitive selects the next visible question first, so the private draft and actions never show.
      if (width >= 700) {
        await closeCompass(p);
        await setHidden(p, true);
        await p.locator('.cs-compass-open').click();
      } else await setHidden(p, true);
      await oneQuestion(p, 'Short Steve question', `${label} launcher hidden`);
      if (await reader(p).locator('.cs-card-own textarea').inputValue() !== '') throw new Error(`${label}: private draft crossed to a visible question`);
      if (await p.getByText(/Steve lantern confession|Hidden brief/).count()) throw new Error(`${label}: hidden private title still on screen`);
      await reader(p).locator('.cs-card-list-hidden:has-text("1 hidden while Hiding sensitive")').waitFor({ timeout: 5_000 });
      // A filtered queue holding only the hidden question shows an inert empty state with Close.
      await reader(p).locator('.cs-card-filter-toggle').click();
      await reader(p).locator('.cs-card-filters button:has-text("Inner")').click();
      await reader(p).locator('.cs-card-empty:has-text("No visible questions in Inner while Hiding sensitive")').waitFor({ timeout: 5_000 });
      await noHiddenActions(p, `${label} hidden-only Inner`);
      await reader(p).locator('.cs-card-filters button:has-text("All")').click();
      await reader(p).locator('.cs-card-list-hidden:has-text("1 hidden while Hiding sensitive")').waitFor({ timeout: 5_000 });
      await oneQuestion(p, 'Short Steve question', `${label} All restored`);
      if (!(await reader(p).locator('[aria-label="Compass navigation"]').innerText()).includes('1 of 2') || await p.getByText('Steve lantern confession').count()) throw new Error(`${label}: All lists the private question`);
      // Close Compass first: its modal would intercept the dock click.
      await closeCompass(p);
      await setHidden(p, false);
      await p.locator('.cs-compass-open').click();
      // It opens at the top question not passed yet: the private one, with its draft. Next goes round the others.
      await oneQuestion(p, 'Steve lantern confession', `${label} launcher shown again`);
      if (await reader(p).locator('.cs-card-own textarea').inputValue() !== 'Private Steve draft') throw new Error(`${label}: showing all lost the private draft`);
      await reader(p).locator('[aria-label="Next question"]').click();
      await oneQuestion(p, 'Short Steve question', `${label} All next`);
      await reader(p).locator('[aria-label="Next question"]').click();
      await oneQuestion(p, 'Long Steve question', `${label} All after that`);
      await p.close();
      proved(`${label} Hiding sensitive conceals the private question in Compass and All`);

      // Entry 2: the companion link, ?cards=1.
      const c = await open(width, height, `${iso.url}/?cards=1`);
      await oneQuestion(c, 'Short Steve question', `${label} ?cards=1 short`);
      await c.locator('.cs-sheet-backdrop[inert]').waitFor({ timeout: 5_000 });
      if (await c.locator('.cs-card-expand:not(.is-active)').count()) throw new Error(`${label}: companion needs an expand step`);
      await reader(c).locator('[aria-label="Next question"]').click();
      await oneQuestion(c, 'Long Steve question', `${label} ?cards=1 long`);
      await wholeBrief(c, `${label} ?cards=1 long`);
      await reader(c).locator('[aria-label="Next question"]').click();
      await oneQuestion(c, 'Steve lantern confession', `${label} ?cards=1 private`);
      await reader(c).locator('.cs-card-own textarea').fill('Private companion draft');
      await setHidden(c, true);
      await reader(c).locator('.cs-card-list-hidden:has-text("1 hidden while Hiding sensitive")').waitFor({ timeout: 5_000 });
      await oneQuestion(c, 'Short Steve question', `${label} ?cards=1 hidden`);
      if (await c.getByText(/Steve lantern confession|Hidden brief/).count()) throw new Error(`${label}: companion shows private text while hidden`);
      if (await reader(c).locator('.cs-card-own textarea').inputValue() !== '') throw new Error(`${label}: companion private draft crossed to a visible question`);
      await reader(c).locator('.cs-card-filter-toggle').click();
      await reader(c).locator('.cs-card-filters button:has-text("Inner")').click();
      await reader(c).locator('.cs-card-empty:has-text("No visible questions in Inner while Hiding sensitive")').waitFor({ timeout: 5_000 });
      await noHiddenActions(c, `${label} ?cards=1 hidden-only Inner`);
      await c.close();
      proved(`${label} ?cards=1 opens short and long questions directly and hides private`);
    }
    if (posts) throw new Error(`Compass browsing posted ${posts} answers`);

    // Check-in stays separate: it never opens Compass.
    const d = await open(1440, 900, iso.url);
    await d.locator('.cs-compass-launcher').waitFor({ timeout: 15_000 });
    await d.locator('button', { hasText: /check-in/i }).first().click();
    await d.waitForSelector('.cs-juicy-title', { timeout: 5_000 });
    if (await d.locator('dialog.cs-card-reader, .cs-card-slot.is-fullscreen').count()) throw new Error('Check-in opened Compass');
    await d.keyboard.press('Escape');
    await d.close();
    proved('Check-in never opens Compass');

    // "Something is wrong" on a Skill, Quest and Enemy reaches the real private bridge and the throwaway store.
    const flag = async (p: Page, item: 'skill' | 'quest' | 'enemy', opener: string) => {
      await p.locator(opener).first().click({ timeout: 8_000 });
      const drawer = p.locator('.cs-modal-wide');
      await drawer.getByRole('button', { name: 'Something is wrong' }).click({ timeout: 5_000 });
      await drawer.getByLabel('What is wrong').fill(`Fictional ${item} note: Steve stopped this in spring`);
      const [res] = await Promise.all([
        p.waitForResponse((r) => r.url().includes('/__cards') && r.request().method() === 'POST'),
        drawer.getByRole('button', { name: 'Send to Compass' }).click(),
      ]);
      const body = (await res.json()) as { ok?: boolean; id?: string };
      await drawer.getByRole('status').filter({ hasText: 'Sent to Compass' }).waitFor({ timeout: 5_000 });
      const stored = cards(['show', body.id ?? ''], undefined, iso.vault) as { kind?: string; sources?: string[]; createdBy?: string };
      if (!body.ok || stored.kind !== 'flag' || stored.createdBy !== 'cs-item-flag' || !stored.sources?.[0]?.startsWith(`cs-sheet:${item}/`)) throw new Error(`${item} flag did not reach the isolated queue: ${JSON.stringify(stored)}`);
      await p.keyboard.press('Escape');
      await drawer.waitFor({ state: 'detached', timeout: 5_000 });
      proved(`${item} Something is wrong reached the isolated private queue as ${body.id}`);
    };
    const phone = await open(390, 844, iso.url, false);
    await phone.click('.csm-bar [data-tab="skills"]');
    await flag(phone, 'skill', '.csm-card');
    await phone.click('.csm-bar [data-tab="enemies"]');
    await flag(phone, 'enemy', '.csm-card');
    await phone.close();
    const desk = await open(1440, 900, iso.url, false);
    await desk.locator('.cs-quest-title-btn').first().waitFor({ timeout: 15_000 });
    const questTitle = (await desk.locator('.cs-quest-title-btn').first().innerText()).trim();
    await flag(desk, 'quest', '.cs-quest-title-btn');

    // Hiding sensitive conceals a sensitive Quest in its list row and in its drawer.
    // Close the marked drawer before the dock click (its modal intercepts it), then reopen the same Quest.
    await desk.locator('.cs-quest-title-btn', { hasText: questTitle }).first().click();
    await desk.locator('.cs-modal-wide [data-testid=sensitive-toggle]').click();
    await desk.keyboard.press('Escape');
    await desk.locator('.cs-modal-wide').waitFor({ state: 'detached', timeout: 5_000 });
    await setHidden(desk, true);
    await desk.waitForFunction((t) => [...document.querySelectorAll('.cs-quest-title-btn')].some((b) => b.textContent?.includes(t) && b.closest('.cs-redacted')), questTitle, { timeout: 5_000 });
    await desk.locator('.cs-quest-title-btn', { hasText: questTitle }).first().click();
    await desk.locator('.cs-quest-editor.cs-redacted').waitFor({ timeout: 5_000 });
    await desk.keyboard.press('Escape');
    await desk.locator('.cs-modal-wide').waitFor({ state: 'detached', timeout: 5_000 });
    await setHidden(desk, false);
    await desk.close();
    proved('Hiding sensitive conceals a sensitive Quest in lists and its drawer');

    if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
    const want = 13;
    if (seen.size !== want) throw new Error(`missing browser proof: saw ${seen.size} of ${want}`);
  } finally {
    await context.close();
    iso.stop();
  }
});

await step('two browsers sync through Drive, and a second tab steps aside', async () => {
  const drive = new FakeDriveHttp(); // Google is faked: nothing here reaches the real Drive
  const sync = desktopSync;
  const rename = (p: Page, title: string) => applyOps(p, [{ type: 'updateMainQuest', patch: { title } }]);
  const shows = (p: Page, title: string) =>
    p.waitForFunction((t) => document.querySelector('[data-testid="main-quest-bar"]')?.textContent?.includes(t), title, { timeout: 10_000 });
  const a = await device(drive);
  await rename(a, 'Smoke from A');
  await sync(a);
  const b = await device(drive);
  await sync(b);
  await shows(b, 'Smoke from A');
  await rename(b, 'Smoke from B');
  await sync(b);
  await sync(a);
  await shows(a, 'Smoke from B');
  await a.reload({ waitUntil: 'networkidle' });
  await shows(a, 'Smoke from B');
  const second = await a.context().newPage();
  await second.goto(BASE, { waitUntil: 'networkidle' });
  await second.waitForSelector('.cs-other-tab', { timeout: 5_000 });
  await shows(a, 'Smoke from B');
  await second.getByRole('button', { name: 'Move editing here' }).click();
  await a.waitForSelector('.cs-other-tab', { timeout: 5_000 });
  await shows(second, 'Smoke from B');
  await a.context().close();
  await b.context().close();
});

await step('the Drive button says when signing in fails, and works on the next try', async () => {
  const mac = await device(new FakeDriveHttp());
  await desktopSync(mac);
  await mac.keyboard.press('Escape');
  const pill = (status: string) => mac.waitForSelector(`.cs-drive-pill[data-drive-status="${status}"]`, { timeout: 10_000 });
  await pill('synced');
  await mac.evaluate(() => sessionStorage.removeItem('cs-drive-web-token'));
  await mac.route('https://accounts.google.com/gsi/client', (r) => r.abort());
  await mac.reload({ waitUntil: 'networkidle' });
  await (await pill('signed-out')).click();
  await mac.waitForSelector('text=I could not reach Google Drive', { timeout: 10_000 });
  await mac.unroute('https://accounts.google.com/gsi/client');
  await (await pill('signed-out')).click();
  await pill('synced');
  await mac.context().close();
});

await step('a restore keeps the shared sheet it had not seen, and going back to it keeps this browser\'s raw log', async () => {
  const drive = new FakeDriveHttp();
  const a = await device(drive);
  await desktopSync(a);
  await a.keyboard.press('Escape');
  await applyOps(a, [{ type: 'appendInboxEntry', text: 'Only in this browser' }]);
  const saved = () => a.evaluate(() => new Promise<{ rawLog: { text: string }[]; mainQuest: { title: string } }>((done) => {
    const open = indexedDB.open('character_sheet_v2');
    open.onsuccess = () => { const get = open.result.transaction('kv').objectStore('kv').get('sheet'); get.onsuccess = () => { open.result.close(); done(get.result); }; };
  }));
  const until = async (what: string, ok: () => Promise<boolean>) => {
    for (let i = 0; i < 50; i += 1) { if (await ok()) return; await a.waitForTimeout(200); }
    throw new Error(`never happened: ${what}`);
  };
  const holdsRaw = async () => (await saved()).rawLog.some((r) => r.text === 'Only in this browser');
  await until('raw log saved', holdsRaw);
  await desktopSync(a);
  await a.keyboard.press('Escape');
  const offline = (route: Route) => route.abort(); // so it cannot see the other browser's change first
  await a.route('https://www.googleapis.com/**', offline);
  const b = await device(drive);
  await desktopSync(b);
  await applyOps(b, [{ type: 'updateMainQuest', patch: { title: 'From the other browser' } }]);
  await desktopSync(b);
  await a.click('.cs-dock-btn:has(img[src*="uiSettings"])');
  await a.getByRole('button', { name: /^Restore/ }).click();
  const file = { ...(await saved()), name: 'Mira', rawLog: [] };
  await a.locator('.cs-modal input[type="file"]').setInputFiles({ name: 'mira.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await until('restored', async () => !(await holdsRaw()));
  await a.unroute('https://www.googleapis.com/**', offline);
  await desktopSync(a);
  await a.getByRole('button', { name: /^Restore/ }).click();
  await a.getByRole('button', { name: /^Go back to .*from your other devices/ }).click();
  await until('back on the other browser\'s sheet, raw log and all', async () => (await saved()).mainQuest.title === 'From the other browser' && (await holdsRaw()));
  await a.context().close();
  await b.context().close();
});

await step('a joined browser keeps sync across reload and recovers cleanly after lapse or 401', async () => {
  const drive = new FakeDriveHttp();
  const mac = await device(drive);
  // Not joined yet: desktop header hides the Drive pill.
  if (await mac.$('.cs-drive-pill')) throw new Error('header Drive pill shown before ever joining');
  await desktopSync(mac);
  await mac.keyboard.press('Escape');
  await mac.waitForSelector('.cs-drive-pill[data-drive-status="synced"]', { timeout: 10_000 });

  // Normal reload: sessionStorage token survives and resumes immediately without a click.
  await mac.reload({ waitUntil: 'networkidle' });
  await mac.waitForSelector('.cs-drive-pill[data-drive-status="synced"]', { timeout: 10_000 });

  // Lapsed token (401 on sync): transitions to signed-out, not saved-locally, and clears sessionStorage.
  await mac.evaluate(() => {
    sessionStorage.setItem('cs-drive-web-token', JSON.stringify({ token: 'stale-tok', expiresAt: Date.now() + 60_000 }));
  });
  await mac.reload({ waitUntil: 'networkidle' });
  await mac.waitForSelector('.cs-drive-pill[data-drive-status="signed-out"]', { timeout: 10_000 });
  const cpRevBefore = drive.files.find((f) => f.properties.csKind === 'checkpoint')?.rev ?? 0;

  // Typing inside an input does not trigger sign-in; clicking the page resumes sync and advances the checkpoint.
  await applyOps(mac, [{ type: 'updateMainQuest', patch: { title: 'After 401 recovery' } }]);
  const quickInput = mac.locator('input, textarea').first();
  if (await quickInput.count()) {
    await quickInput.focus();
    await mac.keyboard.press('a');
  }
  await mac.mouse.click(5, 5);
  await mac.waitForSelector('.cs-drive-pill[data-drive-status="synced"]', { timeout: 10_000 });
  const cpAfter = drive.files.find((f) => f.properties.csKind === 'checkpoint');
  if (!cpAfter || cpAfter.rev <= cpRevBefore || !cpAfter.text.includes('After 401 recovery')) {
    throw new Error('Drive checkpoint did not advance after 401 recovery');
  }
  await mac.context().close();
});

await step('the phone app ticks a quest and adds to the Inbox, and keeps both', async () => {
  const phone = await device(new FakeDriveHttp(), { signIns: [] });
  await applyOps(phone, [{ type: 'addQuest', quest: { id: 'smoke-phone', kind: 'side', title: 'Smoke phone quest', priority: 1, xpReward: 10 } }]);
  for (const tab of ['skills', 'enemies', 'quests']) {
    await phone.click(`.csm-bar [data-tab="${tab}"]`);
    const over = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 0) throw new Error(`${tab} is ${over}px too wide`);
  }
  const row = phone.locator('[data-quest="smoke-phone"] .csm-quest-tick');
  await row.click();
  // The tick lands after its burst. Until then the message, and its Undo, is still about the Quest being added.
  await phone.waitForSelector('[data-quest="smoke-phone"].is-done');
  await phone.click('.csm-toast button:has-text("Undo")');
  await phone.waitForSelector('[data-quest="smoke-phone"]:not(.is-done)');
  await row.click();
  await phone.waitForSelector('[data-quest="smoke-phone"].is-done');
  await phone.click('.csm-fab');
  await phone.fill('.csm-quickadd textarea', 'Smoke thought on the phone');
  await phone.click('.csm-newquest-inbox');
  await phone.waitForTimeout(500); // the local save is asynchronous
  const saved = () => phone.evaluate(() => new Promise<string>((resolve, reject) => {
    const open = indexedDB.open('character_sheet_v2');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const get = open.result.transaction('kv').objectStore('kv').get('sheet');
      get.onsuccess = () => { open.result.close(); resolve(JSON.stringify(get.result)); };
    };
  }));
  await phone.reload({ waitUntil: 'networkidle' });
  const sheet = JSON.parse(await saved()) as { quests: { id: string; completedDates: string[] }[] };
  if (!sheet.quests.find((q) => q.id === 'smoke-phone')?.completedDates.length) throw new Error('the tick was not kept');
  if (!JSON.stringify(sheet).includes('Smoke thought on the phone')) throw new Error('the thought was not kept');
  await phone.context().close();
});

// The Android app does not offer Drive sync yet (driveSyncOffered in src/platform.ts), so it has no way to join. Runs again once it does.
const PHONE_SYNC = !/driveSyncOffered = \(\): boolean => !isNativeApp\(\)/.test(readFileSync(join(ROOT, 'src/platform.ts'), 'utf8'));
if (!PHONE_SYNC) console.log('skip the phone app joins the shared sheet (the Android app does not offer Drive sync yet)');
else await step('the phone app joins the shared sheet, ticks a quest and adds to the Inbox', async () => {
  const drive = new FakeDriveHttp();
  const native = { signIns: [] as string[] };
  const phone = await device(drive, native);
  // Signed in before the Mac ever synced: it must not publish its demo sheet.
  await phone.click('.csm-connect .cs-btn-gold');
  await phone.waitForSelector('.csm-connect >> text=no shared sheet yet');
  if (drive.files.length) throw new Error('the phone wrote its demo sheet to Drive');

  const mac = await device(drive);
  await applyOps(mac, [
    { type: 'updateMainQuest', patch: { title: 'Smoke main quest' } },
    { type: 'addQuest', quest: { id: 'smoke-q', kind: 'side', title: 'Smoke quest', priority: 1, xpReward: 10 } },
  ]);
  await desktopSync(mac);
  await phone.click('.csm-connect .cs-btn-gold');
  await phone.waitForSelector('.csm-sync.is-synced', { timeout: 10_000 });
  if (await phone.$('.csm-connect')) throw new Error('still asking to sign in after joining');

  const sheetIcon = await phone.locator('.csm-bar [data-tab="sheet"] img').getAttribute('src');
  if (sheetIcon !== '/assets/painted/logo.webp') throw new Error(`Unexpected Sheet icon: ${sheetIcon}`);
  if (await phone.locator('.csf-element').count() !== 4) throw new Error('Expected four readings on Sheet');
  await phone.click('.csf-checkin');
  const readings = await phone.locator('.cs-reading-label').allTextContents();
  if (readings.join(',') !== 'Clarity,Energy,Mindset,Connection') throw new Error(`Unexpected readings: ${readings}`);

  for (const tab of ['quests', 'skills', 'enemies', 'quests']) {
    await phone.click(`.csm-bar [data-tab="${tab}"]`);
    const over = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 0) throw new Error(`${tab} is ${over}px too wide`);
  }
  const row = phone.locator('[data-quest="smoke-q"] .csm-quest-tick');
  await row.click();
  await phone.click('.csm-toast button:has-text("Undo")');
  await phone.waitForSelector('[data-quest="smoke-q"]:not(.is-done)');
  await row.click();
  await phone.waitForSelector('[data-quest="smoke-q"].is-done');
  await phone.click('.csm-fab');
  await phone.fill('.csm-quickadd textarea', 'Smoke thought from the phone');
  await phone.click('.csm-newquest-inbox');

  await phone.waitForSelector('.csm-toast >> text=Added to Inbox');
  await phone.waitForTimeout(200); // the local save is asynchronous
  // Reopened later: signed in again without a prompt, and everything reaches the Mac.
  native.signIns.length = 0;
  native.signIns.push('prompt');
  await phone.reload({ waitUntil: 'networkidle' });
  await phone.waitForSelector('.csm-sync.is-synced', { timeout: 15_000 });
  if (native.signIns.filter((x) => x === 'prompt').length !== 1) throw new Error('the phone asked to sign in again');
  await desktopSync(mac);
  await mac.waitForFunction(() => document.body.textContent?.includes('Smoke thought from the phone') || [...document.querySelectorAll('input,textarea')].some((e) => (e as HTMLInputElement).value.includes('Smoke thought from the phone')), undefined, { timeout: 10_000 });
  await phone.context().close();
  await mac.context().close();
});

await step('pick a workout, log reps, brain dump on finish, and see it in Stats > Movement', async () => {
  const mirror = join(homedir(), 'src/personal/character-sheet/local-data/workout-log.json');
  const before = existsSync(mirror) ? readFileSync(mirror, 'utf8') : null;
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.click('.cs-floating-dock button:has-text("Move")');
  await page.waitForSelector('.cs-wo-pick-btn', { timeout: 5_000 });
  await page.waitForSelector('.cs-wo-snippet .cs-wo-snippet-count', { timeout: 5_000 }); // CS-90 progress snippet
  await page.locator('.cs-wo-pick-btn').first().click(); // day names are per sheet (Steve: "Upper body"), so pick by position
  const reps = page.locator('.cs-wo-inline-reps input').first();
  await reps.waitFor({ timeout: 5_000 });
  await reps.fill('7');
  await page.locator('.cs-wo-tick').first().click();
  await page.click('.cs-wo-top .cs-wo-finish');
  await page.fill('.cs-wo-dump', 'smoke brain dump');
  await page.click('.cs-wo-finish-panel button:has-text("Save and finish")');
  await page.waitForSelector('.cs-wo', { state: 'detached', timeout: 5_000 });
  await page.click('.cs-section-tab[data-tab="stats"]');
  await page.click('.cs-stats-subnav button:has-text("Movement")');
  await page.waitForSelector('.cs-training', { timeout: 5_000 });
  const dump = await page.locator('.cs-training-notes').innerText();
  if (!dump.includes('smoke brain dump')) throw new Error('brain dump missing from Movement');
  if ((await page.locator('.cs-training svg circle').count()) < 1) throw new Error('no progress point drawn');
  const after = existsSync(mirror) ? readFileSync(mirror, 'utf8') : null;
  if (after !== before) throw new Error('smoke session reached pt-review mirror (local-data/workout-log.json)');
  await page.keyboard.press('Escape');
});

await step('every Later quest has its own tick', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const rows = await page.locator('.cs-later-row').count();
  const ticks = await page.locator('.cs-later-tick').count();
  if (rows !== ticks) throw new Error(`${rows} Later rows but ${ticks} ticks`);
});

await step('CS-141: Quest rows keep tick and date in one column, inside the row box', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const layout = await page.evaluate(() => {
    const box = (e: Element | null) => e?.getBoundingClientRect();
    const inside = (child: Element | null, parent: Element) => {
      const c = box(child), p = box(parent);
      return !!c && !!p && c.left >= p.left && c.right <= p.right && c.top >= p.top && c.bottom <= p.bottom;
    };
    const lefts = (sel: string) => [...document.querySelectorAll(sel)].map((e) => Math.round(e.getBoundingClientRect().left));
    const later = [...document.querySelectorAll('.cs-later-item')];
    const now = [...document.querySelectorAll('.cs-quest-split .cs-quest-row')];
    return {
      laterOutside: later.filter((li) => !inside(li.querySelector('.cs-later-tick'), li) || !inside(li.querySelector('.cs-due-input'), li)).length,
      nowOutside: now.filter((r) => !inside(r.querySelector('.cs-outcome-group'), r)).length,
      columns: {
        laterTick: lefts('.cs-later-item .cs-later-tick'),
        laterDate: lefts('.cs-later-item .cs-due-input'),
        nowTick: lefts('.cs-quest-split .cs-outcome-btn.o-on_time'),
        nowDate: lefts('.cs-quest-split .cs-quest-actions'),
      },
      pips: document.querySelectorAll('.cs-prio-pips').length,
      counts: [later.length, now.length],
    };
  });
  if (!layout.counts[0] || !layout.counts[1]) throw new Error(`need Now and Later rows to check layout, got ${layout.counts}`);
  if (layout.laterOutside || layout.nowOutside) throw new Error(`tick or date outside its row box: ${JSON.stringify(layout)}`);
  for (const [name, xs] of Object.entries(layout.columns)) {
    if (new Set(xs).size > 1) throw new Error(`${name} not in one column: ${xs.join(',')}`);
  }
  if (layout.pips) throw new Error('priority dots are back; priority is a coloured row edge');
});

await step('a quest can be completed from its pop-up', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  await page.evaluate(() =>
    (window as unknown as { __csApplyOperations: (ops: unknown[]) => void }).__csApplyOperations([
      { type: 'addQuest', quest: { kind: 'side', title: 'Smoke pop-up quest', priority: 1, xpReward: 0, dueDate: '2099-01-01' } },
    ]),
  );
  // Brought to the middle first: near the bottom of the screen, a message can lie over it.
  const heading = page.locator('section[aria-label="Quests"] .cs-heading-link').first();
  await heading.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await heading.click({ timeout: 5000 });
  await page.locator('[aria-label="Complete Smoke pop-up quest"]').last().click({ timeout: 5000 });
  await page.locator('[aria-label="Unmark Smoke pop-up quest"]').first().waitFor({ timeout: 5000 });
});

await step('CS-76: regular quest pop-out shows inline 60d history strip and check-in correlations', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  const today = new Date().toISOString().slice(0, 10);
  const shiftDay = (offset: number) => {
    const dt = new Date(`${today}T12:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + offset);
    return dt.toISOString().slice(0, 10);
  };
  const doneDates = [shiftDay(-1), shiftDay(-3), shiftDay(-5)];
  const offDates = [shiftDay(-2), shiftDay(-4), shiftDay(-6)];
  await page.evaluate(
    ({ doneDates: done, offDates: off }) =>
      (window as unknown as { __csApplyOperations: (ops: unknown[]) => void }).__csApplyOperations([
        {
          type: 'addQuest',
          quest: {
            id: 'q-smoke-cs76',
            kind: 'regular',
            title: 'Smoke CS-76 Habit',
            priority: 1,
            xpReward: 0,
            daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          },
        },
        { type: 'backfillQuestHistory', questId: 'q-smoke-cs76', dates: done },
        ...done.map((dateIso) => ({ type: 'checkIn', dateIso, patch: { move: 92, energy: 86 } })),
        ...off.map((dateIso) => ({ type: 'checkIn', dateIso, patch: { move: 28, energy: 34 } })),
      ]),
    { doneDates, offDates },
  );
  // The board shows only the top 3 Now rows, so open the quest from the Quests pop-out, which lists every quest.
  await page.locator('button.cs-heading-link.is-gold').first().click();
  await page.locator('.cs-fullscreen-modal .cs-quest-title-btn:has-text("Smoke CS-76 Habit")').first().click({ timeout: 5_000 });
  await page.getByRole('dialog', { name: 'quest details' }).getByRole('button', { name: 'History and other days' }).click({ timeout: 5_000 });
  const card = page.locator('.cs-qi-card');
  await card.waitFor({ timeout: 5_000 });
  const cellCount = await card.locator('.cs-qi-cell').count();
  if (cellCount !== 60) throw new Error(`expected 60 history cells, got ${cellCount}`);
  const pills = await card.locator('.cs-qi-corr-pill').allInnerTexts();
  if (!pills.some((p) => p.includes('Move'))) {
    throw new Error(`expected Move correlation pill, got ${JSON.stringify(pills)}`);
  }
  await card.locator('.cs-qi-cell').first().click();
  const selectedDate = await page.locator('input[aria-label="Outcome date"]').inputValue();
  if (selectedDate !== shiftDay(-59)) {
    throw new Error(`clicking first strip cell set date ${selectedDate}, expected ${shiftDay(-59)}`);
  }
  await page.keyboard.press('Escape');
});

await step('Quests pop-out: priority groups, change a due date in place, tick a quest off', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(`${today}T12:00:00Z`);
  later.setUTCDate(later.getUTCDate() + 9);
  const laterIso = later.toISOString().slice(0, 10);
  await page.evaluate(
    (t) =>
      (window as unknown as { __csApplyOperations: (ops: unknown[]) => void }).__csApplyOperations([
        { type: 'addQuest', quest: { id: 'q-smoke-due', kind: 'side', title: 'Smoke due edit', priority: 1, xpReward: 0, dueDate: t } },
      ]),
    today,
  );
  await page.locator('button.cs-heading-link.is-gold').first().click();
  const modal = page.locator('.cs-fullscreen-modal');
  if ((await modal.locator('.cs-quadrant-svg').count()) !== 0) throw new Error('Quests pop-out still draws a quadrant');
  const heads = await modal.locator('.cs-quest-group-head').allInnerTexts();
  if (!heads[0]?.startsWith('P1')) throw new Error(`first group is ${heads[0]}, expected P1`);
  const row = modal.locator('.cs-quest-row', { hasText: 'Smoke due edit' });
  await row.locator('input[type="date"]').fill(laterIso);
  const chip = (await row.locator('.cs-due-text').innerText()).trim();
  if (chip.includes('Today') || chip.includes('No date')) throw new Error(`due chip did not move, shows ${chip}`);
  await row.locator('.cs-quest-icon-btn').click();
  await modal.locator('.cs-quest-group-head.is-done').waitFor({ timeout: 3_000 });
  const doneRow = modal.locator('.cs-quest-group', { has: page.locator('.is-done') }).locator('.cs-quest-row', { hasText: 'Smoke due edit' });
  if ((await doneRow.count()) !== 1) throw new Error('ticked quest did not move to Done');
  await page.keyboard.press('Escape');
});

await step('CS-89: regular Quest Board rows show a 14-day mini-strip', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  const today = new Date().toISOString().slice(0, 10);
  const shiftDay = (offset: number) => {
    const dt = new Date(`${today}T12:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + offset);
    return dt.toISOString().slice(0, 10);
  };
  const done = [shiftDay(-1), shiftDay(-2), shiftDay(-4)];
  await page.evaluate(
    (dates) =>
      (window as unknown as { __csApplyOperations: (ops: unknown[]) => void }).__csApplyOperations([
        {
          type: 'addQuest',
          quest: { id: 'q-smoke-cs89', kind: 'regular', title: 'Smoke CS-89 Habit', priority: 1, xpReward: 0, daysOfWeek: [0, 1, 2, 3, 4, 5, 6] },
        },
        { type: 'backfillQuestHistory', questId: 'q-smoke-cs89', dates },
      ]),
    done,
  );
  const board = page.locator('section[aria-label="Quests"]');
  const more = board.locator('.cs-quest-col').first().locator('.cs-link-action:has-text("more")');
  if (await more.count()) await more.click();
  const strip = board.locator('.cs-quest-row', { hasText: 'Smoke CS-89 Habit' }).first().locator('[data-testid=quest-mini-strip]');
  await strip.waitFor({ timeout: 5_000 });
  const statuses = await strip.locator('.cs-qms-cell').evaluateAll((els) => els.map((el) => el.getAttribute('data-status')));
  if (statuses.length !== 14) throw new Error(`expected 14 strip cells, got ${statuses.length}`);
  for (const i of [12, 11, 9]) if (statuses[i] !== 'done') throw new Error(`cells 12/11/9 should be done, got ${statuses.join(',')}`);
  const label = await strip.getAttribute('aria-label');
  if (!label?.includes('3 done')) throw new Error(`strip label wrong: ${label}`);
  const box = await strip.boundingBox();
  if (!box || box.height > 12) throw new Error(`strip is not compact: ${JSON.stringify(box)}`);
  const strayStrips = await board.locator('.cs-quest-row:not(:has(.cs-quest-icon-btn.is-regular)) [data-testid=quest-mini-strip]').count();
  if (strayStrips) throw new Error(`${strayStrips} non-regular quest rows show a mini-strip`);
});

await step('CS-97: frequent habits stay out of Later; weekly chores stay in', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  const today = new Date().toISOString().slice(0, 10);
  const shiftDay = (offset: number) => {
    const dt = new Date(`${today}T12:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + offset);
    return dt.toISOString().slice(0, 10);
  };
  const tomorrow = shiftDay(1);
  const dow = new Date(`${tomorrow}T12:00:00Z`).getUTCDay();
  await page.evaluate(
    ({ tomorrow: t, dow: d }) =>
      (window as unknown as { __csApplyOperations: (ops: unknown[]) => void }).__csApplyOperations([
        { type: 'addQuest', quest: { id: 'q-smoke-cs97-daily', kind: 'regular', title: 'Smoke CS-97 Daily', priority: 1, xpReward: 0, recurrence: { freq: 'daily', interval: 1, anchor: t }, nextDue: t } },
        { type: 'addQuest', quest: { id: 'q-smoke-cs97-weekly', kind: 'regular', title: 'Smoke CS-97 Weekly', priority: 1, xpReward: 0, recurrence: { freq: 'weekly', interval: 1, anchor: t, weekdays: [d] }, nextDue: t } },
      ]),
    { tomorrow, dow },
  );
  const later = page.locator('section[aria-label="Quests"] .cs-quest-col').nth(1);
  const more = later.locator('.cs-link-action:has-text("more")');
  if (await more.count()) await more.click();
  await later.locator('.cs-later-title', { hasText: 'Smoke CS-97 Weekly' }).waitFor({ timeout: 5_000 });
  if (await later.locator('.cs-later-title', { hasText: 'Smoke CS-97 Daily' }).count()) throw new Error('a daily habit is in Later');
  await page.locator('section[aria-label="Quests"] button:has-text("Tomorrow")').first().click();
  const moreTomorrow = page.locator('section[aria-label="Quests"] .cs-link-action:has-text("more")');
  if (await moreTomorrow.count()) await moreTomorrow.first().click();
  await page.locator('section[aria-label="Quests"] .cs-quest-title-btn', { hasText: 'Smoke CS-97 Daily' }).first().waitFor({ timeout: 5_000 });
  await page.locator('section[aria-label="Quests"] button:has-text("Today")').first().click();
});

await overlayStep('CS-70 Chat: Enter-to-send, Auto-apply + Undo, Clear/multi-chat, AI-leads, and bottom-left Undo', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  // Dock has a single Chat button (Journal merged into Chat) and no Undo inside the dock bar.
  if ((await page.locator('.cs-floating-dock button:has-text("Journal")').count()) !== 0) {
    throw new Error('separate Journal dock button still present');
  }
  if ((await page.locator('.cs-floating-dock .cs-dock-undo').count()) !== 0) {
    throw new Error('Undo button still inside .cs-floating-dock');
  }
  let postCount = 0;
  let lastLead = '';
  await page.route('**/__journal-chat*', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: { ok: true, accounts: [{ id: 'personal', state: 'signed in', ok: true }] } });
    }
    postCount += 1;
    const body = JSON.parse(route.request().postData() ?? '{}') as { lead?: string; messages?: unknown[] };
    lastLead = body.lead ?? '';
    if (lastLead === 'ai' && (!body.messages || body.messages.length === 0)) {
      return route.fulfill({
        json: {
          ok: true,
          reply: 'AI leads opening question: what matters most right now?',
          mode: 'align',
          account: 'personal',
          saved: true,
        },
      });
    }
    return route.fulfill({
      json: {
        ok: true,
        reply: 'Added a diff card for Testing.',
        mode: 'coach',
        account: 'personal',
        saved: true,
        proposedOps: [{ type: 'addQuest', quest: { kind: 'side', title: 'Smoke chat testing quest' } }],
      },
    });
  });
  try {
    await page.click('.cs-floating-dock button:has-text("Chat")');
    await page.waitForSelector('.cs-journal', { timeout: 5_000 });
    await page.waitForSelector('.cs-journal-lead-btn:has-text("Log only")', { timeout: 5_000 });
    await page.click('.cs-journal-lead-btn:has-text("You lead")');

    // Shift+Enter inserts a newline without sending; Enter sends.
    const chatBox = page.locator('.cs-journal-input textarea');
    await chatBox.focus();
    await chatBox.type('line one');
    await page.keyboard.press('Shift+Enter');
    await chatBox.type('add a testing quest please');
    if (postCount !== 0) throw new Error('Shift+Enter triggered send');
    await page.keyboard.press('Enter');

    // Auto-apply is on by default: diff card is applied immediately with Applied + Undo.
    await page.waitForSelector('.cs-diff-preview:has-text("Smoke chat testing quest")', { timeout: 5_000 });
    await page.waitForSelector('.cs-diff-preview button:has-text("Applied")', { timeout: 5_000 });
    await page.waitForFunction(
      () => document.querySelector('.cs-notice-rail')?.textContent?.includes('Smoke chat testing quest'),
      undefined,
      { timeout: 5_000 },
    );

    // One-click Undo inside Chat reverts the applied op.
    await page.click('.cs-diff-preview button:has-text("Undo")');
    await page.waitForSelector('.cs-diff-preview button:has-text("Apply to Sheet")', { timeout: 5_000 });
    await page.waitForFunction(
      () => document.querySelector('.cs-notice-rail')?.textContent?.includes('Undid last change'),
      undefined,
      { timeout: 5_000 },
    );

    // Re-apply to verify floating bottom-left Undo outside .cs-floating-dock.
    await page.click('.cs-diff-preview button:has-text("Apply to Sheet")');
    await page.waitForSelector('.cs-diff-preview button:has-text("Applied")', { timeout: 5_000 });

    // Multi-chat tabs, Clear, and AI-leads immediate opening turn.
    await page.click('.cs-journal-head-actions button:has-text("New")');
    if ((await page.locator('.cs-journal-tabs [role="tab"]').count()) !== 2) {
      throw new Error('New did not create a second chat tab');
    }
    const postsBeforeAi = postCount;
    await page.click('.cs-journal-lead-btn:has-text("AI leads")');
    await page.waitForSelector('.cs-journal-msg:has-text("AI leads opening question")', { timeout: 5_000 });
    if (postCount <= postsBeforeAi || lastLead !== 'ai') {
      throw new Error('AI leads switch did not fire opening turn immediately');
    }
    await page.click('.cs-journal-head-actions button:has-text("Clear")');
    if ((await page.locator('.cs-journal-msg').count()) !== 0) {
      throw new Error('Clear did not empty active chat messages');
    }
    if ((await page.locator('.cs-journal-tabs [role="tab"]').count()) !== 2) {
      throw new Error('Clear closed another chat tab');
    }

    await page.keyboard.press('Escape');
    const undoBtn = page.locator('.cs-floating-undo');
    await undoBtn.waitFor({ timeout: 5_000 });
    const undoBox = await undoBtn.boundingBox();
    if (!undoBox || undoBox.x > 120) {
      throw new Error(`floating Undo not at bottom-left (x=${undoBox?.x})`);
    }
    if ((await page.locator('.cs-floating-dock .cs-floating-undo').count()) !== 0) {
      throw new Error('floating Undo nested inside .cs-floating-dock');
    }
    await undoBtn.click();
    await page.waitForFunction(() => !document.body.textContent?.includes('Smoke chat testing quest'), undefined, { timeout: 5_000 });
  } finally {
    await page.unroute('**/__journal-chat*');
  }
});

await overlayStep('CS-34 Story: Journal periods with source quotes, entry edit/delete, 4-element Timeline, What AI Knows', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  await page.click('.cs-section-tab[data-tab="story"]');
  const nav = page.locator('nav[aria-label="Story views"]');
  await nav.locator('button:has-text("Journal")').click();
  // Week is the default: bridge accounts (Draft) and sheet summaries (Confirmed) render as period cards.
  await page.waitForSelector('[data-testid=story-period-card], [data-testid=story-periods] .cs-muted', { timeout: 8000 });
  const quote = page.locator('[data-testid=mib-quote]').first();
  if (await quote.count()) {
    await quote.click();
    await page.waitForSelector('[data-testid=mib-snippet] pre', { timeout: 8000 });
  }
  for (const m of ['month', 'quarter', 'year', 'day']) {
    await page.click(`[data-testid=journal-mode-${m}]`);
    await page.waitForSelector(m === 'day' ? '[data-testid=story-day]' : '[data-testid=story-periods]', { timeout: 4000 });
  }
  // A manual entry can be edited and deleted; the retired Combat Log kind is never offered.
  await page.click('[data-testid=journal-mode-entries]');
  await page.locator('button:has-text("+ Record")').first().click();
  const form = page.locator('form.cs-story-composer');
  const kinds = await form.locator('select option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  if (kinds.includes('combat-log')) throw new Error('composer still offers combat-log');
  const marker = `smoke-cs34-${Date.now()}`;
  await form.locator('textarea').fill(marker);
  await form.locator('button[type=submit]').click();
  const row = page.locator('[data-testid=journal-entry]', { hasText: marker });
  await row.locator('[data-testid=journal-edit]').click();
  await page.locator('[data-testid=journal-edit-text]').fill(`${marker} edited`);
  await page.click('[data-testid=journal-edit-save]');
  const edited = page.locator('[data-testid=journal-entry]', { hasText: `${marker} edited` });
  await edited.waitFor({ timeout: 4000 });
  await edited.locator('[data-testid=journal-delete]').click();
  await edited.locator('[data-testid=journal-delete-confirm]').click();
  await page.waitForFunction((m) => !document.body.innerText.includes(m), marker, { timeout: 4000 });
  // Timeline plots the 4-Element Check-in, not Gameplay/Vitals.
  await nav.locator('button:has-text("Timeline")').click();
  const labels = await page.locator('svg text').allTextContents();
  for (const l of ['Lead', 'DPS', 'Tank', 'Support']) if (!labels.includes(l)) throw new Error(`Timeline lacks ${l}`);
  if (labels.includes('Gameplay')) throw new Error('Timeline still plots Gameplay');
  // What AI Knows projects TELOS and OBSERVATIONS through the loopback bridge.
  // Made-up file: the real ones never reach a test server.
  await page.route('**/__story-sources/model-read', (r) => r.fulfill({ json: {
    ok: true, files: [{ path: 'EXAMPLE.md', modifiedAt: null, title: 'About Steve' }],
    sections: [{ path: 'EXAMPLE.md', heading: 'Photography', body: 'Steve is learning photography.', highlight: true }],
  } }));
  await nav.locator('button:has-text("What AI Knows")').click();
  await page.waitForSelector('[data-testid=known-section]', { timeout: 8000 });
  await page.keyboard.press('Escape');
});

await step('Skill cards keep the art clear, and Check-in names the four class roles', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  await page.click('.cs-section-tab[data-tab="skills"]');
  await page.waitForSelector('.cs-class-card', { timeout: 5000 });
  const overlays = await page.locator('.cs-class-card-stage > :not(img)').count();
  if (overlays) throw new Error(`${overlays} overlays still sit on the card art`);
  if (!(await page.locator('.cs-class-card-text .cs-class-card-badge').count())) throw new Error('rank badge missing from the card band');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.cs-modal', { state: 'detached', timeout: 5000 });
  await page.locator('button', { hasText: /check-in/i }).first().click();
  await page.waitForSelector('.cs-juicy-title', { timeout: 5000 });
  const titles = await page.locator('.cs-juicy-title').allTextContents();
  if (titles.join(',') !== 'Lead,DPS,Tank,Support') throw new Error(`Check-in titles were ${titles.join(',')}`);
  const icons = page.locator('.cs-juicy-slider.is-minimal img');
  if (await icons.count() !== 8) throw new Error('Missing role or element art');
  await icons.evaluateAll(async images => {
    await Promise.all(images.map(image => (image as HTMLImageElement).decode()));
    for (const image of images) image.dispatchEvent(new Event('error'));
  });
  await page.waitForFunction(() => document.querySelectorAll('.cs-juicy-slider .cs-checkin-fallback').length === 8);
  if (!(await page.locator('.cs-juicy-thumb .cs-checkin-fallback').first().isVisible())) {
    throw new Error('Image failure hid the slider position');
  }
  await page.keyboard.press('Escape');
});

await step('CS-5: Quest edits survive Pin, save on Escape, X and outside-click across reload, with one Undo', async () => {
  const drawer = '.cs-modal-wide';
  const nextStep = () => page.getByLabel('Next Step');
  const openQuest = async () => {
    const quest = page.locator('.cs-quest-title-btn', { hasText: 'Smoke CS-5 quest' }).first();
    if (!await quest.isVisible()) {
      const more = page.locator('section[aria-label="Quests"] .cs-link-action:has-text("more")').first();
      if (await more.isVisible()) await more.click();
    }
    await quest.click({ timeout: 5000 });
    await nextStep().waitFor({ timeout: 5000 });
  };
  const closed = () => page.waitForSelector(drawer, { state: 'detached', timeout: 5000 });
  // After a reload the sheet hydrates a moment later, so wait for the value rather than read it once.
  const expectNextStep = async (want: string, when: string) => {
    await page.waitForFunction((v) => [...document.querySelectorAll('.cs-modal-wide input')].some((i) => (i as HTMLInputElement).value === v), want, { timeout: 5000 }).catch(() => {});
    const got = await nextStep().inputValue();
    if (got !== want) throw new Error(`Next Step ${when} was "${got}", expected "${want}"`);
  };

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  await page.evaluate(() =>
    (window as unknown as { __csApplyOperations: (ops: unknown[]) => void }).__csApplyOperations([
      { type: 'addQuest', quest: { id: 'q-smoke-cs5', kind: 'side', title: 'Smoke CS-5 quest', priority: 1, xpReward: 0, nextStep: 'Smoke CS-5 saved step' } },
    ]),
  );

  // Pin is an unrelated store update while the drawer is open: the typed value must survive it.
  await openQuest();
  await nextStep().fill('Smoke CS-5 typed step');
  await page.locator(`${drawer} button:has-text("Pin to sheet")`).click();
  await page.locator(`${drawer} button:has-text("Pinned")`).waitFor({ timeout: 5000 });
  await expectNextStep('Smoke CS-5 typed step', 'after Pin while open');
  await page.keyboard.press('Escape');
  await closed();

  await page.waitForTimeout(800);
  await page.reload({ waitUntil: 'networkidle' });
  await page.keyboard.press('Escape');
  await openQuest();
  await expectNextStep('Smoke CS-5 typed step', 'after Pin, Escape and reload');
  if (!await page.locator(`${drawer} button:has-text("Pinned")`).isVisible()) throw new Error('Pin did not survive Escape and reload');

  await nextStep().fill('Smoke CS-5 via X');
  await page.locator(`${drawer} button:has-text("Close")`).click();
  await closed();
  await openQuest();
  await expectNextStep('Smoke CS-5 via X', 'after closing with X');

  await nextStep().fill('Smoke CS-5 via outside');
  await page.locator('.cs-backdrop.is-center').click({ position: { x: 8, y: 8 } });
  await closed();
  await openQuest();
  await expectNextStep('Smoke CS-5 via outside', 'after an outside click');

  // Two fields typed in one sitting are one edit: a single Undo reverts both.
  await nextStep().fill('Smoke CS-5 undo me');
  await page.getByLabel('New step').fill('Smoke CS-5 undo step');
  await page.getByLabel('New step').press('Enter');
  await page.keyboard.press('Escape');
  await closed();
  await page.locator('.cs-floating-undo').click({ timeout: 5000 });
  await openQuest();
  await expectNextStep('Smoke CS-5 via outside', 'after one Undo');
  if (await page.locator(`${drawer} input[aria-label="Step text"]`).count() !== 0) throw new Error('one Undo left the typed step behind');
  if (!await page.locator(`${drawer} button:has-text("Pinned")`).isVisible()) throw new Error('one Undo reverted more than the last edit');
  await page.keyboard.press('Escape');
  await closed();
});

await step('no page errors', async () => {
  if (pageErrors.length) throw new Error(pageErrors.slice(0, 3).join(' | '));
});

await browser.close();

if (failures.length && HAS_OVERLAY && process.argv.includes('--card')) {
  cards(['add'], JSON.stringify({
    key: `cs-smoke-fail-${new Date().toISOString().slice(0, 10)}`,
    kind: 'flag',
    title: 'CS check found something broken',
    context: failures.join('\n').slice(0, 400),
    options: [
      { label: 'Fix it in a CS thread', effect: 'Open a fix thread for the failing smoke checks' },
      { label: 'Ignore for now', effect: 'Dismiss this failure notice without changes' },
    ],
    impact: 4, uncertainty: 2, leverage: 2, createdBy: 'cs-check', audience: 'personal',
  }));
}
if (!ran) failures.push('no step ran');
const all = ONLY ? `\n${ran} step(s) passed, not the whole check` : '\nall checks passed';
console.log(!ran ? `\nNo step ran${ONLY ? ` with "${ONLY}" in its name` : ''}` : failures.length ? `\n${failures.length} check(s) failed` : all);
process.exit(failures.length ? 1 : 0);
