import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { showHeader } from './sections';

/**
 * CS-433: the Story timeline reads at 16px on Steve's demo sheet. At 320 and 390 (phone project) and
 * 601, 741 and 1440 (desktop project), in the initial view, after a drag pan and after a wheel zoom:
 * every SVG label is at least 16px on screen, sits whole inside the visible chart, and overlaps no
 * other label; lane names fit inside their lanes; edge tick labels are whole or absent. Event and
 * reflection positions stay a single linear map of their dates, pan moves every mark by the drag
 * distance, zoom scales them about one anchor, and Sensitive still blurs the People and Getting help
 * marks. Overlap means two label boxes intersecting by over one pixel on both axes (CS-430 method).
 * Fictional Steve only; nothing is saved.
 */
const ACTION = 8_000;
const FLOOR = 16;
const TICK_TEXT = /^(\d{4}|[A-Z][a-z]{2}( \d{4})?|\d{1,2} [A-Z][a-z]{2}|[A-Z][a-z]{2} \d{1,2})$/;

type Box = { left: number; right: number; top: number; bottom: number };
type Label = Box & { text: string; cls: string; px: number; lane: Box | null };
/** `day` is the mark's date in days, offset to the point drawn (event dots sit mid-day, bars at their start). */
type Mark = { id: string; date: string; day: number; cx: number; cy: number };
type Snapshot = { labels: Label[]; svg: Box; plot: Box; marks: Mark[]; reflections: Mark[]; span: string };

async function snapshot(timeline: Locator): Promise<Snapshot> {
  const span = (await timeline.locator('.cs-life-span').textContent()) ?? '';
  const data = await timeline.locator('svg.cs-life-svg').evaluate((svg) => {
    const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const wrap = svg.closest('.cs-life-timeline')!.getBoundingClientRect();
    const own = svg.getBoundingClientRect();
    // What a reader can see: the SVG as cropped by its panel.
    const visible = { left: Math.max(own.left, wrap.left), right: Math.min(own.right, wrap.right), top: own.top, bottom: own.bottom };
    // A rect in defs has no rendered bounds. Map its geometry through the visible SVG.
    const clip = svg.querySelector<SVGRectElement>('#cs-life-plot rect')!;
    const matrix = (svg as SVGSVGElement).getScreenCTM()!;
    const left = clip.x.baseVal.value;
    const width = clip.width.baseVal.value;
    if (!(width > 0)) throw new Error('Empty timeline plot');
    const plot = box(new DOMRect(matrix.e + left * matrix.a, own.top, width * matrix.a, own.height));
    const labels = [...svg.querySelectorAll('text')].map((el) => {
      const r = el.getBoundingClientRect();
      const laneRect = el.classList.contains('cs-life-lane-label') ? el.parentElement?.querySelector(':scope > rect.cs-life-lane') : null;
      const scale = Math.abs((el as SVGGraphicsElement).getScreenCTM()?.d ?? 1);
      return {
        ...box(r),
        text: (el.textContent ?? '').trim(),
        cls: el.getAttribute('class') ?? '',
        px: parseFloat(getComputedStyle(el).fontSize) * scale,
        lane: laneRect ? box(laneRect.getBoundingClientRect()) : null,
      };
    });
    const day = (el: Element, offset: number) => Date.parse(`${el.getAttribute('data-date')}T00:00:00Z`) / 86_400_000 + offset;
    const centre = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2 };
    };
    const events = [...svg.querySelectorAll('g.cs-life-event')].map((g) => ({
      id: g.getAttribute('data-id') ?? '',
      date: g.getAttribute('data-date') ?? '',
      day: day(g, 0.5),
      ...centre(g.querySelector('circle')!),
    }));
    // A bar's left edge is its start date, unless the gutter crops it.
    const bars = [...svg.querySelectorAll('g.cs-life-period')].flatMap((g) => {
      const r = g.querySelector('rect')!.getBoundingClientRect();
      if (r.left <= plot.left + 0.5) return [];
      return [{ id: g.getAttribute('data-id') ?? '', date: g.getAttribute('data-date') ?? '', day: day(g, 0), cx: r.left, cy: (r.top + r.bottom) / 2 }];
    });
    const reflections = [...svg.querySelectorAll('circle.cs-life-reflection')].map((c, i) => ({
      id: String(i),
      date: c.getAttribute('data-date') ?? '',
      day: day(c, 0.5),
      ...centre(c),
    }));
    return { labels, svg: visible, plot, marks: [...events, ...bars], reflections };
  });
  return { ...data, span };
}

const overlap = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
const inPlot = (m: Mark, s: Snapshot) => m.cx >= s.plot.left && m.cx <= s.svg.right;

/** Least-squares line y = a + b x and its worst residual. */
function fit(points: [number, number][]) {
  const n = points.length;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  const b = points.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / points.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  const a = my - b * mx;
  return { a, b, worst: Math.max(...points.map(([px, py]) => Math.abs(a + b * px - py))) };
}

