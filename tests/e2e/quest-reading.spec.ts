import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-469: the grouped Quests pop-out reads at 16px. At 320 and 390 (phone project) and 741 and 1440 (desktop
 * project), on an isolated fictional copy of Steve with a long-named, an overdue and two recurring rows added:
 * every group heading, count, title, XP pill, date, countdown and chip inside .cs-quest-group is at least 16px
 * text, is not clipped, stays inside the modal and overlaps no sibling; the modal has no horizontal overflow.
 * A title opens the quest drawer, and the date input is the topmost element at its chip, at least 44px tall,
 * and reached by Tab from its title and by touch. Overlap means two boxes intersecting by over one pixel on
 * both axes (CS-430 method). The fixture clock is 10:00 today; the sheet is fictional and renamed so the
 * example-only roster clean-up leaves it alone.
 */
const ACTION = 8_000;
const FLOOR = 16;
const TARGET = 44;
test.use({ actionTimeout: ACTION });

const iso = (offsetDays: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const LONG = 'Write the Thank-You Letters to Everyone Who Helped Move the Workshop Across Town';
const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
const fixtureSheet = {
  ...steve,
  name: 'Robin',
  quests: [
    ...steve.quests,
    // Long name, overdue by date.
    { id: 'robin-long', kind: 'side', title: LONG, priority: 1, progress: 0, xpReward: 75, completedDates: [], dueDate: iso(-1) },
    // Recurring today with a passed time: the overdue countdown.
    { id: 'robin-stretch', kind: 'regular', title: 'Morning Stretch', priority: 2, progress: 0, xpReward: 15, dueTime: '09:00', completedDates: [], recurrence: { freq: 'daily', interval: 1, anchor: iso(-7), text: 'every day' }, nextDue: iso(0) },
    // Weekday recurring with a later time: the Due chip and the weekday chip.
    { id: 'robin-water', kind: 'regular', title: 'Water the Fictional Ferns', priority: 3, progress: 0, xpReward: 10, dueTime: '11:00', completedDates: [], daysOfWeek: [0, 1, 2, 3, 4, 5, 6] },
  ],
};

async function importFixture(page: Page) {
  await page.goto('/', { waitUntil: 'load', timeout: ACTION });
  await page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csf-more button:has(img[src*="uiSettings"]):visible').first().click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('.cs-modal input[type="file"]').setInputFiles({
    name: 'robin.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixtureSheet)),
  });
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
}

/** Opens the grouped pop-out: the Quests heading on desktop, the Main Quest card in the phone overview. */
async function openQuests(page: Page, phone: boolean) {
  await page.goto('/', { waitUntil: 'load', timeout: ACTION });
  await page.evaluate(() => document.fonts.ready);
  if (phone) {
    await page.getByRole('button', { name: 'Open Character Sheet' }).click();
    await page.locator('.cs-overview-goal').click();
  } else {
    await page.getByRole('region', { name: 'Quests' }).locator('.cs-heading-link').click();
  }
  const modal = page.locator('.cs-backdrop-fullscreen[role="dialog"]');
  await expect(modal.locator('.cs-quest-group').first()).toBeVisible();
  return modal;
}

const READ = '.cs-quest-group-head, .cs-quest-group-head span, .cs-quest-title-btn, .cs-xp-pill, .cs-due-text, .cs-quest-countdown, .cs-chip';

/** Measures every readable piece inside .cs-quest-group in one scroll state, plus the modal's own overflow. */
async function measure(modal: Locator) {
  return modal.locator('.cs-fullscreen-modal').evaluate((root, sel) => {
    const els = [...root.querySelectorAll<HTMLElement>('.cs-quest-group')].flatMap((g) => [...g.querySelectorAll<HTMLElement>(sel)]);
    const box = root.getBoundingClientRect();
    const items = els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        el,
        kind: el.className.split(' ')[0] || el.tagName.toLowerCase(),
        text: (el.textContent ?? '').trim().slice(0, 40),
        px: parseFloat(getComputedStyle(el).fontSize),
        clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
      };
    });
    const overlaps: string[] = [];
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (x > 1 && y > 1) overlaps.push(`${a.kind} "${a.text}" overlaps ${b.kind} "${b.text}"`);
      }
    }
    return {
      items: items.map(({ el, ...rest }) => (void el, rest)),
      overlaps,
      overflow: root.scrollWidth - root.clientWidth,
      modal: { left: box.left, right: box.right },
    };
  }, READ);
}

