import type { Page } from '@playwright/test';
import type { SheetV2 } from '../../src/domain/types';
import { expect, expectHealthyLayout, savedSheetJson, test } from './fixtures';
import { importSheet, startBlank } from './sections';

const isoDay = (daysAgo: number) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A made-up player with two untimed Quests due today, last here some days ago. */
async function load(page: Page, daysAgo: number, titles = ['Water the plants', 'Write to a friend'], times: string[] = [], dueDaysAgo: (number | null)[] = []) {
  await page.goto('/');
  await expect(page.locator('.csf-main')).toBeVisible();
  const base = JSON.parse(await savedSheetJson(page)) as SheetV2;
  const [template] = base.quests;
  const last = isoDay(daysAgo);
  page.once('dialog', (d) => d.accept());
  await importSheet(page, {
    ...base,
    name: 'Robin',
    lastCheckInAt: undefined,
    checkInHistory: [],
    xpLog: [{ id: 'earlier', date: last, amount: 5, label: 'Walk', sourceType: 'quest', sourceId: 'walk' }],
    quests: titles.map((title, i) => ({
      ...template!, id: `robin-${i}`, title, kind: 'side', xpReward: i === 0 ? 10 : 40, dueDate: dueDaysAgo[i] === null ? undefined : isoDay(dueDaysAgo[i] ?? 0), priority: dueDaysAgo[i] === null ? 3 : template!.priority, dueTime: times[i], dueTimeByWeekday: undefined,
      recurrence: undefined, daysOfWeek: undefined, nextDue: undefined, completedDates: [], completionStatus: undefined, progress: 0,
    })),
  }, true);
  await expect(page.locator('.csf-id h1')).toHaveText('Robin', { timeout: 20_000 });
}

