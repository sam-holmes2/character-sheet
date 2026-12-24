import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { importSheet } from './sections';

/**
 * CS-506: the dashboard carries no due row. On a fictional copy of Steve with Check-in due, one overdue Quest,
 * one current Quest and one missed Quest, no width from 320 to 1440 shows the paired "Check-in due" and
 * "N Quests overdue" buttons, a due count or the space they reserved. Check-in and the overdue Quest still open
 * by keyboard and by touch from their usual places. The fixture clock is 10:00 today (fixtures.ts).
 */
const iso = (offsetDays: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const OVERDUE = 'Return the Fictional Library Books';
const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
const { lastCheckInAt: _drop, ...due } = steve;
const fixtureSheet = {
  ...due,
  name: 'Robin',
  quests: [
    { id: 'robin-overdue', kind: 'side', title: OVERDUE, priority: 1, progress: 0, xpReward: 20, completedDates: [], dueDate: iso(-1) },
    { id: 'robin-current', kind: 'regular', title: 'Water the Fictional Ferns', priority: 2, progress: 0, xpReward: 10, dueTime: '11:00', completedDates: [], daysOfWeek: [0, 1, 2, 3, 4, 5, 6] },
    { id: 'robin-missed', kind: 'regular', title: 'Feed the Imaginary Cat', priority: 3, progress: 0, xpReward: 10, dueTime: '08:00', completedDates: [], daysOfWeek: [0, 1, 2, 3, 4, 5, 6], completionStatus: { [iso(0)]: 'missed' } },
    ...steve.quests,
  ],
};

async function importFixture(page: Page) {
  await page.goto('/');
  page.on('dialog', (dialog) => dialog.accept());
  await importSheet(page, fixtureSheet, page.viewportSize()!.width <= 600);
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
}

async function activate(control: Locator, how: 'key' | 'touch' | 'click') {
  await control.scrollIntoViewIfNeeded();
  if (how === 'key') {
    await control.focus();
    await control.press('Enter');
  } else if (how === 'touch') await control.tap();
  else await control.click();
}

async function expectNoDueRow(page: Page, where: string) {
  await expect(page.locator('.cs-due-actions'), `${where}: due row`).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Due now' }), `${where}: due group`).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^\d+ Quests? overdue$/ }), `${where}: overdue count`).toHaveCount(0);
  // The header timer may say it is due; nothing below the header repeats it.
  const body = page.locator('main > :not(.cs-hud-header):not(.csm-header)');
  await expect(body.getByText(/^Check-in due$/), `${where}: due banner`).toHaveCount(0);
  // No reserved gap: the workbench follows the desktop header directly.
  const gap = await page.evaluate(() => {
    const head = document.querySelector('.cs-hud-header');
    return head ? head.nextElementSibling?.className ?? '' : 'phone';
  });
  expect(gap, `${where}: element after header`).not.toMatch(/due/);
}

test.describe('Dashboard due (CS-506)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Dashboard due: no due row, count or gap at any width; Check-in and the overdue Quest open by keyboard and touch', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [601, 741, 920, 1440];
    await importFixture(page);

    for (const width of widths) {
      await page.setViewportSize({ width, height: phone ? 839 : 900 });
      for (const how of phone ? (['touch', 'key'] as const) : (['click', 'key'] as const)) {
        const where = `${width}px ${how}`;
        await page.goto('/');
        await expect(page.locator(phone ? '.csm-bar' : '.cs-hud-header')).toBeVisible();
        await expectNoDueRow(page, where);

        // Check-in opens from its usual place.
        if (phone) {
          const readings = page.getByRole('button', { name: 'Open Check-in', exact: true });
          await expect(readings.locator('.csf-element'), `${where}: four readings`).toHaveCount(4);
          await activate(readings, how);
          await expect(page.locator('.csm-checkin-page').getByRole('slider')).toHaveCount(4);
        } else {
          await activate(page.locator('.cs-hud-header').getByRole('button', { name: 'Check-in due' }), how);
          await expect(page.locator('.cs-modal-checkin').getByRole('slider')).toHaveCount(4);
        }
        await page.goto('/');

        // The overdue Quest opens its detail.
        if (phone) await page.locator('.csm-bar [data-tab="quests"]').click();
        const quest = phone
          ? page.getByRole('button', { name: `Open ${OVERDUE}`, exact: true })
          : page.getByRole('region', { name: 'Quests' }).getByRole('button', { name: OVERDUE, exact: true }).first();
        await activate(quest, how);
        await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Title' }), `${where}: quest detail`).toHaveValue(OVERDUE);
      }
    }
  });
});
