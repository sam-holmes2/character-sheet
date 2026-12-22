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
      page.locator('.csm-bar button[data-tab="chat"]'),
      page.locator('.csm-bar button[data-tab="skills"]'),
      page.locator('.csm-bar button[data-tab="enemies"]'),
    ];
    await expectHealthyLayout(page, { primary: dockButtons });

    await page.locator('.csm-bar button[data-tab="quests"]').tap();
    await expect(page.locator('.csm-bar button[data-tab="quests"]')).toHaveAttribute('aria-current', 'page');
    await expectHealthyLayout(page, { primary: [...dockButtons, page.locator('.csm-fab')] });

    await page.locator('.csm-fab').tap();
    await expect(page.locator('.csm-quickadd').getByLabel('Quest name')).toBeVisible();
    await expectHealthyLayout(page);
  });

  test('large text keeps the dock on one row, so home Check-in stays tappable', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('.csf-checkin')).toBeVisible();
    await page.setViewportSize({ width: 360, height: 740 });
    await page.addStyleTag({ content: 'html{font-size:130% !important}' });
    const tops = await page.locator('.csm-bar button').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
    expect(tops).toBe(1);
    await page.locator('.csf-checkin').tap();
    await expect(page.locator('.csm-checkin-page')).toBeVisible();
  });

  test('Counters lists each enemy with its skills inside the screen', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.locator('.csf-more button', { hasText: 'Counters' }).tap();
    const card = page.locator('.csm-counter').first();
    await expect(card.locator('li').first()).toBeVisible();
    const clipped = await page.locator('.csm-counter :is(strong, small)').evaluateAll((els) => els.filter((e) => {
      const r = e.getBoundingClientRect();
      return r.right > window.innerWidth || r.left < 0;
    }).length);
    expect(clipped).toBe(0);
  });

  test.describe('Capacitor bridge mock', () => {
    test.use({ phoneContext: true });

    test('hides Drive sync in the app and detects Capacitor platform', async ({ page }) => {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.csm-bar')).toBeVisible();
      // Drive sync stays out of the Android app until its sign-in is checked end to end.
      await expect(page.getByLabel('Connect Google Drive')).toHaveCount(0);
      const native = await page.evaluate(() => Boolean((window as unknown as { Capacitor?: unknown }).Capacitor));
      expect(native).toBe(true);
    });
  });
});
