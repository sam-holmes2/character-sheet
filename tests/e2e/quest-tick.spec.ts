import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { importSheet, showHeader } from './sections';

/**
 * CS-53: one tap ticks a Quest and CS infers On time or Late. On a fictional copy of Steve, Rest is chosen
 * at 22:28 through the mode picker; at 22:35 one tap on the 22:30 wind-down records on time, and one tap
 * on a 22:00 Quest with no matching signal records late. Hold, right-click or the context-menu key opens
 * On time, Late and Didn't do. Runs at 390 (phone) and 1440 (desktop).
 */
const day = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
const daily = (anchor: string) => ({ freq: 'daily', interval: 1, anchor, text: 'every day' });
const fixture = (today: string) => ({
  ...steve,
  name: 'Robin',
  // Steve's evening windows pop the Activity menu up on their own; keep them quiet for this run.
  activityMenus: (steve.activityMenus ?? []).map((m: object) => ({ ...m, autoPopup: false })),
  quests: [
    // The workout comes round every second day, so it is set to start today.
    ...steve.quests.map((q: { id: string }) => (q.id === 'gym' ? { ...q, recurrence: daily(today), nextDue: today } : q)),
    { id: 'robin-wind-down', kind: 'regular', title: 'Wind down', priority: 1, progress: 0, xpReward: 15, dueTime: '22:30', completedDates: [], recurrence: daily(today), nextDue: today },
    { id: 'robin-plan', kind: 'regular', title: 'Plan tomorrow', priority: 1, progress: 0, xpReward: 10, dueTime: '22:00', completedDates: [], recurrence: daily(today), nextDue: today },
    { id: 'robin-stretch', kind: 'regular', title: 'Stretch before bed', priority: 1, progress: 0, xpReward: 10, dueTime: '23:30', completedDates: [], recurrence: daily(today), nextDue: today },
  ],
});

const at = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h!, m!, 0, 0);
  return d;
};

async function outcome(page: Page, id: string): Promise<string | undefined> {
  const sheet = JSON.parse(await savedSheetJson(page)) as { quests: { id: string; completionStatus?: Record<string, string> }[] };
  return sheet.quests.find((q) => q.id === id)?.completionStatus?.[day()];
}

async function setUp(page: Page) {
  await page.clock.setSystemTime(at('22:28'));
  await page.goto('/', { waitUntil: 'load' });
  page.on('dialog', (d) => d.accept());
  await importSheet(page, fixture(day()), page.viewportSize()!.width <= 600);
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
  await page.goto('/', { waitUntil: 'load' });
  await showHeader(page, page.viewportSize()!.width <= 600);
  // 22:28: the player picks Rest in the mode picker.
  await page.getByRole('button', { name: /^(Current mode|What now|Current activity)/ }).first().click();
  await page.getByRole('button', { name: /^Rest\b/ }).first().click();
  // Choosing a mode may leave the Activity menu open; close it before reading the header.
  const menu = page.getByRole('dialog', { name: 'Activity' });
  if (await menu.isVisible()) await menu.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: /Current mode: Rest/ }).first()).toBeVisible();
  await expect.poll(async () => (await savedSheetJson(page)).includes('"mode":"Rest"')).toBe(true);
  await page.clock.setSystemTime(at('22:35'));
}