function checkReading(s: Snapshot, where: string) {
  expect(s.labels.length, `${where}: labels rendered`).toBeGreaterThan(0);
  for (const l of s.labels) {
    const name = `${where}: ${l.cls} "${l.text}"`;
    expect.soft(l.px, `${name} size`).toBeGreaterThanOrEqual(FLOOR - 0.01);
    // Whole on screen: nothing cut by the panel or the SVG edge.
    expect.soft(l.left, `${name} left edge`).toBeGreaterThanOrEqual(s.svg.left - 0.5);
    expect.soft(l.right, `${name} right edge`).toBeLessThanOrEqual(s.svg.right + 0.5);
    if (l.lane) {
      expect.soft(l.top, `${name} inside its lane`).toBeGreaterThanOrEqual(l.lane.top - 0.5);
      expect.soft(l.bottom, `${name} inside its lane`).toBeLessThanOrEqual(l.lane.bottom + 0.5);
    }
  }
  const ticks = s.labels.filter((l) => l.cls.split(' ').includes('cs-life-tick') && !l.cls.includes('cs-life-now'));
  expect(ticks.length, `${where}: at least one date tick`).toBeGreaterThan(0);
  for (const t of ticks) {
    expect.soft(t.text, `${where}: tick text is a whole date`).toMatch(TICK_TEXT);
    // Edge ticks: whole inside the plot (not under the lane names) or not drawn at all.
    expect.soft(t.left, `${where}: tick "${t.text}" starts inside the plot`).toBeGreaterThanOrEqual(s.plot.left - 0.5);
  }
  const clashes: string[] = [];
  for (let i = 0; i < s.labels.length; i++)
    for (let j = i + 1; j < s.labels.length; j++)
      if (overlap(s.labels[i], s.labels[j])) clashes.push(`"${s.labels[i].text}" x "${s.labels[j].text}"`);
  expect.soft(clashes, `${where}: label collisions`).toEqual([]);
}

/** Event dots, Period bars and reflections share one linear date-to-x map; reflections sit in their own row. */
function checkPositions(s: Snapshot, where: string) {
  const marks = s.marks.filter((m) => m.date && inPlot(m, s));
  expect(new Set(marks.map((m) => m.date)).size, `${where}: dated marks in view`).toBeGreaterThanOrEqual(2);
  const line = fit(marks.map((m) => [m.day, m.cx]));
  expect(line.b, `${where}: later marks sit further right`).toBeGreaterThan(0);
  expect(line.worst, `${where}: mark x follows its date`).toBeLessThan(1.5);
  const shown = s.reflections.filter((r) => inPlot(r, s));
  for (const r of shown) expect.soft(Math.abs(line.a + line.b * r.day - r.cx), `${where}: reflection ${r.date} x`).toBeLessThan(1.5);
  expect(new Set(s.reflections.map((r) => Math.round(r.cy))).size, `${where}: reflections share one row`).toBeLessThanOrEqual(1);
  // Reflection targets stay clear of every label.
  for (const r of shown) {
    const target = { left: r.cx - 3.5, right: r.cx + 3.5, top: r.cy - 3.5, bottom: r.cy + 3.5 };
    expect.soft(s.labels.filter((l) => overlap(l, target)).map((l) => l.text), `${where}: reflection ${r.date} covered`).toEqual([]);
  }
}

/** Marks visible in both snapshots, as [before, after] x pairs. */
function pairs(a: Snapshot, b: Snapshot): [number, number][] {
  const out: [number, number][] = [];
  for (const kind of ['marks', 'reflections'] as const) {
    const after = new Map(b[kind].filter((m) => inPlot(m, b)).map((m) => [m.id, m.cx]));
    for (const m of a[kind]) if (inPlot(m, a) && after.has(m.id)) out.push([m.cx, after.get(m.id)!]);
  }
  return out;
}

async function openStory(page: Page, phone: boolean) {
  await page.goto('/?demo=steve', { waitUntil: 'load', timeout: ACTION });
  await showHeader(page, phone);
  const open = page.getByRole('button', { name: 'Open Character Sheet', exact: true });
  await expect(open).toBeVisible({ timeout: ACTION });
  await page.evaluate(() => document.fonts.ready);
  await open.click({ timeout: ACTION });
  const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
  await expect(overview).toBeVisible({ timeout: ACTION });
  await overview.getByRole('button', { name: /^Story/ }).click({ timeout: ACTION, noWaitAfter: true });
  const timeline = page.getByRole('dialog', { name: /^Story/ }).locator('.cs-life-timeline');
  await expect(timeline.locator('svg.cs-life-svg')).toBeVisible({ timeout: ACTION });
  await expect(timeline.locator('g.cs-life-period').first()).toBeAttached({ timeout: ACTION });
  return timeline;
}

