import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { asOwnSheet } from './ownSheet';

/**
 * CS-485: subscriptions stack at the bottom, one row each, and Sync takes the lowest safe right corner. Beside
 * the dock where it fits, immediately above it on narrow screens, and under Quick Add on phones. Status text
 * reads at 16px (1rem, so it grows with enlarged type) and Sync is a 44px target. Fictional providers only,
 * with unknown, zero, full, long resets and a stale row moved through each position; Drive is FakeDriveHttp.
 */
const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const BASE = [
  { id: 'claude-personal', label: 'Personal', fiveHourUsed: 0, weekUsed: 25, fiveHourReset: at(3), weekReset: at(167), ageSec: 30, status: 'ok' },
  { id: 'claude-work', label: 'Work', fiveHourUsed: 100, weekUsed: null, fiveHourReset: at(1), weekReset: null, ageSec: 30, status: 'bad' },
  { id: 'codex', label: 'Codex', fiveHourUsed: null, weekUsed: 25, fiveHourReset: null, weekReset: at(90), ageSec: 30, status: 'ok', credits: 1234, plan: 'Plus' },
];
const withStale = (i: number) => BASE.map((e, j) => (j === i ? { ...e, status: 'stale', reason: 'Fixture is old' } : e));
// The service worker would answer the stubbed probes itself after the first load.
test.use({ serviceWorkers: 'block' });
const FLOOR = 16;
const TARGET = 44;

type Box = { x: number; y: number; width: number; height: number };
const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;

async function stub(page: Page, entries: unknown[]) {
  await asOwnSheet(page); // usage is off on Steve
  await page.route('**/__capabilities', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ aiUsage: true }) }));
  await page.route('**/__local-ai-usage.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ entries }) }));
}

/** Joins the fictional Drive so desktop shows its real Sync button; phones show their local-only Sync. */
async function joinDrive(page: Page) {
  await page.locator('.cs-floating-dock').getByRole('button', { name: 'Settings' }).click();
  const settings = page.locator('.cs-modal');
  await settings.getByRole('button', { name: 'Advanced' }).click();
  await settings.getByRole('button', { name: /^Your own servers/ }).click();
  const input = page.getByPlaceholder(/Google OAuth/);
  if (!(await input.inputValue())) await input.fill('fictional-test.apps.googleusercontent.com');
  await settings.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /Sign in and sync|Sync now/ }).click();
  await expect(page.locator('.cs-modal [data-drive-status="synced"]')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function boxes(locator: Locator) {
  return (await locator.evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }))) as Box[];
}

async function owns(page: Page, selector: string) {
  return page.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => (el as HTMLElement).offsetParent).map((el) => {
    // Rows in a stack that scrolls inside itself are tested on their painted part only.
    const box = el.getBoundingClientRect();
    const strip = el.closest('[data-testid=ai-usage-strip]')?.getBoundingClientRect();
    const top = strip ? Math.max(box.top, strip.top) : box.top;
    const bottom = strip ? Math.min(box.bottom, strip.bottom) : box.bottom;
    if (bottom - top < 8) return true;
    const r = { left: box.left, width: box.width, top, height: bottom - top };
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit) ? true : `${el.className} under ${hit?.className}`;
  }), selector);
}

