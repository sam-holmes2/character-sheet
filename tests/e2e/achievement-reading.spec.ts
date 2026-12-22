import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-452: the Titles and Achievements controls read at 16px with 44px targets (CS-450 trial). At 320 and 390
 * (phone project) and 741 and 1440 (desktop project), on Steve's demo and on a fictional earned-title sheet:
 * every button, the picker and each earned title is at least 16px text and 44px tall and wide, its text is
 * not clipped, it stays inside the modal, overlaps no other control and is the topmost element at its centre
 * once scrolled to. The trophy, both sorts, archived-title filtering and custom titles behave as before, and
 * the controls work from the keyboard and by touch. Overlap means two boxes intersecting by over one pixel on
 * both axes (CS-430 method). Steve stays unsaved; the earned-title sheet is fictional.
 */
const hasTrophyArt = readFileSync(join(process.cwd(), 'src/ui/modals/AchievementsModal.tsx'), 'utf8').includes('cs-trophy-art');
const ACTION = 8_000;
const FLOOR = 16;
const TARGET = 44;
test.use({ actionTimeout: ACTION });

type Achievement = { title: string; featured?: boolean; importance?: number; date?: string };
const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
const achievements = steve.achievements as Achievement[];
const byDate = (a: Achievement, b: Achievement) => (b.date ?? '').localeCompare(a.date ?? '');
const expectedNewest = [...achievements].sort(byDate).map((a) => a.title);
const expectedImportance = [...achievements]
  .sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (a.importance ?? 999) - (b.importance ?? 999) || byDate(a, b))
  .map((a) => a.title);

// Renamed so the example-only roster clean-up leaves it alone. Carries an archived stock title, a custom
// title and two earned titles, one with a long reason so it wraps at 320.
const earnedSheet = {
  ...steve,
  name: 'Robin',
  title: 'Watcher',
  titles: [...steve.titles, 'Watcher', 'Lantern Keeper'],
  earnedTitles: [
    { id: 'robin-earned-steady', name: 'Steady Hand', why: 'Kept a fictional promise', source: 'fixture', earnedAt: '2026-09-18' },
    { id: 'robin-earned-long', name: 'Keeper of the Long Quiet Evening', why: 'Sat with a fictional difficult conversation until it was finished', source: 'fixture', earnedAt: '2026-10-02' },
  ],
};

async function openModal(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'load', timeout: ACTION });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('.cs-featured-title-btn:visible, .csm-title:visible').first().click();
  const modal = page.getByRole('dialog', { name: 'Achievements and Titles' });
  await expect(modal).toBeVisible();
  return modal;
}

async function importEarned(page: Page) {
  await page.goto('/', { waitUntil: 'load', timeout: ACTION });
  await page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csf-more button:has(img[src*="uiSettings"]):visible').first().click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('.cs-modal input[type="file"]').setInputFiles({
    name: 'robin.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(earnedSheet)),
  });
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
}

/** Measures every control in the modal and the modal's own overflow. */
async function measure(modal: Locator) {
  return modal.locator('.cs-modal').evaluate((root) => {
    const controls = [...root.querySelectorAll<HTMLElement>('button, select')];
    const out = controls.map((el) => {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      // Earned titles carry their text in children; every other control is its own text.
      const texts = el.matches('.cs-earned-title') ? [...el.querySelectorAll<HTMLElement>('strong, span')] : [el];
      const px = Math.min(...texts.map((t) => parseFloat(getComputedStyle(t).fontSize)));
      const clipped = texts.some((t) => t.scrollWidth > t.clientWidth + 1) || el.scrollWidth > el.clientWidth + 1;
      return {
        name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40),
        left: r.left, right: r.right, top: r.top, bottom: r.bottom,
        px, clipped, blocked: !hit || !(hit === el || el.contains(hit)),
      };
    });
    const box = root.getBoundingClientRect();
    const trophy = root.querySelector<HTMLElement>('.cs-trophy-art')?.getBoundingClientRect();
    return {
      controls: out,
      overflow: root.scrollWidth - root.clientWidth,
      modal: { left: box.left, right: box.right },
      trophy: trophy ? { width: trophy.width, height: trophy.height } : null,
    };
  });
}

function checkReading(m: Awaited<ReturnType<typeof measure>>, where: string) {
  expect(m.controls.length, `${where}: controls found`).toBeGreaterThan(4);
  expect(m.overflow, `${where}: modal horizontal overflow`).toBeLessThanOrEqual(1);
  // The daily Sheet includes trophy art. The standalone core has a text header.
  if (hasTrophyArt) {
    expect(m.trophy, `${where}: trophy shown`).not.toBeNull();
    expect.soft(m.trophy!.width, `${where}: trophy width`).toBeGreaterThanOrEqual(52);
    expect.soft(Math.abs(m.trophy!.width - m.trophy!.height), `${where}: trophy square`).toBeLessThan(1);
  } else {
    expect(m.trophy).toBeNull();
  }
  for (const c of m.controls) {
    const label = `${where}: ${c.name}`;
    expect.soft(c.px, `${label} text px`).toBeGreaterThanOrEqual(FLOOR);
    expect.soft(c.bottom - c.top, `${label} height`).toBeGreaterThanOrEqual(TARGET - 0.5);
    expect.soft(c.right - c.left, `${label} width`).toBeGreaterThanOrEqual(TARGET - 0.5);
    expect.soft(c.clipped, `${label} text clipped`).toBe(false);
    expect.soft(c.left >= m.modal.left - 1 && c.right <= m.modal.right + 1, `${label} inside modal`).toBe(true);
    expect.soft(c.blocked, `${label} covered at its centre`).toBe(false);
  }
}

