import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, savedSheetJson, test } from './fixtures';
import { importSheet } from './sections';

const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;

const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

test('home-other-quests: a Quest with no date and a low priority can still be found from home', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The phone lists these under Any time.');
  page.on('dialog', (d) => d.accept());
  await page.goto('/', { waitUntil: 'load' });
  const one = (id: string, title: string, priority: number) => ({ id, title, priority, kind: 'side', progress: 0, xpReward: 10, completedDates: [] });
  await importSheet(page, { ...steve, name: 'Robin', activityMenus: [], quests: [one('robin-tap', 'Fix the tap', 1), one('robin-shed', 'Paint the shed', 3), one('robin-coat', 'Mend the coat', 4),
    // Habits stay off Later on purpose, so neither of these is counted.
    { ...one('robin-read', 'Read tonight', 2), kind: 'regular', dueTime: '21:00', recurrence: { freq: 'daily', interval: 1, anchor: day(0), text: 'every day' }, nextDue: day(0) },
    { ...one('robin-swim', 'Swim', 2), kind: 'regular', daysOfWeek: [1, 2, 3].map((n) => (new Date().getDay() + n) % 7) }] }, isMobile);
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
  await page.goto('/', { waitUntil: 'load' });
  const board = page.getByRole('region', { name: 'Quests' });
  await expect(board.getByText('Fix the tap')).toBeVisible();
  await expect(board.getByText('Paint the shed')).toHaveCount(0);
  await board.getByRole('button', { name: '2 with no date or further off' }).click();
  await expect(page.getByRole('dialog').getByText('Paint the shed')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Mend the coat')).toBeVisible();
});
