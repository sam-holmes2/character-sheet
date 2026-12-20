import { expect, savedSheetJson, test } from './fixtures';

/** Visitor journeys on the example build: what a first-time user actually does. */
test.use({ welcomeSeen: false });

async function startOwnSheet(page: import('@playwright/test').Page) {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Start my own sheet' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

async function openInventory(page: import('@playwright/test').Page, isMobile: boolean) {
  if (isMobile) {
    await page.locator('.csm-bar button[data-tab="more"]').click();
    await page.getByRole('button', { name: 'Inventory', exact: true }).click();
  } else {
    await page.getByRole('region', { name: 'Inventory' }).getByRole('button', { name: /Inventory/ }).click();
  }
}

test.describe('Visitor journeys', () => {
  test('header labels on the example are never cut off', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: "Explore Steve's sheet" }).click();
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
    await page.getByRole('button', { name: "Explore Steve's sheet" }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('cs:open-welcome')));
    await page.getByRole('button', { name: 'Reset Steve' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Steve"');
  });

  test('a new sheet can take a Weapon from the shared list and keep it', async ({ page, isMobile }) => {
    await startOwnSheet(page);
    await openInventory(page, isMobile);
    await page.getByRole('button', { name: '+ Add Weapon' }).click();
    const name = page.getByRole('combobox', { name: 'Name' });
    await name.fill('Courage');
    await expect(page.getByRole('textbox', { name: 'Description' })).toHaveValue(/awkward step/);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Courage"');

    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await openInventory(page, isMobile);
    await expect(page.getByText('Courage', { exact: true }).locator('visible=true').first()).toBeVisible();
  });
});
