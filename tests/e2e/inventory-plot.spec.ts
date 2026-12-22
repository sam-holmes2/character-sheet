import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-432: Steve's Weapons and Armor plots read at 16px with no label collisions or clipping at 601,
 * 741 and 1440px, keep the values the list shows, and every plotted item opens the same editor by
 * Tab and Enter, click and tap. Escape closes it without a change and focus returns to the node.
 * Phones keep the plots hidden (list only).
 */
const FLOOR = 16;
const PLOTS = ['Weapons · Values quadrant', 'Armor · Needs quadrant'];
const NODE = /^Edit #(\d+) (.+), (\w+) (\d+)%$/;

type Rect = { l: number; t: number; r: number; b: number };
type Label = Rect & { text: string; px: number; node: boolean };

async function openInventory(page: Page): Promise<Locator> {
  await page.goto('/?demo=steve', { waitUntil: 'load' });
  const open = page.getByRole('button', { name: 'Open Character Sheet', exact: true });
  await expect(open).toBeVisible({ timeout: 20_000 }); // the single-tab gate may show its wait notice first
  await page.evaluate(() => document.fonts.ready);
  await open.click();
  const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
  await overview.getByRole('button', { name: /^Inventory/ }).click();
  await expect(overview).toBeHidden();
  const dialog = page.getByRole('dialog').filter({ has: page.locator('.cs-inventory-view') });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Every SVG label with its on-screen size and box, the node circles, the SVG box and viewport width. */
async function plotGeometry(plot: Locator) {
  return plot.evaluate((svg) => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const labels = [...svg.querySelectorAll('text')].map((t) => ({
      ...box(t),
      text: (t.textContent ?? '').trim(),
      px: parseFloat(getComputedStyle(t).fontSize) * Math.abs((t as SVGGraphicsElement).getScreenCTM()?.d ?? 1),
      node: Boolean(t.closest('[role=button]')),
    }));
    const circles = [...svg.querySelectorAll('[role=button] circle')].map(box);
    return { svg: box(svg), vw: window.innerWidth, labels, circles };
  });
}

/** Boxes intersecting by over one pixel on both axes, the CS-430 collision measure. */
const overlaps = (a: Rect, b: Rect) =>
  Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1;

async function expectReadable(plot: Locator, where: string) {
  const g = await plotGeometry(plot);
  expect(g.labels.length, `${where} labels`).toBeGreaterThan(8);
  const small = g.labels.filter((l: Label) => l.px < FLOOR - 0.01).map((l: Label) => `${l.px.toFixed(2)}px "${l.text}"`);
  expect(small, `${where}: labels under ${FLOOR}px`).toEqual([]);

  const clipped = g.labels
    .filter((l: Label) => l.l < g.svg.l - 0.5 || l.r > g.svg.r + 0.5 || l.t < g.svg.t - 0.5 || l.b > g.svg.b + 0.5)
    .map((l: Label) => `"${l.text}"`);
  expect(clipped, `${where}: labels outside the plot`).toEqual([]);
  expect(g.svg.l, `${where}: plot left edge on screen`).toBeGreaterThanOrEqual(0);
  expect(g.svg.r, `${where}: plot right edge on screen`).toBeLessThanOrEqual(g.vw);

  const pairs: string[] = [];
  g.labels.forEach((a: Label, i: number) => {
    g.labels.slice(i + 1).forEach((b: Label) => {
      if (overlaps(a, b)) pairs.push(`"${a.text}" × "${b.text}"`);
    });
  });
  // A node's circle may not sit on a corner name or axis label either.
  g.circles.forEach((c: Rect) => {
    g.labels.filter((l: Label) => !l.node).forEach((l: Label) => {
      if (overlaps(c, l)) pairs.push(`node × "${l.text}"`);
    });
  });
  expect(pairs, `${where}: colliding labels`).toEqual([]);
}

