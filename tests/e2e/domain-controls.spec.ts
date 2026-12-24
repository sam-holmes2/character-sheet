import { writeFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { showHeader } from './sections';
import { auditReading, enlargeText, FLOOR, geometry, press, TARGET, toggleRules } from './readingAudit';

/**
 * CS-479: the Skills and Enemies pop-outs' header and toolbar controls read at 16px with 44px targets
 * (CS-478 compact trial, scoped in src/ui/modals/domainControls.css). On the fictional Steve demo at 320 and
 * 390 (phone project) and 601, 741 and 1440 (desktop project): every header and toolbar text node is at least
 * 16px and stays in the pop-out, every header and toolbar button is at least 44px, unblocked at its centre and
 * overlaps no other, and the pop-out never scrolls sideways, also with text enlarged to 32px. Portrait and
 * chart geometry match the same page with the CS-479 rules removed. The sort toggles and the domain switch
 * work by keyboard, and by touch on the phone, and nothing is saved.
 */
const ACTION = 8_000;
test.use({ actionTimeout: ACTION });

const SCOPE = {
  text: '.cs-fullscreen-head, .cs-fullscreen-head *, .cs-fullscreen-toolbar, .cs-fullscreen-toolbar *, .cs-fullscreen-modal > div > .cs-btn-gold',
  buttons: '.cs-fullscreen-head button, .cs-fullscreen-toolbar button, .cs-fullscreen-modal > div > .cs-btn-gold',
  noOverflow: '.cs-fullscreen-head, .cs-fullscreen-toolbar, .cs-sort-toggles',
};
const ART = '.cs-class-card-art, .cs-quadrant-svg';
const RULES = 'aria-label="(Skills|Enemies)"';

const domain = (page: Page, title: 'Skills' | 'Enemies') =>
  page.locator(`div.cs-backdrop-fullscreen[role="dialog"][aria-label="${title}"]`);

/** Opens Enemies from the Character Sheet overview, the route phone and desktop share. */
async function openEnemies(page: Page) {
  await showHeader(page, page.viewportSize()!.width <= 600);
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: /^Enem/ }).click();
  const dialog = domain(page, 'Enemies');
  await expect(dialog.locator('.cs-class-card-art').first()).toBeVisible();
  return dialog;
}

async function check(page: Page, dialog: Locator, where: string, sizes: Record<string, unknown>) {
  const root = dialog.locator('> .cs-fullscreen-modal');
  const m = await auditReading(root, SCOPE);
  expect(m.texts, `${where}: text measured`).toBeGreaterThan(0);
  expect(m.buttons, `${where}: buttons measured`).toBeGreaterThan(3);
  expect.soft(m.minText, `${where}: smallest control text px`).toBeGreaterThanOrEqual(FLOOR);
  expect.soft(m.minTarget.width, `${where}: narrowest button`).toBeGreaterThanOrEqual(TARGET - 0.01);
  expect.soft(m.minTarget.height, `${where}: shortest button`).toBeGreaterThanOrEqual(TARGET - 0.01);
  expect.soft(m.issues, `${where}: text, target, overflow and hit issues`).toEqual([]);
  const styled = await geometry(root, ART);
  const removed = await toggleRules(page, 'cs479', RULES, false);
  expect(removed, `${where}: CS-479 rules found in the live stylesheet`).toBeGreaterThan(0);
  const plain = await geometry(root, ART);
  await toggleRules(page, 'cs479', RULES, true);
  expect(styled.length, `${where}: art measured`).toBeGreaterThan(0);
  expect.soft(styled, `${where}: portrait and chart geometry unchanged`).toEqual(plain);
  sizes[where] = { ...m, issues: m.issues.length, art: styled.length };
}

/** XP for time spent in a mode arrives by itself while the page is open, so it is not something the controls saved. */
function withoutTimeXp(json: string) {
  const sheet = JSON.parse(json) as { xpTotal: number; xpLog: { sourceType: string; amount: number }[] };
  const timed = sheet.xpLog.filter((x) => x.sourceType === 'mode');
  return { ...sheet, xpTotal: sheet.xpTotal - timed.reduce((n, x) => n + x.amount, 0), xpLog: sheet.xpLog.filter((x) => x.sourceType !== 'mode') };
}

test.describe('Skill and Enemy controls (CS-479)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Skill and Enemy controls: 16px labels and 44px targets, art unchanged, sort and switch by keyboard and touch', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [601, 741, 1440];
    const height = phone ? 839 : 900;
    const sizes: Record<string, unknown> = {};
    await page.goto('/', { waitUntil: 'load', timeout: ACTION });
    await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"skills"');
    const saved = await savedSheetJson(page);

    for (const width of widths) {
      await page.setViewportSize({ width, height });
      await page.goto('/', { waitUntil: 'load', timeout: ACTION });
      await page.evaluate(() => document.fonts.ready);
      const enemies = await openEnemies(page);
      await check(page, enemies, `Enemies ${width}px`, sizes);
      await page.screenshot({ path: testInfo.outputPath(`domain-controls-Enemies-${width}.png`) });

      // Domain switch by keyboard.
      const toSkills = enemies.getByRole('button', { name: 'Skills', exact: true });
      await toSkills.focus();
      await page.keyboard.press('Enter');
      const skills = domain(page, 'Skills');
      await expect(skills.locator('.cs-class-card-art').first(), `${width}px: Enter switches to Skills`).toBeVisible();
      await check(page, skills, `Skills ${width}px`, sizes);
      await page.screenshot({ path: testInfo.outputPath(`domain-controls-Skills-${width}.png`) });

      // Sort toggles: keyboard everywhere, touch on the phone.
      const sort = skills.getByRole('group', { name: 'Sort cards' }).getByRole('button').first();
      await sort.focus();
      await page.keyboard.press('Enter');
      await expect(sort, `${width}px: Enter toggles sort`).toHaveAttribute('aria-pressed', 'true');
      await press(sort, phone);
      await expect(sort, `${width}px: ${phone ? 'tap' : 'click'} toggles sort back`).toHaveAttribute('aria-pressed', 'false');

      // Enlarged text wraps instead of clipping or scrolling sideways.
      const reset = await enlargeText(page, 32);
      const big = await auditReading(skills.locator('> .cs-fullscreen-modal'), SCOPE);
      expect.soft(big.issues.filter((i) => !i.startsWith('small text')), `${width}px enlarged: overflow, clip and hit issues`).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`domain-controls-Skills-${width}-32px.png`) });
      await reset();

      await press(skills.getByRole('button', { name: 'Enemies', exact: true }), phone);
      await expect(domain(page, 'Enemies'), `${width}px: switch back to Enemies`).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(domain(page, 'Enemies'), `${width}px: Escape closes`).toBeHidden();
    }
    expect(withoutTimeXp(await savedSheetJson(page)), 'sorting and switching save nothing').toEqual(withoutTimeXp(saved));

    const file = testInfo.outputPath('domain-controls-sizes.json');
    writeFileSync(file, JSON.stringify(sizes, null, 2));
    await testInfo.attach('domain-controls-sizes', { path: file, contentType: 'application/json' });
  });
});