function checkReading(m: Awaited<ReturnType<typeof measure>>, where: string) {
  const kinds = new Set(m.items.map((i) => i.kind));
  for (const k of ['cs-quest-group-head', 'cs-quest-title-btn', 'cs-xp-pill', 'cs-due-text', 'cs-quest-countdown', 'cs-chip']) {
    expect(kinds.has(k), `${where}: ${k} present`).toBe(true);
  }
  expect(m.overflow, `${where}: modal horizontal overflow`).toBeLessThanOrEqual(1);
  for (const i of m.items) {
    const label = `${where}: ${i.kind} "${i.text}"`;
    expect.soft(i.px, `${label} text px`).toBeGreaterThanOrEqual(FLOOR);
    expect.soft(i.clipped, `${label} clipped`).toBe(false);
    expect.soft(i.left >= m.modal.left - 1 && i.right <= m.modal.right + 1, `${label} inside modal`).toBe(true);
  }
  expect.soft(m.overlaps, `${where}: overlaps`).toEqual([]);
}

/** Activates a control the way the project's reader would: a tap on touch, a click otherwise. */
async function press(control: Locator, touch: boolean) {
  await control.scrollIntoViewIfNeeded();
  if (touch) await control.tap();
  else await control.click();
}

test.describe('Grouped Quest reading (CS-469)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Grouped Quest reading: headings, titles, XP, dates, countdowns and chips read at 16px; title opens; date reachable by touch and keyboard', async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [741, 1440];
    const height = phone ? 839 : 900;
    const sizes: Record<string, unknown> = {};
    await importFixture(page);

    for (const width of widths) {
      await page.setViewportSize({ width, height });
      const modal = await openQuests(page, phone);
      const where = `Grouped ${width}px`;

      // Long, overdue and recurring rows are all on screen.
      const longRow = modal.locator('.cs-quest-row', { has: page.getByRole('button', { name: LONG, exact: true }) });
      await expect(longRow).toHaveCount(1);
      await expect(longRow.locator('.cs-due-input.is-overdue')).toHaveCount(1);
      await expect(modal.locator('.cs-quest-row', { hasText: 'Morning Stretch' }).locator('.cs-quest-countdown.is-overdue')).toHaveCount(1);
      await expect(modal.locator('.cs-quest-row', { hasText: 'Water the Fictional Ferns' }).locator('.cs-chip')).toHaveCount(2);

      const m = await measure(modal);
      checkReading(m, where);
      const min = (k: string) => Math.min(...m.items.filter((i) => i.kind === k).map((i) => i.px));
      sizes[`${width}px`] = Object.fromEntries(
        ['cs-quest-group-head', 'cs-quest-title-btn', 'cs-xp-pill', 'cs-due-text', 'cs-quest-countdown', 'cs-chip'].map((k) => [k, min(k)]),
      );
      await page.screenshot({ path: testInfo.outputPath(`grouped-quest-${width}.png`) });
      await longRow.scrollIntoViewIfNeeded();
      await longRow.screenshot({ path: testInfo.outputPath(`grouped-quest-${width}-long-row.png`) });

      // The date input sits on top of its chip with a 44px target, Tab reaches it from its title.
      const title = longRow.getByRole('button', { name: LONG, exact: true });
      const date = longRow.getByLabel(`Due date for ${LONG}`);
      const hit = await date.evaluate((el) => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        return { top: document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) === el, height: r.height };
      });
      expect(hit.top, `${where}: date input topmost at its chip`).toBe(true);
      expect(hit.height, `${where}: date input height`).toBeGreaterThanOrEqual(TARGET - 0.5);
      await title.focus();
      await page.keyboard.press('Tab');
      await expect(date, `${where}: Tab from title reaches date`).toBeFocused();
      await press(date, phone);
      await expect(date, `${where}: date takes focus by ${phone ? 'touch' : 'click'}`).toBeFocused();

      // The title opens the quest drawer by touch or click.
      await page.keyboard.press('Escape');
      if (await page.getByRole('dialog', { name: 'quest details' }).count()) await page.keyboard.press('Escape');
      const reopened = (await modal.count()) ? modal : await openQuests(page, phone);
      const again = reopened.getByRole('button', { name: LONG, exact: true });
      await press(again, phone);
      const drawer = page.getByRole('dialog', { name: 'quest details' });
      await expect(drawer, `${where}: title opens the drawer`).toBeVisible();
      const shown = await drawer.evaluate((el) => `${el.textContent} ${[...el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].map((i) => i.value).join(' ')}`);
      expect(shown, `${where}: drawer shows the long quest`).toContain(LONG);
    }

    const file = testInfo.outputPath('grouped-quest-sizes.json');
    writeFileSync(file, JSON.stringify(sizes, null, 2));
    await testInfo.attach('grouped-quest-sizes', { path: file, contentType: 'application/json' });
  });
});