test.describe('1440px', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Quest tick: one tap records on time after Rest began, late without a signal, and hold or right-click gives the others', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Runs once on the desktop project');
    test.setTimeout(60_000);
    await setUp(page);
    const board = page.getByRole('region', { name: 'Quests' });
    const more = board.getByRole('button', { name: /^Show \d+ more/ }).first();
    if (await more.isVisible()) await more.click();
    const windDown = board.getByRole('button', { name: /^Tick Wind down/ });
    // One tick per row: the three outcome buttons are gone.
    await expect(board.getByRole('button', { name: 'On time', exact: true })).toHaveCount(0);
    await expect(board.getByRole('button', { name: "Didn't do", exact: true })).toHaveCount(0);

    // CS-558: a Quest not done shows no tick.
    await expect(windDown).not.toContainText('✓');
    await expect(board.getByRole('button', { name: /^Done: / }).first()).not.toContainText('✓');
    // CS-552: a ticked Quest stays where it was, and can be unticked there.
    const ticks = board.locator('.cs-quest-col').first().getByRole('button', { name: /^(Tick|Untick) / });
    const order = async () => (await ticks.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? ''))).map((n) => n.replace(/^(Tick|Untick) /, '').split(/[,:.]/)[0]);
    const before = await order();
    await windDown.click();
    await expect.poll(() => outcome(page, 'robin-wind-down')).toBe('on_time');
    const wound = board.getByRole('button', { name: /^Untick Wind down/ });
    await expect(wound).toContainText('✓');
    expect(await order()).toEqual(before);
    await wound.click();
    await expect.poll(() => outcome(page, 'robin-wind-down')).toBeUndefined();
    expect(await order()).toEqual(before);
    await windDown.click();
    await expect.poll(() => outcome(page, 'robin-wind-down')).toBe('on_time');

    await board.getByRole('button', { name: /^Tick Plan tomorrow/ }).click();
    await expect.poll(() => outcome(page, 'robin-plan')).toBe('late');
    // CS-552: late is still a tick, with the lateness in words.
    const plan = board.getByRole('button', { name: /^Untick Plan tomorrow, done late/ });
    await expect(plan).toContainText('✓');
    await expect(plan.locator('xpath=..')).toContainText('late');

    // Right-click opens the explicit choices.
    await board.getByRole('button', { name: /^Tick Strength workout/ }).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Log outcome for Strength workout' });
    await expect(menu.getByRole('menuitemradio')).toHaveText(['✓On time', '◷Late', "✕Didn't do"]);
    await menu.getByRole('menuitemradio', { name: "Didn't do" }).click();
    await expect(menu).toBeHidden();
    await expect.poll(() => outcome(page, 'gym')).toBe('missed');

    // The Now count leaves out what was ticked or marked not done, and a new date takes a Quest out of Now.
    const count = board.locator('.cs-quest-col-head').first().locator('span');
    const left = Number(await count.innerText());
    expect(left).toBe(before.length - 3);
    await board.getByRole('button', { name: /^Tick Finish the Photography Course/ }).click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: "Didn't do" }).click();
    await expect(count).toHaveText(String(left - 1));
    await expect(board.getByText('Finish the Photography Course')).toBeVisible();
    const soon = new Date(`${day()}T12:00:00Z`);
    soon.setUTCDate(soon.getUTCDate() + 30);
    await board.getByLabel('Due date for Finish the Photography Course').fill(soon.toISOString().slice(0, 10));
    await expect(board.getByText('Finish the Photography Course')).toBeHidden();

    // Keyboard: the context-menu key opens it, Escape closes it with focus back on the tick.
    const stretch = board.getByRole('button', { name: /^Tick Stretch before bed/ });
    await stretch.focus();
    await page.keyboard.press('Shift+F10');
    const stretchMenu = page.getByRole('menu', { name: 'Log outcome for Stretch before bed' });
    await expect(stretchMenu).toBeVisible();
    await expect(stretchMenu.getByRole('menuitemradio').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(stretchMenu).toBeHidden();
    await expect(stretch).toBeFocused();

    // Hold opens it too, without ticking.
    const box = (await stretch.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(stretchMenu).toBeVisible();
    await page.mouse.up();
    await expect(stretchMenu).toBeVisible();
    expect(await outcome(page, 'robin-stretch'), 'holding does not tick').toBeUndefined();
    await stretchMenu.getByRole('menuitemradio', { name: 'Late' }).click();
    await expect.poll(() => outcome(page, 'robin-stretch')).toBe('late');
  });
});

test.describe('390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('Quest tick: one phone tap records on time after Rest began and late without a signal', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Runs once on the phone project');
    test.setTimeout(60_000);
    await setUp(page);
    await page.locator('.csm-bar [data-tab="quests"]').tap();
    await page.getByRole('button', { name: 'Complete Wind down', exact: true }).tap();
    await expect.poll(() => outcome(page, 'robin-wind-down')).toBe('on_time');
    await page.getByRole('button', { name: 'Complete Plan tomorrow', exact: true }).tap();
    await expect.poll(() => outcome(page, 'robin-plan')).toBe('late');
  });
});
