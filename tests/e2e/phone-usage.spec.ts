import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { asOwnSheet } from './ownSheet';

// Fictional readings only: no account, profile or usage file is read.
const soon = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const ENTRIES = [
  { id: 'claude-personal', label: 'Personal', fiveHourUsed: 0, weekUsed: 25, fiveHourReset: soon(3), weekReset: soon(50), ageSec: 30, status: 'ok' },
  { id: 'claude-work', label: 'Work', fiveHourUsed: 100, weekUsed: null, fiveHourReset: soon(1), weekReset: null, ageSec: 30, status: 'bad' },
  { id: 'codex', label: 'Codex', fiveHourUsed: null, weekUsed: 25, fiveHourReset: null, weekReset: soon(90), ageSec: 4000, status: 'stale', reason: 'Fixture is old', credits: 1234, plan: 'Plus' },
];

/** Stub the capability probe and usage endpoint; returns the count of usage requests. */
async function openWithUsage(page: Page, aiUsage: boolean) {
  const hits = { usage: 0 };
  await asOwnSheet(page);
  await page.route('**/__capabilities', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ aiUsage }) }));
  await page.route('**/__local-ai-usage.json', (r) => {
    hits.usage += 1;
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ entries: ENTRIES }) });
  });
  // The capability probe precedes the first reading. Page load alone does not wait for either.
  const ready = page.waitForResponse(aiUsage ? '**/__local-ai-usage.json' : '**/__capabilities');
  await page.goto('/');
  const response = await ready;
  expect(response.ok()).toBe(true);
  await response.finished();
  return hits;
}

for (const width of [320, 390]) {
  test.describe(`${width}px phone`, () => {
    test.use({ viewport: { width, height: 700 } });

    test(`phone-usage shows remaining batteries by sync above the bar at ${width}px`, async ({ page, isMobile }) => {
      test.skip(!isMobile, 'Phone widths run on the touch projects');
      await openWithUsage(page, true);
      // The home page stays free of status; the tab pages carry it.
      await expect(page.getByTestId('ai-usage-strip')).toBeHidden();
      await page.locator('.csm-bar [data-tab=quests]').click();
      const status = page.locator('.csm-status');
      const strip = status.getByTestId('ai-usage-strip');
      await expect(strip).toBeVisible();
      await expect(page.getByTestId('ai-usage-strip')).toHaveCount(1);
      await expect(page.locator('.csm-header [data-testid=ai-usage-strip]')).toHaveCount(0);

      // Readable without tapping: labels, remaining %, window captions, stale and unknown all painted.
      const item = (id: string) => strip.locator(`.cs-ai-usage-item.is-${id}`);
      await expect(item('claude-personal')).toContainText('Personal');
      await expect(item('claude-personal').locator('.cs-ai-usage-batt b')).toHaveText(['100%', '75%']);
      await expect(item('claude-work').locator('.cs-ai-usage-batt b')).toHaveText(['0%', '?']);
      await expect(item('claude-work').locator('.cs-ai-usage-batt.is-unknown')).toHaveCount(1);
      await expect(item('codex').locator('.cs-ai-usage-batt b')).toHaveText(['75%']);
      await expect(item('codex')).toContainText('Stale');
      await expect(item('codex')).toHaveCSS('border-top-style', 'dashed');
      await expect(item('claude-personal')).toHaveCSS('border-top-style', 'solid');
      await expect(strip.locator('.cs-ai-usage-window').first()).toHaveText('5h');
      // Credits stay out of the phone row; no plan-capacity scaling.
      await expect(strip.getByTestId('credit-battery')).toHaveCount(0);
      await expect(strip).not.toContainText(/credit/i);
      const widths = await strip.locator('.cs-ai-usage-batt').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
      expect(new Set(widths).size).toBe(1);
      const fonts = await strip.locator('.cs-ai-usage-batt b, .cs-ai-usage-label').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
      expect(Math.min(...fonts)).toBeGreaterThanOrEqual(10);

      // Above the bar, inside the viewport, beside the + button rather than under it.
      const bar = page.locator('.csm-bar');
      const layout = async () => {
        const [s, b, f] = await Promise.all([status, bar, page.locator('.csm-fab')].map((l) => l.boundingBox()));
        return { s: s!, b: b!, f };
      };
      let box = await layout();
      expect(box.s.y + box.s.height).toBeLessThanOrEqual(box.b.y + 1);
      expect(box.s.y).toBeGreaterThanOrEqual(0);
      expect(box.s.x + box.s.width).toBeLessThanOrEqual(width);
      if (box.f) expect(box.s.x + box.s.width).toBeLessThanOrEqual(box.f.x);

      // Nothing covers the strip or bar buttons.
      const hits = await page.evaluate(() => {
        const own = (el: Element) => {
          const r = el.getBoundingClientRect();
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !!at && (el === at || el.contains(at));
        };
        return [...document.querySelectorAll('.csm-status .cs-ai-usage-item, .csm-bar button')].map(own);
      });
      expect(hits.every(Boolean)).toBe(true);

      // Last content scrolls clear of the status row and bar.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      box = await layout();
      const lastBottom = await page.evaluate(() => {
        let el = document.querySelector('.csm-status')!.previousElementSibling;
        while (el && getComputedStyle(el).position === 'fixed') el = el.previousElementSibling;
        return el!.getBoundingClientRect().bottom;
      });
      expect(lastBottom).toBeLessThanOrEqual(box.s.y + 1);
      expect(box.s.y + box.s.height).toBeLessThanOrEqual(box.b.y + 1);

      // The bar still works, and the strip follows to the next page.
      await bar.locator('[data-tab=skills]').click();
      await expect(bar.locator('[data-tab=skills]')).toHaveAttribute('aria-current', 'page');
      await expect(strip).toBeVisible();
    });

    test(`phone-usage stays silent without capability at ${width}px`, async ({ page, isMobile }) => {
      test.skip(!isMobile, 'Phone widths run on the touch projects');
      const hits = await openWithUsage(page, false);
      await page.locator('.csm-bar [data-tab=quests]').click();
      await page.waitForTimeout(500);
      expect(hits.usage).toBe(0);
      await expect(page.getByTestId('ai-usage-strip')).toHaveCount(0);
      // Saving on this phone is the normal case, so the row takes no space at all.
      expect((await page.locator('.csm-status').boundingBox())?.height ?? 0).toBe(0);
    });
  });
}

