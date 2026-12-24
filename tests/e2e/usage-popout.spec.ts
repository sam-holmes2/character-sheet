import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { showHeader } from './sections';
import { asOwnSheet } from './ownSheet';

// CS-237: Plan limits opens as a pop-out from the Stats Words tab, not a native details.
// Fictional readings only: capability and usage endpoints are stubbed, no account or profile is read.
const soon = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const ENTRIES = [
  { id: 'claude-personal', label: 'Personal', fiveHourUsed: 10, weekUsed: 40, fiveHourReset: soon(3), weekReset: soon(50), ageSec: 30, status: 'ok' },
  { id: 'codex', label: 'Codex', fiveHourUsed: null, weekUsed: 25, fiveHourReset: null, weekReset: soon(90), ageSec: 30, status: 'ok', credits: 1234, plan: 'Plus' },
];

/** Stub the capability probe and plan-limit endpoint, open Stats from the sheet overview, then go to Words. */
async function openStatsWords(page: Page, aiUsage: boolean, entries: unknown[]) {
  let usageRequests = 0;
  await asOwnSheet(page);
  await page.route('**/__capabilities', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ aiUsage }) }));
  await page.route('**/__local-ai-usage.json', (r) => {
    usageRequests += 1;
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ entries }) });
  });
  await page.goto('/');
  if (aiUsage) await expect.poll(() => usageRequests).toBeGreaterThan(0);
  await showHeader(page, Boolean(test.info().project.use.isMobile));
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: /^Vitals/ }).click();
  const stats = page.getByRole('dialog', { name: /^Stats/ });
  await expect(stats).toBeVisible();
  await stats.getByRole('navigation', { name: 'Stats views' }).getByRole('button', { name: 'Words', exact: true }).click();
  return { stats, toggle: stats.locator('.cs-ai-panel').getByRole('button', { name: 'Plan limits', exact: true }), usageRequests: () => usageRequests };
}

for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test(`usage-popout opens Plan limits from Stats with a synthetic reading at ${width}px`, async ({ page, isMobile }) => {
      test.skip(isMobile !== phone, phone ? 'Phone size runs on the touch project' : 'Desktop size runs on the desktop project');
      const { stats, toggle } = await openStatsWords(page, true, ENTRIES);
      await expect(stats.locator('details')).toHaveCount(0);
      await expect(toggle).toBeVisible();

      // Keyboard opens the pop-out and focus moves into it.
      await toggle.focus();
      await page.keyboard.press('Enter');
      const pop = page.getByRole('dialog', { name: 'Plan limits', exact: true });
      await expect(pop).toBeVisible();
      await expect(pop.locator('details')).toHaveCount(0);
      await expect(pop.locator('tbody tr')).toHaveCount(2);
      await expect(pop.locator('tbody tr').nth(0)).toContainText('90%');
      await expect(pop.locator('tbody tr').nth(0)).toContainText('60%');
      await expect(pop.locator('tbody tr').nth(1)).toContainText('1,234 credits');
      await expect(pop).toContainText('Credits are separate from plan limits.');
      await expect(pop).not.toContainText(/words/i);
      await expect(stats.getByText(/^Total: [\d,]+ words/)).toBeAttached();

      // Escape closes only the pop-out and returns focus to its button; Stats stays open.
      await page.keyboard.press('Escape');
      await expect(pop).toBeHidden();
      await expect(stats).toBeVisible();
      await expect(toggle).toBeFocused();
    });

    test(`usage-popout empty state says plan limits and no rows at ${width}px`, async ({ page, isMobile }) => {
      test.skip(isMobile !== phone, phone ? 'Phone size runs on the touch project' : 'Desktop size runs on the desktop project');
      const { toggle } = await openStatsWords(page, true, []);
      await toggle.click();
      const pop = page.getByRole('dialog', { name: 'Plan limits', exact: true });
      await expect(pop).toBeVisible();
      await expect(pop).toContainText('No plan limit data on this device.');
      await expect(pop.locator('tbody tr')).toHaveCount(0);
      await expect(pop.locator('details')).toHaveCount(0);
    });

    test(`usage-popout absent capability shows no Plan limits and makes no usage request at ${width}px`, async ({ page, isMobile }) => {
      test.skip(isMobile !== phone, phone ? 'Phone size runs on the touch project' : 'Desktop size runs on the desktop project');
      const { stats, toggle, usageRequests } = await openStatsWords(page, false, ENTRIES);
      await expect(stats.getByText(/^Total: [\d,]+ words/)).toBeVisible();
      await expect(toggle).toHaveCount(0);
      await expect(stats.locator('.cs-ai-panel')).toHaveCount(0);
      await expect(stats.locator('details')).toHaveCount(0);
      expect(usageRequests()).toBe(0);
    });
  });
}
