import { expect, expectSecurityHeaders, test } from './fixtures';

test.describe('Security invariants', () => {
  test('serves strict CSP and security headers on document response', async ({ page }) => {
    const res = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expectSecurityHeaders(res);
  });

  test('escapes XSS canary in real UI input without executing script', async ({ page, isMobile }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const canary = '<img src=x onerror=window.__xss=1>';

    if (isMobile) {
      await expect(page.locator('.csm-bar')).toBeVisible();
      await page.locator('.csm-bar button[data-tab="checkin"]').click();
      await page.getByLabel('Check-in note').fill(canary);
      await page.getByRole('button', { name: /Save Check-in/ }).click();
      await page.locator('.csm-bar button[data-tab="checkin"]').click();
      await expect(page.getByLabel('Check-in note')).toHaveValue(canary);
    } else {
      await expect(page.locator('.cs-hud-header')).toBeVisible();
      await page.getByLabel('Inbox bullet 1').fill(canary);
      await page.getByRole('button', { name: 'Save to Log' }).click();
      await expect(page.locator('.cs-inbox-list')).toContainText(canary);
    }

    const xss = await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss);
    expect(xss).toBeUndefined();
  });

  test.describe('egress firewall', () => {
    test.use({ ignoreConsoleErrors: [/Failed to load resource.*ERR_(?:BLOCKED_BY_CLIENT|FAILED)/] });

    test('blocks and records unapproved external fetch', async ({ page, consumeBlockedEgress }) => {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      // Target a host permitted by CSP connect-src so the Playwright egress firewall exercises the block.
      const failed = await page.evaluate(async () => {
        try {
          await fetch('https://api.anthropic.com/v1/egress-canary');
          return false;
        } catch {
          return true;
        }
      });
      expect(failed).toBe(true);
      const blocked = consumeBlockedEgress();
      expect(blocked).toHaveLength(1);
      expect(blocked[0]?.url).toBe('https://api.anthropic.com/v1/egress-canary');
    });
  });
});
