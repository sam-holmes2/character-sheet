import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, savedSheetJson } from './fixtures';

test.describe('Core smoke', () => {
  test('loads Character Sheet and settles without errors', async ({ page, isMobile }, testInfo) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(/^Character Sheet/);
    await expect(page.locator(isMobile ? '.csm-bar' : '.cs-hud-header')).toBeVisible();

    if (
      process.env.VERIFY_PROOF === '1' &&
      (testInfo.project.name === 'desktop-chromium' || testInfo.project.name === 'mobile-chromium')
    ) {
      const proofDir = process.env.CODEX_QA_OUTPUT_DIR
        ? resolve(process.env.CODEX_QA_OUTPUT_DIR)
        : resolve(process.cwd(), 'test-results', 'proof');
      mkdirSync(proofDir, { recursive: true });
      await page.screenshot({ path: join(proofDir, `${testInfo.project.name}-settled.png`), fullPage: false });
    }
  });

  test('every section tab opens and closes with Escape', async ({ page, isMobile }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    if (isMobile) {
      await expect(page.locator('.csm-bar')).toBeVisible();
      const tabs = page.locator('.csm-bar button[data-tab]');
      const count = await tabs.count();
      expect(count).toBeGreaterThanOrEqual(5);
      for (let i = 0; i < count; i += 1) {
        const tab = tabs.nth(i);
        await tab.click();
        const over = { chat: 'Chat', compass: 'Compass' }[(await tab.getAttribute('data-tab')) ?? ''];
        if (over) {
          // These open over the page instead of replacing it.
          await expect(page.getByRole('dialog', { name: over })).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(page.getByRole('dialog')).toHaveCount(0);
          continue;
        }
        await expect(tab).toHaveAttribute('aria-current', 'page');
      }
      await page.locator('.csm-bar [data-tab="sheet"]').click();
      await page.locator('[data-tile="allies"]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      return;
    }

    await expect(page.locator('.cs-hud-header')).toBeVisible();
    const tabs = page.locator('.cs-section-tab[data-tab]');
    const count = await tabs.count();
    expect(count).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < count; i += 1) {
      await tabs.nth(i).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  });

  test('create or edit persists across real reload', async ({ page, isMobile }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    if (isMobile) {
      await expect(page.locator('.csm-bar')).toBeVisible();
      await page.locator('.csf-checkin').click();
      const note = 'Mobile verify check-in note';
      const noteInput = page.getByLabel('Check-in note');
      await noteInput.fill(note);
      await page.getByRole('button', { name: /Save Check-in/ }).click();
      await expect(page.locator('.csm-toast')).toContainText('Checked in');
      await expect.poll(() => savedSheetJson(page)).toContain(note);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('.csf-checkin').click();
      await expect(page.getByLabel('Check-in note')).toHaveValue(note);
      return;
    }

    await expect(page.locator('.cs-hud-header')).toBeVisible();
    const entryText = 'Verify E2E inbox persistence';
    await page.getByLabel('Inbox bullet 1').fill(entryText);
    await page.getByRole('button', { name: 'Save to Log' }).click();
    await expect(page.locator('.cs-inbox-list')).toContainText(entryText);
    await expect.poll(() => savedSheetJson(page)).toContain(entryText);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('.cs-inbox-list')).toContainText(entryText);
  });
});
