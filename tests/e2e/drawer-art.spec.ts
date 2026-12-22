import { expect, test } from './fixtures';

/**
 * CS-185: Skill, Enemy, Quest, Ally and Item pop-outs lead with the object's art. On a 390x844 phone the
 * art box is at least 60% of the pop-out's full width; at 1440x900 it is at least 240px tall. Skill and
 * Enemy pop-outs show all five rank paintings, and tapping the portrait enlarges it and closes again
 * without saving anything. Measures the loaded art, not just the box. Fictional Steve sheet only.
 */
test.use({ actionTimeout: 8_000 });

type Page = import('@playwright/test').Page;
type Locator = import('@playwright/test').Locator;
const PHONE = { width: 390, height: 844 };

async function ready(page: Page, phone: boolean) {
  // Daytime, so Steve's scheduled Activity dialog does not open over the sheet.
  await page.clock.setFixedTime(new Date().setHours(10, 0, 0, 0));
  if (phone) await page.setViewportSize(PHONE);
  await page.goto('/?demo=steve', { waitUntil: 'load' });
  await expect(page.getByRole('button', { name: 'Open Character Sheet', exact: true })).toBeVisible();
}

/** The sheet overview's link to a section (as sheet-navigation.spec.ts), at both widths. */
async function openSection(page: Page, link: string, destination: string) {
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: new RegExp('^' + link) }).click();
  const view = page.getByRole('dialog', { name: new RegExp('^' + destination) });
  await expect(view).toBeVisible();
  return view;
}

async function closeAll(page: Page) {
  for (let i = 0; i < 5 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Waits for the image to decode, then returns its natural size and rendered box. */
async function loaded(img: Locator) {
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 8_000 }).toBe(true);
  const natural = await img.evaluate((el: HTMLImageElement) => ({ w: el.naturalWidth, h: el.naturalHeight }));
  return { natural, box: (await img.boundingBox())! };
}

/** Phone: art at least 60% of the pop-out's full width. Desktop: at least 240px tall. */
async function expectLeadArt(panel: Locator, img: Locator, phone: boolean, label: string) {
  const { natural, box } = await loaded(img);
  expect(natural.w, `${label} art decoded`).toBeGreaterThan(0);
  if (phone) {
    const content = await panel.evaluate((el) => el.getBoundingClientRect().width);
    expect(box.width / content, `${label} art ${box.width}px of ${content}px`).toBeGreaterThanOrEqual(0.6);
  } else {
    expect(box.height, `${label} art height`).toBeGreaterThanOrEqual(240);
  }
  return box;
}

/** Five loaded rank thumbnails, large enough to read, then the portrait enlarges and closes without saving. */
async function expectRankArt(page: Page, drawer: Locator, phone: boolean, label: string) {
  const thumbs = drawer.locator('.cs-tier-gallery .cs-tier-choice img');
  await expect(thumbs).toHaveCount(5);
  for (let i = 0; i < 5; i += 1) {
    await thumbs.nth(i).scrollIntoViewIfNeeded();
    const { box } = await loaded(thumbs.nth(i));
    expect(box.width, `${label} rank ${i + 1} thumbnail`).toBeGreaterThanOrEqual(phone ? 48 : 120);
  }

  const portrait = drawer.locator('.cs-tier-portrait');
  const small = await portrait.boundingBox();
  await portrait.scrollIntoViewIfNeeded();
  await portrait.click();
  const big = page.getByRole('dialog', { name: / artwork$/ });
  await expect(big).toBeVisible();
  await expect(portrait).toHaveAttribute('aria-expanded', 'true');
  const { box } = await loaded(big.locator('img'));
  expect(box.width, `${label} enlarged`).toBeGreaterThan(small!.width);
  await page.keyboard.press('Escape');
  await expect(big).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(portrait).toBeFocused();

  await portrait.click();
  await expect(big).toBeVisible();
  await big.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(big).toHaveCount(0);
  await expect(drawer).toBeVisible();
}

test.describe('Pop-out art (CS-185)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone width');
  });

  test('Skill and Enemy pop-outs lead with large art, five rank paintings and an enlarge that saves nothing', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await ready(page, phone);


    for (const [link, destination, kind] of [['Strongest skills', 'Skills', 'skill'], ['Enemy', 'Enemies', 'enemy']] as const) {
      const view = await openSection(page, link, destination);
      await view.locator('.cs-class-grid .cs-class-card').first().click();
      const drawer = page.getByRole('dialog', { name: `${kind} details` });
      await expect(drawer).toBeVisible();
      await expectLeadArt(drawer.locator('.cs-modal').first(), drawer.locator('.cs-tier-portrait img'), phone, kind);
      // The demo runs in memory. Compare the actual character and score across an editor reopen.
      const portrait = drawer.locator('.cs-tier-portrait');
      const before = await portrait.getAttribute('aria-label');
      expect(before).toMatch(kind === 'skill' ? /[0-9]+%/ : /Rank [IV]+/);
      await expectRankArt(page, drawer, phone, kind);
      await expect(portrait).toHaveAttribute('aria-label', before!);
      expect(await drawer.locator('.cs-modal').first().evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await closeAll(page);
      const reopened = await openSection(page, link, destination);
      await reopened.locator('.cs-class-grid .cs-class-card').first().click();
      await expect(portrait).toHaveAttribute('aria-label', before!);
      await closeAll(page);
    }
  });

  test('Quest, Ally and Item pop-outs lead with large art', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await ready(page, phone);

    const quests = await openSection(page, 'Main Quest', 'Quests');
    await quests.locator('.cs-quest-title-btn').first().click();
    const quest = page.getByRole('dialog', { name: 'quest details' });
    await expect(quest).toBeVisible();
    await expectLeadArt(quest.locator('.cs-modal').first(), quest.locator('.cs-quest-art'), phone, 'quest');
    await quest.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(quest).toHaveCount(0);
    await closeAll(page);

    const allies = await openSection(page, 'Ally', 'Allies');
    await allies.locator('.cs-ally-card').first().getByRole('button', { name: 'Edit', exact: true }).click();
    const ally = page.getByRole('dialog', { name: 'Edit Ally' });
    await expect(ally).toBeVisible();
    await expectLeadArt(ally.locator('.cs-modal').first(), ally.locator('img.cs-portrait-frame').first(), phone, 'ally');
    await page.keyboard.press('Escape');
    await expect(ally).toHaveCount(0);
    await closeAll(page);

    const inventory = await openSection(page, 'Inventory', 'Inventory');
    await inventory.locator('.cs-inv-card').first().getByRole('button', { name: 'Edit', exact: true }).click();
    const item = page.getByRole('dialog', { name: 'Edit Inventory Item' });
    await expect(item).toBeVisible();
    await expectLeadArt(item.locator('.cs-modal').first(), item.locator('.cs-gear-preview img'), phone, 'item');
    await page.keyboard.press('Escape');
    await expect(item).toHaveCount(0);
  });
});
