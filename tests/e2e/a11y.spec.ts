import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, expectA11yClean, test } from './fixtures';

type A11yBucket = { initial?: Record<string, number>; modal?: Record<string, number> };
const baselinePath = join(process.cwd(), 'tests', 'e2e', 'a11y-baseline.json');
const baselineFile: { desktop?: A11yBucket; mobile?: A11yBucket } = existsSync(baselinePath)
  ? (JSON.parse(readFileSync(baselinePath, 'utf8')) as { desktop?: A11yBucket; mobile?: A11yBucket })
  : {};

test.describe('Accessibility and deep modes', () => {
  test('axe WCAG 2.1 AA on initial view and open modal', async ({ page, isMobile }) => {
    const baseline = isMobile ? (baselineFile.mobile ?? {}) : (baselineFile.desktop ?? {});
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator(isMobile ? '.csm-bar' : '.cs-hud-header')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await expectA11yClean(page, { baseline: baseline.initial });

    if (isMobile) {
      await page.locator('.csm-bar button[data-tab="more"]').click();
      await page.locator('.csm-more button', { hasText: 'Allies' }).click();
    } else {
      await page.locator('.cs-section-tab[data-tab="allies"]').click();
    }
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.evaluate((el) =>
      Promise.all(
        Array.from(el.querySelectorAll('img')).map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
              }),
        ),
      ),
    );
    await expectA11yClean(page, { baseline: baseline.modal });
  });

  test('Escape closes modal and returns focus to launcher', async ({ page, isMobile }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const launcher = isMobile
      ? page.locator('.csm-title')
      : page.locator('.cs-section-tab[data-tab="achievements"]');
    await launcher.focus();
    await expect(launcher).toBeFocused();
    await launcher.press('Enter');

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).focus();
    await page.keyboard.press('Escape');

    await expect(dialog).toHaveCount(0);
    await expect(launcher).toBeFocused();
  });

  test('offline reload works after service worker activation (--full)', async ({ page, context }, testInfo) => {
    test.skip(process.env.VERIFY_FULL !== '1' || testInfo.project.name !== 'desktop-chromium', 'full mode desktop only');

    await page.goto('/', { waitUntil: 'load' });
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(/^Character Sheet/);
    await expect(page.locator('.cs-hud-header')).toBeVisible();
  });
});