/** What rows must clear (the usage band, which starts 6px above its row, or the + button when there is none), header bottom and bar top, in viewport px. */
const frame = (page: Page) =>
  page.evaluate(() => ({
    band: document.querySelector('.csm-status .cs-ai-usage')
      ? document.querySelector('.csm-status')!.getBoundingClientRect().top - 6
      : document.querySelector('.csm-fab')!.getBoundingClientRect().top,
    head: document.querySelector('.csm-header')?.getBoundingClientRect().bottom ?? 0,
    bar: document.querySelector('.csm-bar')!.getBoundingClientRect().top,
  }));

/** Points across the lower band that land on Quest content instead of status, + button or dock. */
const bandLeaks = (page: Page) =>
  page.evaluate(() => {
    if (!document.querySelector('.csm-status .cs-ai-usage')) return [];
    const status = document.querySelector('.csm-status')!;
    const top = status.getBoundingClientRect().top - 6;
    const bar = document.querySelector('.csm-bar')!.getBoundingClientRect().top;
    const leaks: string[] = [];
    for (let y = top + 2; y < bar - 1; y += 5) {
      for (let x = 2; x < innerWidth - 2; x += 9) {
        const at = document.elementFromPoint(x, y);
        if (!at?.closest('.csm-status, .csm-fab, .csm-bar')) leaks.push(`${x},${Math.round(y)} ${at?.className ?? 'none'}`);
      }
    }
    return leaks;
  });

/** Whether every corner and the centre of a box is painted by the row itself. */
const owned = (page: Page, row: string, part: string) =>
  page.evaluate(([rowSel, partSel]) => {
    const rowEl = document.querySelector(rowSel)!;
    const el = (partSel ? rowEl.querySelector(partSel) : null) ?? rowEl;
    const r = el.getBoundingClientRect();
    const pts = [[r.left + 3, r.top + 3], [r.right - 3, r.top + 3], [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3], [r.left + r.width / 2, r.top + r.height / 2]];
    return pts.every(([x, y]) => rowEl.contains(document.elementFromPoint(x!, y!)));
  }, [row, part] as const);

