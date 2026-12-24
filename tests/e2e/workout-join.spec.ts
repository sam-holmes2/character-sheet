import { expect, expectHealthyLayout, test, savedSheetJson } from './fixtures';
import type { Page } from '@playwright/test';

/** CS-269: a workout cut in two, by a long break or by midnight, becomes one again. */
const openMove = async (page: Page) => {
  await expect(page.locator('.csm-bar:visible, .cs-hud-header:visible').first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('cs:open-workout')));
};
interface Log { id: string; startedAt: string; finishedAt?: string; note?: string; keptApart?: boolean; parts?: Log[]; entries: { name: string; reps?: string; done: boolean }[] }
const logsOf = async (page: Page): Promise<Log[]> => JSON.parse(await savedSheetJson(page)).workoutLog ?? [];
const reps = (l: Log | undefined, name: string) => l?.entries.find((e) => e.name === name)?.reps;

test('carries on past midnight after being closed, then joins a cut workout into one and can separate it', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-21T23:40:00') });
  await page.goto('/');
  await openMove(page);
  const pick = page.getByRole('dialog', { name: 'Pick a workout' });
  const session = page.getByRole('dialog', { name: 'Workout', exact: true });
  const before = await logsOf(page);
  await pick.getByRole('button', { name: /^Upper body/ }).click();
  await session.getByLabel('Reps for Chin-ups').fill('8, 7');
  await session.getByRole('button', { name: 'Tick Chin-ups' }).click();
  await session.getByLabel('Reps for Backpack rows').fill('1');

  // Closed halfway through a number, to do something else. The clock runs on past midnight.
  await session.getByRole('button', { name: 'Close, keep session open' }).click();
  await page.clock.fastForward('40:00');
  await openMove(page);
  await expect(session.getByLabel('Session time')).toHaveText(/^40:/);
  await expect(session.getByLabel('Reps for Backpack rows')).toHaveValue('1');
  expect(await logsOf(page)).toHaveLength(before.length + 1);

  // Left for hours, a new one is started and finished with only a note.
  await session.getByRole('button', { name: 'Close, keep session open' }).click();
  await page.clock.fastForward('07:00:00');
  await openMove(page);
  await expect(pick.getByRole('group', { name: 'Upper body, not finished' })).toContainText('2 exercises logged');
  await expect(pick.getByRole('button', { name: 'Carry on' })).toBeVisible();
  await expectHealthyLayout(page);
  await pick.getByRole('button', { name: /^Upper body/ }).click();
  await expect(session.getByRole('group', { name: 'Logged earlier' })).toBeVisible();
  await expectHealthyLayout(page);
  await session.getByRole('button', { name: 'Finish session' }).click();
  await session.locator('.cs-wo-dump').fill('Slept, then felt strong');
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect.poll(async () => (await logsOf(page)).at(-1)?.finishedAt).toBeTruthy();
  const halves = (await logsOf(page)).slice(before.length);
  expect(halves).toHaveLength(2);

  await page.reload();
  await openMove(page);
  const split = pick.getByRole('group', { name: 'Upper body, logged in 2 parts' });
  await split.getByRole('button', { name: 'Join into one' }).click();
  const join = page.getByRole('dialog', { name: 'Join workouts' });
  await expect(join.getByLabel('Reps for Chin-ups')).toHaveValue('8, 7');
  await expect(join.getByLabel('Brain dump')).toHaveValue('Slept, then felt strong');
  await expectHealthyLayout(page);
  await join.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await logsOf(page)).slice(before.length)).toEqual(halves);

  await split.getByRole('button', { name: 'Join into one' }).click();
  await join.getByLabel('Reps for Backpack rows').fill('10, 10');
  // Added by mistake, it goes again without losing the edit above.
  const missed = join.getByRole('group', { name: 'Did something you didn’t log?' }).getByRole('button').first();
  const name = (await missed.innerText()).replace('+ ', '');
  await missed.click();
  await expect(join.getByLabel(`Notes for ${name}`)).toBeVisible();
  await join.getByRole('button', { name: `Remove ${name}` }).click();
  await expect(join.getByLabel(`Notes for ${name}`)).toHaveCount(0);
  await join.getByRole('button', { name: 'Join into one workout' }).click();
  await expect(split).toBeHidden();
  await expect.poll(async () => (await logsOf(page)).length).toBe(before.length + 1);
  await page.reload();
  await openMove(page);
  const logs = await logsOf(page);
  const one = logs.at(-1);
  expect(logs.slice(0, before.length)).toEqual(before);
  expect([reps(one, 'Chin-ups'), reps(one, 'Backpack rows'), one?.note]).toEqual(['8, 7', '10, 10', 'Slept, then felt strong']);
  expect(one?.entries.find((e) => e.name === name)?.done).toBe(false);
  expect(one?.parts).toEqual(halves);
  // It moved the plan on once.
  await expect(pick.getByRole('button', { name: /^Legs.*Up next/ })).toBeVisible();

  await pick.getByRole('group', { name: 'Upper body, joined' }).getByRole('button', { name: 'See the originals' }).click();
  const originals = page.getByRole('dialog', { name: 'The original logs' });
  await expect(originals.getByText('Slept, then felt strong')).toBeVisible();
  await expectHealthyLayout(page);
  page.once('dialog', (d) => void d.accept());
  await originals.getByRole('button', { name: 'Separate them again' }).click();
  await expect.poll(async () => (await logsOf(page)).length).toBe(before.length + 2);
  const apart = (await logsOf(page)).slice(before.length);
  expect(apart.map((l) => reps(l, 'Chin-ups'))).toEqual(['8, 7', undefined]);
  expect(reps(apart.at(-1), 'Backpack rows')).toBe('10, 10');
  await expect(split).toBeHidden();
});
