import { expect, expectHealthyLayout, test, savedSheetJson } from './fixtures';
import type { Page } from '@playwright/test';

/** CS-168: Move offers mobility, flexibility and anything else, and every workout shares one finisher menu. */
const openMove = async (page: Page) => {
  await expect(page.locator('.csm-bar:visible, .cs-hud-header:visible').first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('cs:open-workout')));
};
const sheetOf = async (page: Page) => JSON.parse(await savedSheetJson(page));

test('Mobility, Flexibility and Misc are logged without counting as a workout', async ({ page }) => {
  await page.goto('/');
  await openMove(page);
  const pick = page.getByRole('dialog', { name: 'Pick a workout' });
  const next = await pick.locator('.is-next .cs-wo-pick-name').textContent();
  const before = (await sheetOf(page)).workoutLog?.length ?? 0;
  await expectHealthyLayout(page);

  await pick.getByRole('button', { name: /^Flexibility/ }).click();
  const session = page.getByRole('dialog', { name: 'Workout', exact: true });
  await expect(session.getByRole('heading', { name: 'Flexibility' })).toBeVisible();
  await expect(session.getByRole('heading', { name: /Finisher|Warm-up/ })).toHaveCount(0);
  await expectHealthyLayout(page);
  await session.getByRole('button', { name: /^Tick / }).first().click();
  await session.getByRole('button', { name: '+ Add exercise' }).click();
  await session.getByLabel('Exercise name').fill('Doorway lean');
  await session.getByRole('button', { name: 'Add', exact: true }).click();
  await session.getByRole('button', { name: 'Tick Doorway lean' }).click();
  await session.getByRole('button', { name: 'Finish session' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();

  await openMove(page);
  await expect(pick.getByRole('button', { name: /^Flexibility.*last done/ })).toBeVisible();
  await expect(pick.locator('.is-next .cs-wo-pick-name')).toHaveText(next!);
  await pick.getByRole('button', { name: /^Misc/ }).click();
  const misc = page.getByRole('dialog', { name: 'Misc' });
  await expect(misc.getByRole('button', { name: 'Save to log' })).toBeDisabled();
  await misc.getByLabel('What did you do?').fill('Hike up the hill');
  await expectHealthyLayout(page);
  // Half written, it is still there after a reload.
  await expect.poll(async () => (await sheetOf(page)).workoutLog.at(-1).note).toBe('Hike up the hill');
  await page.reload();
  await openMove(page);
  await expect(misc.getByLabel('What did you do?')).toHaveValue('Hike up the hill');
  await misc.getByRole('button', { name: 'Save to log' }).click();
  await expect.poll(async () => (await sheetOf(page)).workoutLog.at(-1).finishedAt).toBeTruthy();
  expect((await sheetOf(page)).workoutLog).toHaveLength(before + 2);
  await openMove(page);
  await expect(pick.locator('.is-next .cs-wo-pick-name')).toHaveText(next!);
});

test('a finisher added in one workout is in the next one too', async ({ page }) => {
  await page.goto('/');
  await openMove(page);
  const pick = page.getByRole('dialog', { name: 'Pick a workout' });
  const session = page.getByRole('dialog', { name: 'Workout', exact: true });
  const before = (await sheetOf(page)).workoutPlan.routines;
  await pick.getByRole('button', { name: /^Upper body/ }).click();
  const headings = session.locator('.cs-wo-section > .cs-wo-h');
  await expect(headings).toHaveCount(4);
  const finisher = session.locator('.cs-wo-section.is-finisher');
  await finisher.getByRole('button', { name: '+ Add exercise' }).click();
  await finisher.getByLabel('Exercise name').fill('Hill carry');
  await finisher.getByRole('button', { name: 'Add', exact: true }).click();
  await finisher.getByRole('button', { name: 'Tick Hill carry' }).click();
  await expectHealthyLayout(page);
  page.once('dialog', (d) => void d.accept());
  await session.getByRole('button', { name: 'Legs', exact: true }).click();
  await expect(finisher.getByRole('button', { name: 'Untick Hill carry' })).toBeVisible();
  await expect.poll(async () => (await sheetOf(page)).workoutPlan.finishers?.map((e: { name: string }) => e.name)).toEqual(['Hill carry']);
  expect((await sheetOf(page)).workoutPlan.routines).toEqual(before);
});