/** Priority and score pairs the section's list shows, to compare with the plot. */
async function listedValues(section: Locator): Promise<string[]> {
  const cards = await section.locator('.cs-inv-card').evaluateAll((els) =>
    els.map((el) => {
      const chip = el.querySelector('.cs-chip-gold')?.textContent?.trim() ?? '';
      const score = /(?:Alignment|Sufficiency): (\d+)%/.exec(el.textContent ?? '')?.[1];
      return score ? `${chip} ${score}%` : '';
    }),
  );
  return cards.filter(Boolean).sort();
}

async function expectSameItem(page: Page, dialog: Locator, node: Locator, label: string, how: string) {
  const [, , name, metric, score] = NODE.exec(label)!;
  const editor = page.getByRole('dialog', { name: 'Edit Inventory Item' });
  await expect(editor, `${how} opens ${name}`).toBeVisible();
  await expect(editor.locator('.cs-gear-preview strong')).toHaveText(name);
  await expect(editor.getByRole('slider', { name: metric })).toHaveValue(score);
  const before = await savedSheetJson(page);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(dialog, 'Escape closes only the editor').toBeVisible();
  await expect(node, `${how}: Escape returns focus to ${name}`).toBeFocused();
  expect(await savedSheetJson(page), `${how}: Escape leaves ${name} unedited`).toBe(before);
}

for (const width of [601, 741, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: true });

    test(`Inventory plot reading: both plots read at 16px and every item opens by keyboard, click and tap at ${width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop-chromium', 'Plot widths run once on the desktop project');
      test.setTimeout(150_000); // three entrances to every node on both plots
      const dialog = await openInventory(page);
      const savedAtStart = await savedSheetJson(page);

      for (const name of PLOTS) {
        const plot = dialog.getByRole('group', { name, exact: true });
        await plot.scrollIntoViewIfNeeded();
        await expect(plot).toBeVisible();
        const where = `${width}px ${name}`;
        await expectReadable(plot, where);

        // Values: one node per scored item, carrying the rank and score the list beside it shows.
        const section = dialog.locator('section.cs-panel').filter({ has: page.getByRole('group', { name, exact: true }) });
        const nodes = plot.getByRole('button');
        const labels = await nodes.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
        expect(labels.length, `${where} plotted items`).toBeGreaterThan(0);
        for (const l of labels) expect(l, `${where} node name`).toMatch(NODE);
        const plotted = labels.map((l) => { const m = NODE.exec(l)!; return `#${m[1]} ${m[4]}%`; }).sort();
        expect(plotted, `${where} keeps the listed values`).toEqual(await listedValues(section));
        await expect(section.locator('h3 small')).toContainText(`${labels.length} plotted`);

        // Tab from the section heading reaches every node in order.
        await section.locator('h3').click();
        for (const [i, label] of labels.entries()) {
          await page.keyboard.press('Tab');
          await expect(nodes.nth(i), `${where}: Tab reaches ${label}`).toBeFocused();
        }

        for (const [i, label] of labels.entries()) {
          const node = nodes.nth(i);
          await node.focus();
          await page.keyboard.press('Enter');
          await expectSameItem(page, dialog, node, label, `${where} Enter`);
          await node.click();
          await expectSameItem(page, dialog, node, label, `${where} click`);
          await node.tap();
          await expectSameItem(page, dialog, node, label, `${where} tap`);
        }
        // Closing the editor redraws nothing out of place.
        await expectReadable(plot, `${where} after editing round trips`);
      }
      expect(await savedSheetJson(page), 'no edits saved').toBe(savedAtStart);
    });
  });
}

test('Inventory plot reading: phones keep the list and hide both plots', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone widths run on the touch projects');
  const dialog = await openInventory(page);
  await expect(dialog.getByRole('heading', { name: /Weapons · Values/ })).toBeVisible();
  const wraps = dialog.locator('.cs-quadrant-wrap');
  await expect(wraps).toHaveCount(2);
  expect(await wraps.evaluateAll((els) => els.filter((el) => (el as HTMLElement).checkVisibility()).length)).toBe(0);
  await expect(dialog.locator('.cs-inv-card').first()).toBeVisible();
});