/** Boxes from measure() come from different scroll offsets, so collisions are read in one scroll state. */
async function checkCollisions(modal: Locator, where: string) {
  const boxes = await modal.locator('.cs-modal').evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('button, select')].map((el) => {
      const r = el.getBoundingClientRect();
      return { name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }),
  );
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      expect.soft(x > 1 && y > 1, `${where}: ${a.name} overlaps ${b.name}`).toBe(false);
    }
  }
}

const rowTitles = (modal: Locator) =>
  modal.locator('.cs-achievement-row').evaluateAll((rows) => rows.map((r) => (r.firstElementChild?.firstElementChild?.textContent ?? '').replace(/^★ /, '').trim()));

/** Activates a control the way the project's reader would: a tap on touch, a click otherwise. */
async function press(control: Locator, touch: boolean) {
  await control.scrollIntoViewIfNeeded();
  if (touch) await control.tap();
  else await control.click();
}

test.describe('Achievement control reading (CS-452)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Achievement control reading: Steve controls read at 16px with 44px targets, sort by touch and keyboard, no collisions', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [741, 1440];
    const height = phone ? 839 : 900;

    for (const width of widths) {
      await page.setViewportSize({ width, height });
      const modal = await openModal(page, '/?demo=steve');
      const where = `Steve ${width}px`;
      checkReading(await measure(modal), where);
      await checkCollisions(modal, where);

      // Default sort is importance; Newest orders by date. Touch on the phone project, click on desktop.
      await expect.poll(() => rowTitles(modal), { timeout: ACTION }).toEqual(expectedImportance);
      const newest = modal.getByRole('button', { name: 'Newest', exact: true });
      const importance = modal.getByRole('button', { name: 'By Importance', exact: true });
      await press(newest, phone);
      await expect(newest).toHaveClass(/cs-btn-gold/);
      await expect.poll(() => rowTitles(modal), { timeout: ACTION }).toEqual(expectedNewest);
      checkReading(await measure(modal), `${where} newest`);

      // Keyboard: Tab forward from Close reaches By Importance and Enter sorts by it.
      await modal.getByRole('button', { name: 'Close', exact: true }).focus();
      let reached = false;
      for (let i = 0; i < 60 && !reached; i += 1) {
        await page.keyboard.press('Tab');
        reached = await importance.evaluate((el) => el === document.activeElement);
      }
      expect(reached, `${where}: Tab reaches By Importance`).toBe(true);
      await page.keyboard.press('Enter');
      await expect(importance).toHaveClass(/cs-btn-gold/);
      await expect.poll(() => rowTitles(modal), { timeout: ACTION }).toEqual(expectedImportance);

      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
    }
  });

  test('Achievement control reading: earned and custom titles read at 16px with 44px targets and keep filtering', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [741, 1440];
    const height = phone ? 839 : 900;
    await importEarned(page);

    for (const width of widths) {
      await page.setViewportSize({ width, height });
      const modal = await openModal(page, '/');
      const where = `earned ${width}px`;
      await expect(modal.locator('.cs-earned-titles .cs-earned-title')).toHaveCount(2);
      checkReading(await measure(modal), where);
      await checkCollisions(modal, where);

      // Archived Watcher is still not offered; Monk and the custom title are.
      const picker = modal.getByRole('combobox', { name: 'Select active title' });
      await expect(picker.locator('option', { hasText: 'Watcher' })).toHaveCount(0);
      await expect(picker.locator('option', { hasText: 'Monk' })).toHaveCount(1);
      await expect(modal.getByRole('button', { name: 'Watcher', exact: true })).toHaveCount(0);

      // Custom title by touch or click, then Monk from the keyboard with Space.
      const custom = modal.getByRole('button', { name: 'Lantern Keeper', exact: true });
      await press(custom, phone);
      await expect(custom).toHaveClass(/cs-btn-gold/);
      await expect(picker).toHaveValue('Lantern Keeper');
      const monk = modal.getByRole('button', { name: 'Monk', exact: true });
      await monk.focus();
      await page.keyboard.press('Space');
      await expect(monk).toHaveClass(/cs-btn-gold/);
      await expect(picker).toHaveValue('Monk');

      // Earned title worn by touch or click, then taken off from the keyboard.
      const steady = modal.getByRole('button', { name: /Steady Hand/ });
      await press(steady, phone);
      await expect(steady).toHaveAttribute('aria-pressed', 'true');
      checkReading(await measure(modal), `${where} worn`);
      await steady.focus();
      await page.keyboard.press('Enter');
      await expect(steady).toHaveAttribute('aria-pressed', 'false');

      await expect.poll(async () => JSON.parse(await savedSheetJson(page)).title, { timeout: 5_000 }).toBe('Monk');
      const saved = JSON.parse(await savedSheetJson(page)) as { titles: string[] };
      expect(saved.titles).toContain('Watcher');
      expect(saved.titles).toContain('Lantern Keeper');

      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
    }
  });
});