for (const width of [320, 390]) {
  for (const aiUsage of [true, false]) {
    const usage = aiUsage ? 'three providers' : 'usage unavailable';
    test.describe(`${width}px phone Quests, ${usage}`, () => {
      test.use({ viewport: { width, height: 700 }, actionTimeout: 8_000 });

      test(`phone-usage keeps Quest names and actions clear of the status band at ${width}px with ${usage}`, async ({ page, isMobile, hasTouch }) => {
        test.skip(!isMobile, 'Phone widths run on the touch projects');
        await openWithUsage(page, aiUsage);
        const bar = page.locator('.csm-bar');
        await bar.locator('[data-tab=quests]').click({ timeout: 8_000 });
        await expect(bar.locator('[data-tab=quests]')).toHaveAttribute('aria-current', 'page', { timeout: 8_000 });
        await page.evaluate(() => window.scrollTo(0, 0));

        // One strip, in the status band only; the quiet header stays clear (CS-287, CS-341).
        await expect(page.getByTestId('ai-usage-strip')).toHaveCount(aiUsage ? 1 : 0, { timeout: 8_000 });
        await expect(page.locator('.csm-header [data-testid=ai-usage-strip]')).toHaveCount(0);
        if (aiUsage) await expect(page.locator('.csm-status [data-testid=ai-usage-strip]')).toBeVisible({ timeout: 8_000 });

        // The band is opaque and nothing behind it shows through, at the initial scroll position.
        if (aiUsage) {
          const bg = await page.evaluate(() => getComputedStyle(document.querySelector('.csm-status')!, '::before').backgroundColor);
          expect(bg).toMatch(/^rgb\(/);
        }
        expect(await bandLeaks(page)).toEqual([]);

        const rows = page.locator('.csm-page .csm-quest, .csm-page .csm-later');
        const count = await rows.count();
        expect(count, 'fictional Steve has Quests to scroll').toBeGreaterThan(0);
        const picks = [...new Set([0, Math.floor((count - 1) / 2), count - 1])];
        test.info().annotations.push({ type: 'rows', description: `${count} rows, checked ${picks.join(', ')}` });

        for (const i of picks) {
          const row = rows.nth(i);
          const css = await row.evaluate((el, n) => {
            el.setAttribute('data-cs429', String(n));
            return `[data-cs429="${n}"]`;
          }, i);
          const name = (await row.locator('.csm-quest-title').count()) ? row.locator('.csm-quest-title') : row;
          const action = (await row.locator('.csm-quest-open, .csm-start').count()) ? row.locator('.csm-quest-open, .csm-start').first() : row;

          // Touch: swipe the row up until it sits just above the band; the band moves at the end of the page.
          for (let n = 0; n < 4; n += 1) {
            const { band } = await frame(page);
            const r = (await row.boundingBox())!;
            const bottom = r.y + r.height;
            if (bottom <= band) break;
            await page.evaluate((dy) => window.scrollBy(0, dy), bottom - band + 4);
          }
          const f = await frame(page);
          for (const part of [name, action]) {
            const b = (await part.boundingBox())!;
            expect(b.y + b.height, `row ${i} clears the band`).toBeLessThanOrEqual(f.band + 1);
            expect(b.y, `row ${i} clears the header`).toBeGreaterThanOrEqual(f.head - 1);
          }
          expect(await owned(page, css, '.csm-quest-title')).toBe(true);
          expect(await owned(page, css, '.csm-quest-open, .csm-start')).toBe(true);
          if (hasTouch) await action.tap({ trial: true, timeout: 8_000 });
          else await action.click({ trial: true, timeout: 8_000 });
          // Partly hidden rows show nothing through the band either.
          expect(await bandLeaks(page)).toEqual([]);

          // Keyboard: from the top, focusing the row and tabbing to its action brings both clear of the band.
          await page.evaluate(() => window.scrollTo(0, 0));
          const firstIsRow = (await row.evaluate((el) => el.tagName)) === 'BUTTON';
          await (firstIsRow ? row : row.locator('button').first()).focus({ timeout: 8_000 });
          if (!firstIsRow) {
            await page.keyboard.press('Tab');
            await expect(action).toBeFocused({ timeout: 8_000 });
          }
          const k = await frame(page);
          for (const part of [name, action]) {
            const b = (await part.boundingBox())!;
            expect(b.y + b.height, `row ${i} keyboard clears the band`).toBeLessThanOrEqual(k.band + 1);
            expect(b.y, `row ${i} keyboard clears the header`).toBeGreaterThanOrEqual(k.head - 1);
          }
        }

        // The middle action really opens by touch, then the + button opens Quick Add.
        const mid = rows.nth(picks[Math.floor(picks.length / 2)]!);
        const midIsRow = (await mid.evaluate((el) => el.tagName)) === 'BUTTON';
        const midAction = midIsRow ? mid : mid.locator('.csm-quest-open');
        if (await midAction.count()) {
          await midAction.scrollIntoViewIfNeeded({ timeout: 8_000 });
          if (hasTouch) await midAction.tap({ timeout: 8_000 });
          else await midAction.click({ timeout: 8_000 });
          await expect(page.getByRole('dialog').first()).toBeVisible({ timeout: 8_000 });
          await page.keyboard.press('Escape');
          await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 8_000 });
        }
        const fab = page.locator('.csm-fab');
        const own = (sel: string) =>
          page.evaluate((s) => {
            const el = document.querySelector(s)!;
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          }, sel);
        expect(await own('.csm-fab')).toBe(true);
        expect(await own('.csm-bar .is-current img')).toBe(true);
        if (hasTouch) await fab.tap({ timeout: 8_000 });
        else await fab.click({ timeout: 8_000 });
        await expect(page.locator('.csm-quickadd')).toBeVisible({ timeout: 8_000 });
        await page.keyboard.press('Escape');
        await expect(page.locator('.csm-quickadd')).toHaveCount(0, { timeout: 8_000 });
      });
    });
  }
}

for (const width of [741, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`phone-usage leaves a single strip at ${width}px`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'Wider layouts run on the desktop projects');
      await openWithUsage(page, true);
      await expect(page.locator('.cs-floating-status [data-testid=ai-usage-strip]')).toBeVisible();
      await expect(page.getByTestId('ai-usage-strip')).toHaveCount(1);
      await expect(page.locator('.csm-status')).toHaveCount(0);
      await expect(page.locator('.cs-hud-header [data-testid=ai-usage-strip]')).toHaveCount(0);
    });
  });
}