test.describe('Story timeline reading', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Story timeline reading: 16px labels, whole edge years, intact marks and no collisions across view, pan and zoom', async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [601, 741, 1440];
    const height = phone ? 839 : 900;
    const log: string[] = [];
    // Each width starts from the default view, not one a previous width panned to.
    await page.addInitScript(() => localStorage.removeItem('cs-story-timeline-view'));

    for (const width of widths) {
      await page.setViewportSize({ width, height });
      const timeline = await openStory(page, phone);
      const svg = timeline.locator('svg.cs-life-svg');
      const feltBand = svg.locator('rect.cs-life-lane.is-felt');
      // Drags and wheels go over the Felt band, where nothing opens an editor.
      const feltY = async () => {
        await feltBand.scrollIntoViewIfNeeded({ timeout: ACTION });
        const b = await feltBand.boundingBox({ timeout: ACTION });
        expect(b, `${width}px: Felt band on screen`).not.toBeNull();
        return b!.y + b!.height / 2;
      };
      // Hovering the chart swaps the range for a date, so read the range with the pointer outside it.
      const leave = () => page.mouse.move(1, 1);
      let y = await feltY();
      await leave();

      const initial = await snapshot(timeline);
      checkReading(initial, `${width}px initial`);
      checkPositions(initial, `${width}px initial`);

      // Sensitive still blurs People and Getting help marks at the new sizes.
      await page.evaluate(() => {
        localStorage.setItem('cs-sensitive-hidden', '1');
        window.dispatchEvent(new Event('cs-sensitive-change'));
      });
      await expect(page.locator('body')).toHaveClass(/cs-sensitive-on/, { timeout: ACTION });
      const sensitive = svg.locator('[data-sensitive]');
      const sensitiveCount = await sensitive.count();
      expect(sensitiveCount, `${width}px: People marks are tagged sensitive`).toBeGreaterThan(0);
      await expect(svg.locator('[data-sensitive]:not(.cs-redacted)')).toHaveCount(0, { timeout: ACTION });
      for (const el of await sensitive.all()) expect(await el.evaluate((e) => getComputedStyle(e).filter)).toContain('blur');
      await page.evaluate(() => {
        localStorage.setItem('cs-sensitive-hidden', '0');
        window.dispatchEvent(new Event('cs-sensitive-change'));
      });
      await expect(page.locator('body')).not.toHaveClass(/cs-sensitive-on/, { timeout: ACTION });

      // Pan: drag left, so every mark moves by the drag distance.
      const plotW = initial.plot.right - initial.plot.left;
      const dx = -Math.round(Math.min(120, plotW * 0.35));
      const startX = initial.plot.left + plotW * 0.7;
      await page.mouse.move(startX, y);
      await page.mouse.down();
      await page.mouse.move(startX + dx, y, { steps: 8 });
      await page.mouse.up();
      await leave();
      await expect(page.getByRole('dialog', { name: /^(event|period) details$/ })).toHaveCount(0);
      await expect(timeline.locator('.cs-life-span')).not.toHaveText(initial.span, { timeout: ACTION });
      const panned = await snapshot(timeline);
      checkReading(panned, `${width}px pan`);
      checkPositions(panned, `${width}px pan`);
      const moved = pairs(initial, panned);
      expect(moved.length, `${width}px pan: marks visible before and after`).toBeGreaterThan(0);
      for (const [before, after] of moved) expect.soft(after - before, `${width}px pan shift`).toBeCloseTo(dx, 0);

      // Zoom: wheel in about the plot centre; marks scale about that point.
      y = await feltY();
      await leave();
      const beforeZoom = await snapshot(timeline);
      await page.mouse.move(beforeZoom.plot.left + plotW / 2, y);
      await page.mouse.wheel(0, -300);
      await leave();
      await expect(timeline.locator('.cs-life-span')).not.toHaveText(beforeZoom.span, { timeout: ACTION });
      const zoomed = await snapshot(timeline);
      checkReading(zoomed, `${width}px zoom`);
      checkPositions(zoomed, `${width}px zoom`);
      const scaled = pairs(beforeZoom, zoomed);
      expect(scaled.length, `${width}px zoom: marks visible before and after`).toBeGreaterThanOrEqual(2);
      const z = fit(scaled);
      expect(z.b, `${width}px zoom factor`).toBeGreaterThan(1.05);
      expect(z.worst, `${width}px zoom keeps marks on one scale`).toBeLessThan(1.5);

      const tickText = (s: Snapshot) => s.labels.filter((l) => l.cls === 'cs-life-tick').map((l) => l.text).join(' ');
      log.push(
        `${width}px: min ${Math.min(...[initial, panned, zoomed].flatMap((s) => s.labels.map((l) => l.px))).toFixed(2)}px, ` +
          `labels ${initial.labels.length}/${panned.labels.length}/${zoomed.labels.length}, sensitive ${sensitiveCount}, ` +
          `pan pairs ${moved.length}, zoom pairs ${scaled.length}; ticks [${tickText(initial)}] [${tickText(panned)}] [${tickText(zoomed)}]`,
      );
      await testInfo.attach(`CS-433 ${width}px`, { body: await svg.screenshot({ timeout: ACTION }), contentType: 'image/png' });
    }
    await testInfo.attach('story-timeline-reading', { body: log.join('\n'), contentType: 'text/plain' });
  });
});
