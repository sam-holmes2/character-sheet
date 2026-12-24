import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { showHeader } from './sections';

/**
 * CS-431: Steve's Skill and Enemy charts keep the whole chart in view at 601, 741 and 1440px. Every
 * displayed label reads at 16px with no collisions (CS-430 method: boxes intersecting by over one pixel on
 * both axes). Keyboard focus and a first tap reveal the name and both values; Enter and a second tap reach
 * the matching entry. Phones (320 and 390) keep the card grids and hide the charts. Steve stays unsaved.
 */
const FLOOR = 16;
const CHARTS = [
  { tab: 'skills', name: 'Skills quadrant', drawer: 'skill details', values: /Mastery \d+% · Importance \d+%/ },
  { tab: 'enemies', name: 'Enemies quadrant', drawer: 'enemy details', values: /\d+\/100 HP · Priority \d+ · Rank [IVX]+/ },
] as const;

type Rect = { l: number; t: number; r: number; b: number };
type Label = Rect & { text: string; px: number; node: boolean; callout: boolean };

async function openDomain(page: Page, tab: string, title: RegExp): Promise<Locator> {
  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator(`.cs-section-tab[data-tab="${tab}"]`).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function chartGeometry(chart: Locator) {
  return chart.evaluate((svg) => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const labels = [...svg.querySelectorAll('text')].map((t) => ({
      ...box(t),
      text: (t.textContent ?? '').trim(),
      px: parseFloat(getComputedStyle(t).fontSize) * Math.abs((t as SVGGraphicsElement).getScreenCTM()?.d ?? 1),
      node: Boolean(t.closest('[role=button]')),
      callout: Boolean(t.closest('.cs-quad-callout')),
    }));
    const circles = [...svg.querySelectorAll('[role=button] > circle:last-of-type')].map(box);
    return { svg: box(svg), vw: window.innerWidth, vh: window.innerHeight, labels, circles };
  });
}

const overlaps = (a: Rect, b: Rect) =>
  Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1;

async function expectReadable(chart: Locator, where: string) {
  const g = await chartGeometry(chart);
  const labels = g.labels.filter((l: Label) => !l.callout);
  expect(labels.length, `${where} labels`).toBeGreaterThanOrEqual(8);
  const small = g.labels.filter((l: Label) => l.px < FLOOR - 0.01).map((l: Label) => `${l.px.toFixed(2)}px "${l.text}"`);
  expect(small, `${where}: labels under ${FLOOR}px`).toEqual([]);
  const outside = g.labels
    .filter((l: Label) => l.l < g.svg.l - 0.5 || l.r > g.svg.r + 0.5 || l.t < g.svg.t - 0.5 || l.b > g.svg.b + 0.5)
    .map((l: Label) => `"${l.text}"`);
  expect(outside, `${where}: labels outside the chart`).toEqual([]);
  expect(g.svg.l, `${where}: chart left edge on screen`).toBeGreaterThanOrEqual(0);
  expect(g.svg.r, `${where}: chart right edge on screen`).toBeLessThanOrEqual(g.vw);
  expect(g.svg.b - g.svg.t, `${where}: whole chart fits the window height`).toBeLessThanOrEqual(g.vh);

  const pairs: string[] = [];
  labels.forEach((a: Label, i: number) => {
    labels.slice(i + 1).forEach((b: Label) => {
      if (overlaps(a, b)) pairs.push(`"${a.text}" × "${b.text}"`);
    });
  });
  g.circles.forEach((c: Rect, i: number) => {
    g.circles.slice(i + 1).forEach((d: Rect) => {
      if (overlaps(c, d)) pairs.push('portrait × portrait');
    });
    labels.forEach((l: Label) => {
      // A portrait's own name sits under it, never on it; no name or axis label may cross any portrait.
      if (overlaps(c, l)) pairs.push(`portrait × "${l.text}"`);
    });
  });
  expect(pairs, `${where}: colliding labels`).toEqual([]);
  return g;
}

async function expectCallout(chart: Locator, name: string, values: RegExp, where: string) {
  const callout = chart.locator('.cs-quad-callout');
  await expect(callout, `${where} shows the name and both values`).toBeVisible();
  await expect(callout.locator('text').first()).toHaveText(name);
  await expect(callout.locator('text').nth(1)).toHaveText(values);
  const g = await chartGeometry(chart);
  const shown = g.labels.filter((l: Label) => l.callout);
  for (const l of shown) {
    expect(l.px, `${where} callout "${l.text}" size`).toBeGreaterThanOrEqual(FLOOR - 0.01);
    expect(l.l >= g.svg.l - 0.5 && l.r <= g.svg.r + 0.5 && l.t >= g.svg.t - 0.5 && l.b <= g.svg.b + 0.5, `${where} callout inside`).toBe(true);
  }
}

