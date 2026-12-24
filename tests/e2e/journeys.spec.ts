import { expect, savedSheetJson, test } from './fixtures';
import { openSection, showHeader, startBlank } from './sections';

/** Visitor journeys on the example build: what a first-time user actually does. */
test.use({ welcomeSeen: false });

async function startOwnSheet(page: import('@playwright/test').Page) {
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

test.describe('Visitor journeys', () => {
  test('header labels on the example are never cut off', async ({ page, isMobile }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'See Steve’s example' }).click();
    await showHeader(page, isMobile);
    const header = page.locator('.cs-hud-header, .csm-header').locator('visible=true').first();
    await expect(header).toBeVisible();
    const clipped = await header.evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('*')]
        .filter((el) => {
          const cs = getComputedStyle(el);
          return cs.textOverflow === 'ellipsis' && el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1;
        })
        .map((el) => el.textContent?.trim() ?? ''),
    );
    expect(clipped).toEqual([]);
  });

  test('Reset Steve brings the example back after edits', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'See Steve’s example' }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('cs:open-welcome')));
    await page.getByRole('button', { name: 'Help' }).click();
    await page.getByRole('button', { name: 'Reset Steve' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Steve"');
  });

  test('a new sheet can take a Weapon from the shared list and keep it', async ({ page, isMobile }) => {
    await startOwnSheet(page);
    await openSection(page, 'Inventory', isMobile);
    await page.getByRole('button', { name: '+ Add Weapon' }).click();
    await page.getByRole('button', { name: 'Custom item' }).click();
    const name = page.getByRole('combobox', { name: 'Name' });
    await name.fill('Courage');
    await expect(page.getByRole('textbox', { name: 'Description' })).toHaveValue(/awkward step/);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Courage"');

    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await openSection(page, 'Inventory', isMobile);
    // The phone keeps one list; desktop also has the shelf above it.
    const weapon = page.locator(isMobile ? '.cs-inv-card' : '.cs-fullscreen-modal .cs-inventory-item').filter({ hasText: 'Sword of Courage' });
    await expect(weapon.locator('img')).toHaveAttribute('src', '/assets/gear/sword-of-courage.webp');
    await (isMobile ? weapon.getByRole('button', { name: 'Edit', exact: true }) : weapon).click();
    await expect(page.locator('.cs-gear-preview strong')).toHaveText('Sword of Courage');
    await expect(page.locator('.cs-gear-preview img')).toHaveCSS('object-fit', 'contain');
    await expect(name).toHaveValue('Courage');
  });
});
