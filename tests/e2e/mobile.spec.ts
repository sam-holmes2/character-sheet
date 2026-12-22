import { expect, expectHealthyLayout, test } from './fixtures';

test.describe('Mobile layout and touch', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name !== 'mobile-chromium' && testInfo.project.name !== 'narrow-mobile',
      'mobile viewports only',
    );
  });

  test('main view and sections have no overflow and primary dock is hit-testable', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('.csm-bar')).toBeVisible();

    const dockButtons = [
      page.locator('.csm-bar button[data-tab="sheet"]'),
      page.locator('.csm-bar button[data-tab="quests"]'),
      page.locator('.csm-bar button[data-tab="checkin"]'),
      page.locator('.csm-bar button[data-tab="skills"]'),
      page.locator('.csm-bar button[data-tab="enemies"]'),
      page.locator('.csm-fab'),
    ];
    await expectHealthyLayout(page, { primary: dockButtons });

    await page.locator('.csm-bar button[data-tab="quests"]').tap();
    await expect(page.locator('.csm-bar button[data-tab="quests"]')).toHaveAttribute('aria-current', 'page');
    await expectHealthyLayout(page, { primary: dockButtons.slice(0, 5) });

    await page.locator('.csm-fab').tap();
    await expect(page.locator('.csm-quickadd').getByLabel('Add to Inbox')).toBeVisible();
    await expectHealthyLayout(page);
  });

  test.describe('Capacitor bridge mock', () => {
    test.use({ phoneContext: true });

    test('renders native ConnectCard and detects Capacitor platform', async ({ page }) => {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.csm-bar')).toBeVisible();
      await expect(page.getByLabel('Connect Google Drive')).toBeVisible();
      const native = await page.evaluate(() => Boolean((window as unknown as { Capacitor?: unknown }).Capacitor));
      expect(native).toBe(true);
    });
  });
});
