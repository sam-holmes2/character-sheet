import type { Locator, Page } from '@playwright/test';
import { FOUR_ELEMENTS } from '../../src/domain/periodActivity';
import { expect, savedSheetJson, test } from './fixtures';
import { showHeader } from './sections';

/** CS-142: Story Timeline event dots use the same four category colours as its legend. Fictional data only. */

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};

// All four categories, with Work and Interests repeated.
const FIXTURE = [
  { title: 'Moved to the river flat', lane: 'People', category: 'foundation', ago: 140 },
  { title: 'Started at the map shop', lane: 'Work / edu', category: 'work', ago: 120 },
  { title: 'Passed cartography exam', lane: 'Work / edu', category: 'work', ago: 60 },
  { title: 'First kite festival', lane: 'Hobbies', category: 'pursuits', ago: 100 },
  { title: 'Second kite festival', lane: 'Hobbies', category: 'pursuits', ago: 40 },
  { title: 'Read about stoicism', lane: 'Frameworks', category: 'air', ago: 80 },
] as const;
const LEGEND = ['Home & People', 'Work & Learning', 'Interests & Play', 'Reflection & Perspective'];

async function addEvent(page: Page, timeline: Locator, ev: (typeof FIXTURE)[number]) {
  await timeline.getByRole('button', { name: '+ Event', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'event details' });
  await editor.getByLabel('Event', { exact: true }).fill(ev.title);
  await editor.getByLabel('Date', { exact: true }).fill(daysAgo(ev.ago));
  await editor.getByRole('combobox', { name: 'Lane', exact: true }).selectOption(ev.lane, { timeout: 5000 });
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(() => savedSheetJson(page)).toContain(`"title":"${ev.title}"`);
}

const fillOf = (l: Locator) => l.evaluate((el) => getComputedStyle(el).fill);

test('timeline-legend: event dots match the categories of the same visible events and the legend', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await showHeader(page, Boolean(test.info().project.use.isMobile));
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: /^Story/ }).click();
  const story = page.getByRole('dialog', { name: /^Story/ });
  const timeline = story.locator('.cs-life-timeline');
  await expect(timeline).toBeVisible();

  for (const ev of FIXTURE) await addEvent(page, timeline, ev);
  await timeline.getByRole('button', { name: 'Year', exact: true }).click();

  // Legend: the four categories, each with its own swatch colour.
  const legend = timeline.getByRole('list', { name: 'Event categories' });
  await expect(legend.getByRole('listitem')).toHaveText(LEGEND);
  const legendFill = new Map<string, string>();
  for (const item of await legend.getByRole('listitem').all()) {
    legendFill.set((await item.getAttribute('data-category'))!, await fillOf(item.locator('circle')));
  }
  expect(new Set(legendFill.values()).size).toBe(4);

  // Every rendered event circle (not bars, not Felt points) has its own event's category colour.
  const svg = timeline.locator('svg.cs-life-svg');
  const dots = svg.locator('g.cs-life-event');
  const seen = new Map<string, { category: string; fill: string }>();
  const events: { category: string; title: string }[] = JSON.parse(await savedSheetJson(page)).story.timelineEvents;
  await expect(svg.locator('[data-title]')).toHaveCount(0);
  for (const dot of await dots.all()) {
    const index = await dot.getAttribute('data-event-index');
    expect(index).toMatch(/^\d+$/);
    const event = events[Number(index)];
    expect(event).toBeDefined();
    const category = (await dot.getAttribute('data-category'))!;
    expect(category).toBe(event.category);
    const fill = await fillOf(dot.locator('circle'));
    expect(fill, event.title).toBe(legendFill.get(event.category));
    seen.set(event.title, { category, fill });
  }
  for (const ev of FIXTURE) {
    expect(seen.get(ev.title), ev.title).toEqual({ category: ev.category, fill: legendFill.get(ev.category) });
  }
  const eventFills = new Set([...seen.values()].map((s) => s.fill));
  expect(eventFills.size).toBe(new Set([...seen.values()].map((s) => s.category)).size);
  expect(eventFills.size).toBeLessThanOrEqual(4);

  // Felt-series points keep the Check-in element colours (plus the legacy grey).
  const feltAllowed = new Set([...FOUR_ELEMENTS.map((e) => rgb(e.color)), rgb('#8a8070')]);
  const feltFills = await svg
    .locator('circle')
    .evaluateAll((els) =>
      els.filter((el) => !el.closest('.cs-life-event') && !el.classList.contains('cs-life-reflection')).map((el) => getComputedStyle(el).fill),
    );
  expect(feltFills.length).toBeGreaterThan(0);
  for (const fill of feltFills) expect(feltAllowed).toContain(fill);
});