async function check(page: Page, where: string, phone: boolean, width: number) {
  const strip = page.getByTestId('ai-usage-strip');
  await expect(strip, `${where}: one strip`).toHaveCount(1);
  await expect(page.locator('.cs-hud-header [data-testid=ai-usage-strip], .csm-header [data-testid=ai-usage-strip]'), `${where}: quiet header`).toHaveCount(0);
  await expect(page.locator('.cs-due-actions'), `${where}: no due strip`).toHaveCount(0);
  const items = strip.locator('.cs-ai-usage-item');
  await expect(items).toHaveCount(3);

  // One vertical row per subscription, left aligned in one stack. A short screen may scroll the stack
  // inside itself, so measure what is painted: each row clipped to the strip.
  const clip = (await strip.boundingBox())!;
  const rows = (await boxes(items)).map((r) => {
    const y = Math.max(r.y, clip.y);
    return { ...r, y, height: Math.max(0, Math.min(r.y + r.height, clip.y + clip.height) - y) };
  });
  const shown = rows.filter((r) => r.height >= 8);
  expect.soft(shown.length, `${where}: a row is on screen`).toBeGreaterThan(0);
  for (let i = 1; i < rows.length; i += 1) {
    if (!rows[i].height || !rows[i - 1].height) continue;
    expect.soft(rows[i].y, `${where}: row ${i} below row ${i - 1}`).toBeGreaterThanOrEqual(rows[i - 1].y + rows[i - 1].height - 1);
    expect.soft(Math.abs(rows[i].x - rows[0].x), `${where}: rows aligned`).toBeLessThanOrEqual(1);
  }

  // Remaining semantics, unknown, separate credits and stale stay explicit.
  await expect(items.nth(0).locator('.cs-ai-usage-batt b')).toHaveText(['100%', '75%']);
  await expect(items.nth(1).locator('.cs-ai-usage-batt.is-unknown')).toHaveCount(1);
  await expect(strip.getByText('Stale', { exact: true }), `${where}: stale`).toHaveCount(1);
  await expect(strip.getByTestId('credit-battery'), `${where}: credits`).toHaveCount(phone ? 0 : 1);

  // 16px text that fits.
  const sync = page.locator(phone ? '.csm-sync' : '.cs-floating-drive');
  await expect(sync, `${where}: sync`).toBeVisible();
  const text = await page.locator('[data-testid=ai-usage-strip] :is(.cs-ai-usage-label,.cs-ai-usage-batt b,.cs-ai-usage-window,.cs-ai-usage-reset,.cs-ai-usage-reset-label), [data-testid=ai-usage-strip] .cs-ai-usage-item > span:last-child, .csm-sync, .cs-floating-drive > span:last-child')
    .evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent).map((el) => ({
      size: parseFloat(getComputedStyle(el).fontSize),
      root: parseFloat(getComputedStyle(document.documentElement).fontSize),
      clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2,
      text: el.textContent?.trim(),
    })));
  for (const t of text) {
    expect.soft(t.size, `${where}: ${t.text} size`).toBeGreaterThanOrEqual(Math.max(FLOOR, t.root) - 0.01);
    expect.soft(t.clipped, `${where}: ${t.text} clipped`).toBe(false);
  }

  // Sync: 44px, lowest right corner, clear of everything.
  const s = (await sync.boundingBox())!;
  expect.soft(s.height, `${where}: sync height`).toBeGreaterThanOrEqual(TARGET - 0.5);
  expect.soft(s.width, `${where}: sync width`).toBeGreaterThanOrEqual(TARGET - 0.5);
  expect.soft(width - (s.x + s.width), `${where}: sync at right`).toBeLessThanOrEqual(24);
  for (const r of shown) {
    expect.soft(overlap(r, s), `${where}: sync over a row`).toBe(false);
    expect.soft(s.y + s.height, `${where}: sync lowest`).toBeGreaterThanOrEqual(r.y + r.height - 1);
  }
  const dock = (await page.locator(phone ? '.csm-bar' : '.cs-floating-dock').boundingBox())!;
  expect.soft(overlap(dock, s), `${where}: sync over dock ${JSON.stringify([dock, s])}`).toBe(false);
  for (const r of shown) expect.soft(overlap(r, dock), `${where}: row over dock`).toBe(false);
  if (phone) {
    expect.soft(s.y + s.height, `${where}: sync above bar`).toBeLessThanOrEqual(dock.y + 1);
    const fab = (await page.locator('.csm-fab').boundingBox())!;
    expect.soft(fab.y + fab.height, `${where}: Quick Add above sync`).toBeLessThanOrEqual(s.y + 1);
    for (const r of shown) expect.soft(overlap(r, fab), `${where}: row under Quick Add`).toBe(false);
  } else if (dock.x - (rows[0].x + Math.max(...rows.map((r) => r.width))) >= 8 && dock.x + dock.width <= s.x - 8) {
    // Beside the dock: bottoms line up with it.
    expect.soft(Math.abs(s.y + s.height - (dock.y + dock.height)), `${where}: sync beside dock`).toBeLessThanOrEqual(2);
  } else {
    expect.soft(s.y + s.height, `${where}: sync immediately above dock`).toBeLessThanOrEqual(dock.y + 1);
    expect.soft(dock.y - (s.y + s.height), `${where}: sync immediately above dock`).toBeLessThanOrEqual(16);
  }

  // Nothing covers the stack, Sync, dock or Quick Add, and there is no sideways scroll.
  const hits = await owns(page, '[data-testid=ai-usage-strip] .cs-ai-usage-item, .csm-sync, .cs-floating-drive, .cs-floating-dock .cs-dock-btn, .csm-bar button, .csm-fab');
  expect.soft(hits.filter((h) => h !== true), `${where}: covered`).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${where}: overflow`).toBeLessThanOrEqual(0);

  // Keyboard reaches the rows and Sync.
  await items.first().focus();
  await expect(items.first()).toBeFocused();
  await sync.focus();
  await expect(sync, `${where}: sync focus`).toBeFocused();

  // The last Quest scrolls clear of the stack.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const last = phone ? page.locator('.csm-page, section[aria-label="Now"]').last().locator('button').last() : page.locator('.cs-quest-row').last();
  if (await last.count()) {
    await last.scrollIntoViewIfNeeded();
    const hit = await last.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!h && el.contains(h);
    });
    expect.soft(hit, `${where}: last Quest reachable`).toBe(true);
  }
}

test.describe('Status reading (CS-485)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'the phone lays its own row out in phone-usage.spec');
  });

  test('Status reading: one row per subscription, Sync at the lowest right, 16px text and 44px Sync at five widths', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    for (const stale of [0, 1, 2]) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await stub(page, withStale(stale));
      await page.goto('/');
      if (!phone) await joinDrive(page);
      for (const width of phone ? [320, 390] : [601, 741, 1440]) {
        await page.setViewportSize({ width, height: phone ? 700 : 900 });
        await page.goto('/');
        await expect(page.getByTestId('ai-usage-strip')).toBeVisible();
        await check(page, `${width}px stale#${stale}`, phone, width);
      }
    }
  });

  test('Status reading: enlarged text keeps the stack, Sync and Quick Add apart', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    await stub(page, withStale(0));
    await page.goto('/');
    if (!phone) await joinDrive(page);
    const [width, height] = phone ? [320, 568] : [844, 390];
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '32px'; }));
    await page.goto('/');
    await expect(page.getByTestId('ai-usage-strip')).toBeVisible();
    await check(page, `${width}x${height} 32px root`, phone, width);
  });
});
