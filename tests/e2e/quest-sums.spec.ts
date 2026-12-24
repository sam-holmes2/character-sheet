import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { importSheet } from './sections';

const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
const at = (days: number, hour = 23, minute = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d;
};
const iso = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const today = iso(at(0));
const tomorrow = iso(at(1));
const daily = { freq: 'daily', interval: 1, anchor: iso(at(-20)), text: 'every day' };
const base = { kind: 'regular', priority: 1, progress: 0, xpReward: 10, completedDates: [], recurrence: daily };
const fixture = {
  ...steve,
  name: 'Robin',
  activityMenus: [],
  workoutPlan: { workouts: [{ id: 'robin-home', name: 'Home pull', warmup: [], main: [{ key: 'robin-home:row', name: 'Table row' }], cooldown: [], updatedAt: '2026-12-01T10:00:00.000Z' }] },
  quests: [
    { ...base, id: 'robin-pills', title: 'Take the night pill', dueTime: '00:30', nextDue: tomorrow, completedDates: [today] },
    { ...base, id: 'robin-water', title: 'Water the ferns', nextDue: today },
    { ...base, id: 'robin-walk', title: 'Walk the dog', nextDue: tomorrow, completedDates: [iso(at(-3)), iso(at(-2)), iso(at(-1)), today] },
    ...steve.quests.filter((q: { id: string }) => q.id === 'gym').map((q: object) => ({ ...q, recurrence: daily, nextDue: today })),
  ],
};
const quest = async (page: Page, id: string) => JSON.parse(await savedSheetJson(page)).quests.find((q: { id: string }) => q.id === id);

async function setUp(page: Page, isMobile: boolean) {
  await page.clock.setSystemTime(at(0, 23, 10));
  page.on('dialog', (d) => d.accept());
  await page.goto('/', { waitUntil: 'load' });
  await importSheet(page, fixture, isMobile);
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
  await page.goto('/', { waitUntil: 'load' });
  if (isMobile) await page.locator('.csm-bar [data-tab="quests"]').click();
}

test('quest-sums: one due just after midnight, ticked the evening before, is done and moves on', async ({ page, isMobile }) => {
  await setUp(page, isMobile);
  const tick = page.getByRole('button', { name: /Take the night pill/ }).first();
  await expect(tick).toBeVisible();
  await page.getByRole('button', { name: 'Complete Take the night pill' }).first().click();
  await expect.poll(async () => (await quest(page, 'robin-pills')).completedDates).toEqual([today, tomorrow]);
  expect((await quest(page, 'robin-pills')).nextDue).toBe(iso(at(2)));
});

test('quest-sums: a repeating Quest ticked in the Quests window stays ticked, and a second tap takes it back', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the Quests window is on the computer');
  await setUp(page, isMobile);
  await page.getByRole('region', { name: 'Quests' }).getByRole('button', { name: /^!?\s*Quests/ }).click();
  const all = page.getByRole('dialog', { name: /^Quests/ });
  await all.getByRole('button', { name: 'Complete Water the ferns' }).click();
  await expect.poll(async () => (await quest(page, 'robin-water')).completedDates).toEqual([today]);
  await all.getByRole('button', { name: 'Unmark Water the ferns' }).click();
  await expect.poll(async () => (await quest(page, 'robin-water')).completedDates).toEqual([]);
  expect((await quest(page, 'robin-water')).nextDue).toBe(today);
});

test('quest-sums: closing a workout part way through changing an exercise keeps the change', async ({ page, isMobile }) => {
  await setUp(page, isMobile);
  await page.getByRole('button', { name: /Start/ }).first().click();
  await page.getByRole('dialog', { name: 'Pick a workout' }).getByRole('button', { name: /Home pull/ }).first().click();
  const workout = page.getByRole('dialog', { name: 'Workout', exact: true });
  await workout.getByRole('button', { name: 'Edit', exact: true }).click();
  const cue = workout.getByLabel(/^Form cue for/).first();
  await cue.fill('Slow on the way down');
  await page.keyboard.press('Escape');
  await expect(workout).toHaveCount(0);
  await expect.poll(() => savedSheetJson(page)).toContain('Slow on the way down');
});

test('quest-sums: clearing an old day from its history does not ask for that day again', async ({ page, isMobile }) => {
  test.skip(isMobile, 'one way in is enough: both open the same page');
  await setUp(page, isMobile);
  await page.getByRole('region', { name: 'Quests' }).getByRole('button', { name: /^!?\s*Quests/ }).click();
  await page.getByRole('dialog', { name: /^Quests/ }).getByRole('button', { name: 'Walk the dog', exact: true }).click();
  await page.getByRole('button', { name: 'History and other days' }).click();
  await page.getByLabel('Outcome date').fill(iso(at(-3)));
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect.poll(async () => (await quest(page, 'robin-walk')).completedDates).toEqual([iso(at(-2)), iso(at(-1)), today]);
  expect((await quest(page, 'robin-walk')).nextDue).toBe(tomorrow);
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByRole('region', { name: 'Quests' })).toBeVisible();
  expect(JSON.stringify((await quest(page, 'robin-walk')).completionStatus ?? {})).not.toContain('missed');
});