async function expectEntry(page: Page, drawer: string, name: string, where: string) {
  const entry = page.getByRole('dialog', { name: drawer });
  await expect(entry, `${where} reaches ${name}`).toBeVisible();
  // The bar names the class or creature; the player's own name is the first field under it.
  const named = async () => `${await entry.locator('.cs-item-head > strong').innerText()} ${await entry.getByRole('textbox', { name: 'Name', exact: true }).inputValue()}`;
  await expect.poll(named).toContain(name.replace(/…$/, ''));
  await entry.locator('.cs-item-head').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(entry).toBeHidden();
}

for (const width of [601, 741, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: true });

    for (const c of CHARTS) {
      test(`Domain chart: ${c.name} reads at 16px and reveals each entry by keyboard and touch at ${width}px`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop-chromium', 'Chart widths run once on the desktop project');
        test.setTimeout(120_000);
        const dialog = await openDomain(page, c.tab, c.tab === 'skills' ? /^Skills/ : /^Enemies/);
        const savedAtStart = await savedSheetJson(page);
        await expect(dialog.locator('.cs-class-grid .cs-class-card, .cs-class-grid > *').first()).toBeVisible();
        const chart = dialog.getByRole('group', { name: c.name, exact: true });
        await chart.scrollIntoViewIfNeeded();
        await expect(chart).toBeVisible();
        const where = `${width}px ${c.name}`;
        await expectReadable(chart, where);

        const nodes = chart.getByRole('button');
        const labels = await nodes.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
        expect(labels.length, `${where} plotted entries`).toBeGreaterThan(2);
        // Filters keep the grid and chart in step: one portrait per card.
        expect(await dialog.locator('.cs-class-grid > *').count(), `${where} grid and chart agree`).toBe(labels.length);
        const parse = (l: string) => /^Open (.+), (.+)$/.exec(l)!;

        for (const [i, label] of labels.entries()) {
          const [, name, values] = parse(label);
          expect(values, `${where} ${name} carries both values`).toMatch(c.values);
          const node = nodes.nth(i);
          await node.focus();
          await expectCallout(chart, name!, c.values, `${where} keyboard ${name}`);
          await page.keyboard.press('Enter');
          await expectEntry(page, c.drawer, name!, `${where} Enter`);
        }

        // Touch: first tap reveals, second tap opens (sampled across the chart).
        for (const i of [0, Math.floor(labels.length / 2), labels.length - 1]) {
          const [, name] = parse(labels[i]!);
          await page.locator('.cs-fullscreen-head h2').click(); // clear focus and any callout
          await nodes.nth(i).tap();
          await expectCallout(chart, name!, c.values, `${where} tap ${name}`);
          await expect(page.getByRole('dialog', { name: c.drawer })).toBeHidden();
          await nodes.nth(i).tap();
          await expectEntry(page, c.drawer, name!, `${where} second tap`);
        }

        await page.locator('.cs-fullscreen-head h2').click();
        await page.mouse.move(0, 0);
        await expectReadable(chart, `${where} after round trips`);
        expect(await savedSheetJson(page), 'no edits saved').toBe(savedAtStart);
      });
    }

    test(`Domain chart: hover reveals a Skill's name and values at ${width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop-chromium', 'Chart widths run once on the desktop project');
      const dialog = await openDomain(page, 'skills', /^Skills/);
      const chart = dialog.getByRole('group', { name: 'Skills quadrant', exact: true });
      await chart.scrollIntoViewIfNeeded();
      const node = chart.getByRole('button').last();
      const [, name] = /^Open (.+), (.+)$/.exec((await node.getAttribute('aria-label'))!)!;
      await node.hover();
      await expectCallout(chart, name!, CHARTS[0].values, `${width}px hover`);
      await node.click();
      await expectEntry(page, 'skill details', name!, `${width}px click`);
    });
  });
}

for (const width of [320, 390]) {
  test(`Domain chart: phones keep the Skill and Enemy grids and hide the charts at ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone widths run once on the phone project');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/', { waitUntil: 'load' });
    await showHeader(page, true);
    const launcher = page.getByRole('button', { name: 'Open Character Sheet', exact: true });
    await expect(launcher).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);
    const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
    for (const [section, title] of [[/^Strongest skills/, /^Skills/], [/^Enemy/, /^Enemies/]] as const) {
      await launcher.click();
      await expect(overview).toBeVisible();
      await overview.getByRole('button', { name: section }).first().click();
      const dialog = page.getByRole('dialog', { name: title });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.cs-class-grid > *').first()).toBeVisible();
      const wraps = dialog.locator('.cs-quadrant-wrap');
      await expect(wraps).toHaveCount(1);
      expect(await wraps.evaluateAll((els) => els.filter((el) => (el as HTMLElement).checkVisibility()).length)).toBe(0);
      await dialog.getByRole('button', { name: /^Close/ }).click();
      await expect(dialog).toBeHidden();
    }
  });
}
