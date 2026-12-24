import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { showHeader } from './sections';
import { asOwnSheet } from './ownSheet';

// Fictional readings only: no account, profile or usage file is read.
const soon = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const ENTRIES = [
  { id: 'claude-personal', label: 'Personal', fiveHourUsed: 10, weekUsed: 40, fiveHourReset: soon(3), weekReset: soon(50), ageSec: 30, status: 'ok' },
  { id: 'codex', label: 'Codex', fiveHourUsed: null, weekUsed: 25, fiveHourReset: null, weekReset: soon(90), ageSec: 30, status: 'ok', credits: 1234, plan: 'Plus' },
];
const VIEWS = ['Time', 'Regular quests', 'Progress', 'Movement', 'Words', 'Patterns', 'Balance'];
const OUT_OF_HOURS = /out[\s-]+of[\s-]+hours|after[\s-]+hours|overtime/i;

/** Stub the capability probe and plan-limit endpoint, then open Stats from the sheet overview. */
async function openStats(page: Page, entries: unknown[]) {
  await asOwnSheet(page);
  await page.route('**/__capabilities', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ aiUsage: true }) }));
  await page.route('**/__local-ai-usage.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ entries }) }));
  const ready = page.waitForResponse('**/__local-ai-usage.json');
  await page.goto('/');
  await (await ready).finished();
  await showHeader(page, Boolean(test.info().project.use.isMobile));
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: /^Vitals/ }).click();
  const stats = page.getByRole('dialog', { name: /^Stats/ });
  await expect(stats).toBeVisible();
  return stats;
}

for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test(`stats-words labels Words and Plan limits with no out-of-hours text at ${width}px`, async ({ page, isMobile }) => {
      test.skip(isMobile !== phone, phone ? 'Phone size runs on the touch project' : 'Desktop size runs on the desktop project');
      const stats = await openStats(page, ENTRIES);
      const nav = stats.getByRole('navigation', { name: 'Stats views' });
      await expect(nav.getByRole('button')).toHaveText(VIEWS);

      // Every Stats view: no Usage label and no out-of-hours work.
      for (const view of VIEWS) {
        await nav.getByRole('button', { name: view, exact: true }).click();
        await expect(nav.getByRole('button', { name: view, exact: true })).toHaveClass(/cs-btn-gold/);
        const text = await stats.innerText();
        expect(text, `${view} view`).not.toMatch(/usage/i);
        expect(text, `${view} view`).not.toMatch(OUT_OF_HOURS);
      }

      // Words view: the plan-limits panel keeps its data, apart from the word counts.
      await nav.getByRole('button', { name: 'Words', exact: true }).click();
      const panel = stats.locator('.cs-ai-panel');
      const toggle = panel.getByRole('button', { name: 'Plan limits', exact: true });
      await expect(toggle).toHaveText('Plan limits');
      await toggle.click();
      const rows = panel.locator('tbody tr');
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText('Personal');
      await expect(rows.nth(0)).toContainText('90%');
      await expect(rows.nth(0)).toContainText('60%');
      await expect(rows.nth(1)).toContainText('Codex');
      await expect(rows.nth(1)).toContainText('1,234 credits');
      await expect(panel).toContainText('Credits are separate from plan limits.');
      await expect(panel).not.toContainText(/words/i);
      await expect(stats.getByText(/^Total: [\d,]+ words/)).toBeVisible();
      await expect(panel.getByText(/^Total: /)).toHaveCount(0);
      const text = await stats.innerText();
      expect(text).not.toMatch(/usage/i);
      expect(text).not.toMatch(OUT_OF_HOURS);
    });

    test(`stats-words empty state says plan limits, not usage, at ${width}px`, async ({ page, isMobile }) => {
      test.skip(isMobile !== phone, phone ? 'Phone size runs on the touch project' : 'Desktop size runs on the desktop project');
      const stats = await openStats(page, []);
      await stats.getByRole('navigation', { name: 'Stats views' }).getByRole('button', { name: 'Words', exact: true }).click();
      const panel = stats.locator('.cs-ai-panel');
      const toggle = panel.getByRole('button', { name: 'Plan limits', exact: true });
      await expect(toggle).toHaveText('Plan limits');
      await toggle.click();
      await expect(panel).toContainText('No plan limit data on this device.');
      await expect(panel.locator('tbody tr')).toHaveCount(0);
      const text = await stats.innerText();
      expect(text).not.toMatch(/usage/i);
      expect(text).not.toMatch(OUT_OF_HOURS);
    });
  });
}