test.describe('Phone home', () => {
  test('Skills and Enemies tiles show the name the player chose, whole, on a small phone', async ({ page, isMobile }, testInfo) => {
    test.setTimeout(90_000);
    test.skip(!isMobile, 'Phone screens only');
    await page.goto('/');
    await expect(page.locator('.csf-main')).toBeVisible();
    const base = JSON.parse(await savedSheetJson(page)) as SheetV2;
    page.once('dialog', (d) => d.accept());
    await importSheet(page, {
      ...base,
      name: 'Robin',
      headerConfig: { ...base.headerConfig, avatarSkillId: base.skills[0]!.id, headerEnemyId: base.enemies[0]!.id },
      skills: base.skills.map((s, i) => (i ? s : { ...s, playerText: { name: 'Speak up when it matters most' } })),
      enemies: base.enemies.map((e, i) => (i ? e : { ...e, playerText: { name: 'Overcommitment and procrastination' } })),
    }, true);
    await expect(page.locator('.csf-id h1')).toHaveText('Robin', { timeout: 20_000 });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 });
      for (const [tile, words] of [['skills', 'Speak up when it matters most'], ['enemies', 'Overcommitment and procrastination']]) {
        const own = page.locator(`[data-tile="${tile}"] .csf-own`);
        await expect(own).toHaveText(words!);
        const fits = await own.evaluate((el) => {
          const box = el.closest('button')!.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          return el.scrollHeight <= el.clientHeight + 1 && r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom;
        });
        expect(fits, `${tile} at ${width}px`).toBe(true);
      }
      await testInfo.attach(`tiles ${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    }
  });
});

test.describe('Phone quests', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, 'Phone screens only');
    test.setTimeout(90_000);
  });

  test('only the circle finishes a Quest, then the XP and one next step show', async ({ page }, testInfo) => {
    await load(page, 0);
    await page.locator('.csm-bar [data-tab="quests"]').click();
    const row = page.locator('.csm-quest', { hasText: 'Write to a friend' });
    await row.getByRole('button', { name: 'Open Write to a friend' }).click();
    await expect(page.getByRole('dialog', { name: 'quest details' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Now 2' }), 'opening it finishes nothing').toBeVisible();
    const circle = row.getByRole('button', { name: 'Complete Write to a friend' });
    const box = (await circle.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await testInfo.attach('quests', { body: await page.screenshot(), contentType: 'image/png' });
    await circle.click();
    const toast = page.locator('.csm-toast');
    await expect(toast).toContainText('+40 XP');
    await expect(page.getByRole('heading', { name: 'Now 1' })).toBeVisible();
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('heading', { name: 'Now 2' })).toBeVisible();

    for (const name of ['Water the plants', 'Write to a friend']) await page.getByRole('button', { name: `Complete ${name}` }).click();
    await expect(page.getByText('All done for now.')).toBeVisible();
    await expect(page.locator('.csm-next')).toHaveText('Check in');
    await testInfo.attach('all done', { body: await page.screenshot(), contentType: 'image/png' });
    await page.locator('.csm-next').click();
    await expect(page.locator('.csm-checkin-page')).toBeVisible();
  });

  test('coming back after three weeks: one quiet line sets old Quests aside, and Undo brings them back', async ({ page }, testInfo) => {
    await load(page, 21, ['Book the dentist', 'Return the library books', 'Water the plants'], [], [20, 15, 0]);
    const back = page.getByRole('region', { name: 'Welcome back' });
    await expect(back).toContainText('Welcome back, Robin.');
    await expect(back).not.toContainText(/overdue|missed|late|\d/i);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 740 });
      await page.screenshot({ path: testInfo.outputPath(`back-${width}.png`) });
    }
    const quests = async () => (JSON.parse(await savedSheetJson(page)) as SheetV2).quests.map((q) => q.title).sort();
    const all = await quests();
    await back.getByRole('button', { name: 'Set old Quests aside' }).click();
    await expect.poll(quests).toEqual(['Water the plants']);
    await expect(back).toHaveCount(0);
    const toast = page.locator('.csm-toast');
    await expect(toast).toContainText('Old Quests set aside.');
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(quests).toEqual(all);
    await page.reload();
    await expect(page.locator('.csf-main')).toBeVisible({ timeout: 20_000 });
    await expect(back, 'it is offered once').toHaveCount(0);
  });

  test('coming back with nothing old: a welcome that closes and stays closed', async ({ page }) => {
    await load(page, 21);
    const back = page.getByRole('region', { name: 'Welcome back' });
    await expect(back.getByRole('button')).toHaveCount(1);
    await back.getByRole('button', { name: 'Close' }).click();
    await expect(back).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.csf-main')).toBeVisible({ timeout: 20_000 });
    await expect(back).toHaveCount(0);
  });

  test('home names the next Quest calmly, clear of the Check-in button, and one tap opens the list', async ({ page }, testInfo) => {
    await load(page, 0);
    const next = page.locator('.csf-next');
    for (const [width, height] of [[320, 568], [360, 740], [412, 915]]) {
      await page.setViewportSize({ width: width!, height: height! });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(next).toContainText('Water the plants');
      const [line, checkIn] = [(await next.boundingBox())!, (await page.locator('.csf-checkin').boundingBox())!];
      expect(line.height, `${width}px`).toBeGreaterThanOrEqual(44);
      expect(line.y + line.height, `${width}px`).toBeLessThanOrEqual(checkIn.y);
    }
    await expect(page.locator('.csf-page')).not.toContainText(/due|overdue|late/i);
    await testInfo.attach('home', { body: await page.screenshot(), contentType: 'image/png' });
    await next.click();
    await expect(page.locator('.csm-quest', { hasText: 'Water the plants' })).toBeVisible();
  });

  test('a late Quest reads calmly in the list, whole and in the same colour as the others', async ({ page }, testInfo) => {
    const at = new Date();
    at.setHours(15, 0, 0, 0);
    await page.clock.setFixedTime(at);
    await load(page, 0, ['Water the plants', 'Write a long letter to an old friend abroad', 'Stretch'], ['09:30', '09:30', '16:00']);
    await page.locator('.csm-bar [data-tab="quests"]').click();
    const row = (title: string) => page.locator('.csm-quest', { hasText: title });
    await expect(row('Stretch').locator('.csm-due')).toHaveText('in 1h 0m');
    const style = (title: string) => row(title).evaluate((el) => [getComputedStyle(el.querySelector('.csm-due')!).color, getComputedStyle(el).borderTopColor]);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 740 });
      for (const title of ['Water the plants', 'Write a long letter']) {
        await expect(row(title)).toContainText('from earlier');
        await expect(row(title)).not.toContainText(/overdue|late/i);
        expect(await style(title), `${title} at ${width}px`).toEqual(await style('Stretch'));
        expect(await row(title).evaluate((el) => [...el.querySelectorAll('.csm-due, .csm-quest-title')].every((x) => x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= el.getBoundingClientRect().right))).toBe(true);
      }
      await testInfo.attach(`late ${width}`, { body: await page.screenshot({ path: testInfo.outputPath(`late-${width}.png`) }), contentType: 'image/png' });
    }
  });
});

test.describe('Phone Quests with no date', () => {
  test('an older one below top priority is under Any time, once, and can be ticked', async ({ page, isMobile }) => {
    test.setTimeout(90_000);
    test.skip(!isMobile, 'Phone screens only');
    await load(page, 0, ['Sort the shed', 'Call the vet'], [], [null, 0]);
    await page.locator('.csm-bar button[data-tab="quests"]').click();
    const anyTime = page.getByRole('region', { name: 'Any time' });
    await expect(anyTime.getByRole('button', { name: 'Open Sort the shed' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Sort the shed' })).toHaveCount(1);
    await expect(anyTime).not.toContainText('Call the vet');
    await expect(page.getByRole('button', { name: 'Open Call the vet' })).toHaveCount(1);
    await expectHealthyLayout(page);
    await anyTime.getByRole('button', { name: 'Complete Sort the shed' }).click();
    await expect(anyTime).toHaveCount(0);
    await expect(page.locator('.csm-page')).toContainText('Done today');
  });

  test('a far-off one is under Other days', async ({ page, isMobile }) => {
    test.setTimeout(90_000);
    test.skip(!isMobile, 'Phone screens only');
    await load(page, 0, ['Renew the passport'], [], [-60]);
    await page.locator('.csm-bar button[data-tab="quests"]').click();
    const others = page.getByRole('region', { name: 'Other days' });
    await others.getByRole('button', { name: 'Show these' }).click();
    await expect(others.getByRole('button', { name: /Renew the passport/ })).toBeVisible();
    await expectHealthyLayout(page);
  });
});

test.describe('Phone Inbox', () => {
  test.use({ welcomeSeen: false });

  test('a thought saved to the Inbox can be read there, and made a Quest', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Phone screens only');
    await page.goto('/', { waitUntil: 'load' });
    await startBlank(page);
    const quests = page.locator('.csm-bar button[data-tab="quests"]');
    await quests.click();
    await page.getByRole('button', { name: 'Add a quest' }).click();
    await page.getByRole('textbox', { name: 'Quest name' }).fill('Badgers might like the shed');
    await page.getByRole('button', { name: /Save it to your Inbox/ }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Badgers might like the shed');
    await page.reload({ waitUntil: 'load' });
    await quests.click();
    const inbox = page.getByRole('region', { name: 'Inbox' });
    await expect(inbox.getByText('Badgers might like the shed')).toBeVisible();
    await expectHealthyLayout(page);
    await inbox.getByRole('button', { name: /^Make a Quest/ }).click();
    await expect(inbox).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open Badgers might like the shed' })).toBeVisible();
  });
});
