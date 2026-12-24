import { expect, test } from './fixtures';

test('all sections stay visible without a More button on portrait screens', async ({ page }) => {
  await page.goto('/');
  for (const width of [1440, 800, 741, 601, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator(width > 600 ? '.cs-hud-header' : '.csm-bar')).toBeVisible();
    // On the phone's Sheet tab the sheet is the page; its other tabs carry the button.
    if (width <= 600) await page.locator('.csm-bar [data-tab="quests"]').click();
    const logo = page.getByRole('button', { name: 'Open Character Sheet', exact: true });
    await logo.press('Enter');
    const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
    await expect(overview).toBeVisible();
    expect(await overview.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(overview).toBeHidden();
    await expect(logo).toBeFocused();
    const nav = page.getByRole('navigation', { name: 'Sections' });
    await expect(page.locator('nav').getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
    if (width > 600) {
      await expect(nav.locator('[data-tab]:visible')).toHaveCount(9);
      const header = page.locator('.cs-hud-header');
      const clock = await header.locator('.cs-big-time').boundingBox();
      const name = await header.locator('.cs-char-name').boundingBox();
      expect(clock!.y + clock!.height).toBeLessThanOrEqual(name!.y);
      for (const selector of ['.cs-header-slots .cs-header-slot-art, .cs-ring-icon-disc', '.cs-header-slots .cs-header-slot-name, .cs-ring-icon-caption']) {
        const tops = await header.locator(selector).evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
        expect(tops.length).toBeGreaterThan(2);
        expect(Math.max(...tops) - Math.min(...tops), width + selector + tops).toBeLessThan(2);
      }
      await expect(header.locator('.cs-xp-seg')).toHaveCSS('background-image', 'none');
      if (width === 800) expect((await header.boundingBox())!.height).toBeLessThan(150);
      await nav.locator('[data-tab="stats"]').click();
      await expect(page.getByRole('dialog').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('section[aria-label="Quests"]').getByTestId('main-quest-bar')).toBeVisible();
    } else {
      await expect(page.locator('.csm-bar button:visible')).toHaveCount(6);
      await page.locator('.csm-bar [data-tab="sheet"]').click();
      await expect(page.locator('.csf-tiles button:visible')).toHaveCount(6);
      await expect(page.locator('.csf-more button:visible')).toHaveCount(4);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.locator('.csm-bar [data-tab="quests"]').click();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByTestId('main-quest-bar').click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('phone tabs show one Chat button and Settings at the top right', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone layout');
  await page.goto('/');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const tab of ['sheet', 'quests', 'skills', 'enemies']) {
      await page.locator(`.csm-bar [data-tab="${tab}"]`).click();
      await expect(page.locator('main').getByRole('button', { name: 'Chat', exact: true })).toHaveCount(1);
      const settings = page.locator('main').getByRole('button', { name: 'Settings', exact: true });
      await expect(settings).toHaveCount(1);
      const box = (await settings.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(width - box.x - box.width, `${tab} right edge`).toBeLessThan(40);
      expect(box.y, `${tab} top`).toBeLessThan(60);
      await settings.tap();
      const dialog = page.getByRole('dialog', { name: /settings/i });
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
  }
});

for (const blank of [true, false]) {
  test(`sheet overview opens each destination on a ${blank ? 'blank' : 'populated'} sheet`, async ({ page, isMobile }) => {
    if (blank) await page.addInitScript(() => localStorage.setItem('cs-own-sheet', '1'));
    await page.goto('/');
    const launcher = page.getByRole('button', { name: 'Open Character Sheet', exact: true });
    const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
    // A new phone sheet opens on its first-steps page, which has no tabs.
    if (isMobile && blank) await page.getByRole('region', { name: 'Start your sheet' }).getByRole('button', { name: 'Start blank' }).click();
    if (isMobile) await page.locator('.csm-bar [data-tab="quests"]').click();
    for (const [link, destination] of [
      ['Main Quest', 'Quests'], ['Vitals', 'Stats'], ['Strongest skills', 'Skills'], ['Enemy', 'Enemies'],
      ['Ally', 'Allies'], ['Inventory', 'Inventory'], ['Achievements', 'Achievements'], ['Story', 'Story'],
    ]) {
      await launcher.click();
      await expect(overview.locator('h1')).toHaveText(blank ? 'Adventurer' : 'Steve');
      await expect(overview.locator('.cs-overview-goal')).toContainText(blank ? 'Set a Main Quest' : '25%');
      await overview.getByRole('button', { name: new RegExp('^' + link) }).click();
      await expect(overview).toBeHidden();
      const detail = page.getByRole('dialog', { name: new RegExp('^' + destination) });
      await expect(detail).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(detail).toBeHidden();
    }
  });
}
