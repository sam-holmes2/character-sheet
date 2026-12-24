import { expect, expectHealthyLayout, test, savedSheetJson } from './fixtures';
import type { Page } from '@playwright/test';

/** CS-51: a workout built from ticked equipment, and one written by hand, beside the workouts already there. */
const openMove = async (page: Page) => {
  // Heard only once the page is up.
  await expect(page.locator('.csm-bar:visible, .cs-hud-header:visible').first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('cs:open-workout')));
};
const sheetOf = async (page: Page) => JSON.parse(await savedSheetJson(page));

test('ticks equipment, swaps an exercise, does the workout, and leaves existing workouts alone', async ({ page, isMobile }) => {
  await page.goto('/');
  await openMove(page);
  const pick = page.getByRole('dialog', { name: 'Pick a workout' });
  await expect(pick.getByRole('button', { name: /^Upper body/ })).toBeVisible();
  await pick.getByRole('button', { name: /^Build me a workout/ }).click();
  await page.getByLabel('Dumbbells').check();
  await page.getByRole('button', { name: 'Build my workout' }).click();

  const editor = page.getByRole('dialog', { name: 'New workout' });
  await expect(editor.getByLabel('Name')).toHaveValue('Dumbbell workout');
  await expect(editor.getByText('Goblet squat', { exact: true })).toBeVisible();
  await expectHealthyLayout(page);
  await editor.getByRole('button', { name: /^Swap exercise: Goblet squat/ }).click();
  await expect(editor.getByText('Goblet squat', { exact: true })).toBeHidden();
  await editor.getByRole('button', { name: 'Save and start' }).click();

  const session = page.getByRole('dialog', { name: 'Workout', exact: true });
  await expect(session.getByRole('heading', { name: 'Dumbbell workout' })).toBeVisible();
  await session.getByLabel('Reps for Dumbbell floor press').fill('10, 9');
  await session.getByRole('button', { name: 'Tick Dumbbell floor press' }).click();
  await session.getByRole('button', { name: 'Finish session' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  // Said as a finished Quest is: Steve's strength Quest is worth 20 XP.
  if (isMobile) {
    await expect(page.locator('.csm-toast')).toContainText('Done: Dumbbell workout');
    await expect(page.locator('.csm-toast .csm-won')).toHaveText('+20 XP');
  } else {
    await expect(page.locator('.cs-notice-rail')).toContainText('Completed "Dumbbell workout" (+20 XP)');
  }

  await expect.poll(async () => (await sheetOf(page)).workoutLog?.at(-1)?.finishedAt).toBeTruthy();
  const sheet = await sheetOf(page);
  expect(sheet.workoutLog.at(-1)).toMatchObject({ workoutName: 'Dumbbell workout' });
  const paid = async () => (await sheetOf(page)).xpLog.filter((x: { sourceId: string; date: string }) => x.sourceId === 'gym' && x.date === sheet.workoutLog.at(-1).date);
  expect(await paid()).toHaveLength(1);
  expect(sheet.workoutPlan.routines.pull.map((e: { name: string }) => e.name)).toEqual(['Chin-ups', 'Backpack rows']);
  await openMove(page);
  await expect(pick.getByRole('button', { name: /^Dumbbell workout.*last done/ })).toBeVisible();

  // A second go the same day still counts as done, and pays nothing more.
  await pick.getByRole('button', { name: /^Dumbbell workout/ }).click();
  await session.getByRole('button', { name: 'Tick Dumbbell floor press' }).click();
  await session.getByRole('button', { name: 'Finish session' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.locator(isMobile ? '.csm-toast' : '.cs-notice-rail')).toContainText('Dumbbell workout');
  await expect(page.locator(isMobile ? '.csm-toast' : '.cs-notice-rail')).not.toContainText('XP');
  await expect.poll(async () => (await sheetOf(page)).workoutLog.filter((s: { workoutName?: string; finishedAt?: string }) => s.workoutName === 'Dumbbell workout' && s.finishedAt).length).toBe(2);
  expect(await paid()).toHaveLength(1);
});

test('leaves out what leans on a sore part, and says so when nothing is left', async ({ page }) => {
  await page.goto('/');
  await openMove(page);
  await page.getByRole('button', { name: /^Build me a workout/ }).click();
  await page.getByLabel('Dumbbells').check();
  await expect(page.getByRole('group', { name: 'Anything sore?' })).toBeVisible();
  const parts = ['Knee', 'Hip', 'Ankle or foot', 'Back', 'Neck', 'Shoulder', 'Elbow', 'Wrist or hand', 'Ribs or stomach'];
  for (const p of parts) await page.getByLabel(p, { exact: true }).check();
  const build = page.getByRole('button', { name: 'Build my workout' });
  await expect(page.getByText('I have no exercises that avoid all of those.')).toBeVisible();
  await expect(build).toBeDisabled();
  await expectHealthyLayout(page);
  for (const p of parts.slice(1)) await page.getByLabel(p, { exact: true }).uncheck();
  await build.click();
  const editor = page.getByRole('dialog', { name: 'New workout' });
  await expect(editor.getByText('Dumbbell floor press', { exact: true })).toBeVisible();
  await expect(editor.getByText('Goblet squat', { exact: true })).toBeHidden();
});

test('asks only for what an exercise needs, and says what the time earned', async ({ page, isMobile }) => {
  await page.clock.install({ time: new Date('2026-12-23T10:00:00') });
  await page.goto('/');
  await openMove(page);
  await page.getByRole('button', { name: /^Build me a workout/ }).click();
  await page.getByLabel('Dumbbells').check();
  await page.getByRole('button', { name: 'Build my workout' }).click();
  await page.getByRole('button', { name: 'Save and start' }).click();

  const session = page.getByRole('dialog', { name: 'Workout', exact: true });
  await expect(session.getByRole('textbox', { name: / for March on the spot$/ })).toHaveCount(0);
  await expect(session.getByRole('textbox', { name: 'Weight for Goblet squat' })).toBeVisible();
  await expect(session.getByRole('textbox', { name: 'Reps for Goblet squat' })).toBeVisible();
  await expect(session.getByRole('textbox', { name: 'Notes for Goblet squat' })).toHaveCount(0);
  await expectHealthyLayout(page);

  const more = session.getByRole('button', { name: 'Add details for March on the spot' });
  expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await more.click();
  const note = session.getByRole('textbox', { name: 'Notes for March on the spot' });
  await expect(note).toBeFocused();
  await expect(session.getByRole('textbox', { name: 'Minutes for March on the spot' })).toBeVisible();
  await note.fill('Easy');
  await note.fill('');
  await expect(note).toBeVisible();
  await note.fill('Easy');
  if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
  await expectHealthyLayout(page);

  await page.clock.fastForward('30:00');
  await session.getByRole('button', { name: 'Tick March on the spot' }).click();
  await session.getByRole('button', { name: 'Finish session' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.locator(isMobile ? '.csm-toast' : '.cs-notice-rail')).toContainText('+10 XP');
  await expect.poll(async () => (await sheetOf(page)).workoutLog.at(-1).entries.find((e: { name: string }) => e.name === 'March on the spot').note).toBe('Easy');
});

test('writes a workout by hand, warns before losing it, and changes it later', async ({ page }) => {
  await page.goto('/');
  await openMove(page);
  const pick = page.getByRole('dialog', { name: 'Pick a workout' });
  await pick.getByRole('button', { name: /^Make my own/ }).click();
  const editor = page.getByRole('dialog', { name: 'New workout' });
  await expect(editor.getByRole('button', { name: 'Save for later' })).toBeDisabled();
  await editor.getByLabel('Name').fill('Garden legs');
  page.once('dialog', (d) => void d.dismiss());
  await page.keyboard.press('Escape');
  await expect(editor.getByLabel('Name')).toHaveValue('Garden legs');
  await editor.getByRole('region', { name: 'Workout' }).getByRole('button', { name: '+ Add exercise' }).click();
  await editor.getByLabel('Exercise name').fill('Hill sprint');
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await editor.getByRole('button', { name: 'Edit details: Hill sprint' }).click();
  await editor.getByLabel('Sets and reps').fill('5 times up');
  await editor.getByRole('button', { name: 'Save for later' }).click();

  await pick.getByRole('button', { name: 'Edit Garden legs' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit workout' });
  await expect(edit.getByText('5 times up')).toBeVisible();
  await expectHealthyLayout(page);
  page.once('dialog', (d) => void d.accept());
  await edit.getByRole('button', { name: 'Remove workout' }).click();
  await expect(pick.getByRole('button', { name: /^Garden legs/ })).toBeHidden();
});

test('renames, reorders and removes the workouts already there, keeping their exercises and history', async ({ page }) => {
  await page.goto('/');
  await openMove(page);
  const before = await sheetOf(page);
  const pick = page.getByRole('dialog', { name: 'Pick a workout' });
  await pick.getByRole('button', { name: 'Edit Upper body' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit workout' });
  await expect(edit.getByText('Changes here also apply to Legs.').first()).toBeVisible();
  await edit.getByLabel('Name', { exact: true }).fill('Garden arms');
  await edit.getByRole('button', { name: 'Save for later' }).click();

  await pick.getByRole('button', { name: 'Change order' }).click();
  await pick.getByRole('button', { name: 'Move Legs earlier' }).click();
  await expect(pick.getByRole('button', { name: 'Move Legs earlier' })).toBeDisabled();
  await expectHealthyLayout(page);
  await pick.getByRole('button', { name: 'Done', exact: true }).click();
  await expect.poll(async () => (await sheetOf(page)).workoutPlan.order).toEqual(['push', 'pull']);

  for (const name of ['Garden arms', 'Legs']) {
    await pick.getByRole('button', { name: `Edit ${name}` }).click();
    page.once('dialog', (d) => void d.accept());
    await edit.getByRole('button', { name: 'Remove workout' }).click();
    await expect(pick.getByRole('button', { name: `Edit ${name}` })).toBeHidden();
  }
  await expect(pick.getByRole('button', { name: /^Build me a workout/ })).toBeVisible();
  await expect(pick.getByRole('button', { name: /^Make my own/ })).toBeVisible();
  await expect(pick.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  await expect.poll(async () => (await sheetOf(page)).workoutPlan.removedDays).toEqual(['pull', 'push']);
  const after = await sheetOf(page);
  expect(after.workoutPlan.routines).toEqual(before.workoutPlan.routines);
  expect(after.workoutLog).toEqual(before.workoutLog);
});

test('builds from a typed list, says what it cannot use, and needs nothing else', async ({ page }) => {
  await page.goto('/');
  await openMove(page);
  await page.getByRole('button', { name: /^Build me a workout/ }).click();
  const list = page.getByLabel('List it, or tick it below');
  await list.fill('An old rucksack, a chair and a trampoline');
  await expect(page.getByLabel('Backpack to fill')).toBeChecked();
  await expect(page.getByLabel('Steady chair')).toBeChecked();
  await expect(page.getByLabel('Dumbbells')).not.toBeChecked();
  await expect(page.getByText('I have no exercises for trampoline, so I’ll leave that out.')).toBeVisible();
  await expectHealthyLayout(page);
  await list.fill('My home gym');
  await expect(page.getByLabel('Full gym')).not.toBeChecked();
  await expect(page.getByText(/What’s in your gym/)).toBeVisible();
  await list.fill('An old rucksack');
  await expect(page.getByLabel('Steady chair')).not.toBeChecked();
  await page.getByRole('button', { name: 'Build my workout' }).click();
  const editor = page.getByRole('dialog', { name: 'New workout' });
  await expect(editor.getByLabel('Name')).toHaveValue('Backpack workout');
  for (const name of ['Backpack squat', 'Backpack row']) await expect(editor.getByText(name, { exact: true })).toBeVisible();
  await expect(editor.getByText(/dumbbell|kettlebell/i)).toHaveCount(0);
  await expectHealthyLayout(page);
  await editor.getByRole('button', { name: 'Save and start' }).click();
  await expect(page.getByRole('dialog', { name: 'Workout', exact: true }).getByRole('button', { name: 'Tick Backpack row' })).toBeVisible();
});
