import type { Locator, Page } from '@playwright/test';
import { coreItemsOfKind } from '../../src/domain/armoury';
import type { InventoryKind } from '../../src/domain/types';
import { expect, savedSheetJson, test } from './fixtures';

/** CS-239: Add Weapon and Add Armor show the remaining catalogue without typing, on a fictional blank sheet. */
test.use({ welcomeSeen: false });

const KINDS: readonly { kind: InventoryKind; add: string }[] = [
  { kind: 'loot', add: '+ Add Weapon' },
  { kind: 'essential', add: '+ Add Armor' },
];

async function openInventory(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Inventory', exact: true }).click();
  } else {
    await page.getByRole('region', { name: 'Inventory' }).getByRole('button', { name: /Inventory/ }).click();
  }
}

async function savedInventory(page: Page): Promise<{ kind: InventoryKind; name: string; description: string }[]> {
  const raw = await savedSheetJson(page);
  return (JSON.parse(raw) as { inventory: { kind: InventoryKind; name: string; description: string }[] }).inventory;
}

/** Catalogue pieces still free, judged from what the person can read: a saved `Courage (Sword)` holds Courage. */
function remaining(kind: InventoryKind, saved: { kind: InventoryKind; name: string }[]) {
  const held = new Set(
    saved.filter((i) => i.kind === kind).map((i) => i.name.replace(/\s*\([^)]*\)$/, '').trim().toLowerCase()),
  );
  return coreItemsOfKind(kind).filter(
    (c) => ![c.name, c.value, c.gearName].some((n) => held.has(n.toLowerCase())),
  );
}

async function expectNoClipping(page: Page, grid: Locator) {
  const width = page.viewportSize()!.width;
  const clipped = await grid.evaluate((root, vw) =>
    [...root.querySelectorAll<HTMLElement>('button')]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1 || r.left < 0 || r.right > vw + 1;
      })
      .map((b) => b.textContent?.trim() ?? ''),
  width);
  expect(clipped).toEqual([]);
}

test.describe('inventory-choices', () => {
  test('inventory-choices: Add Weapon and Add Armor offer the remaining catalogue, custom names and authored descriptions', async ({ page, isMobile, hasTouch }) => {
    // Keyboard on desktop, touch on phones.
    const press = async (target: Locator) => {
      if (hasTouch) await target.tap();
      else {
        await target.focus();
        await page.keyboard.press('Enter');
      }
    };
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Start my own sheet' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
    await openInventory(page, isMobile);

    for (const { kind, add } of KINDS) {
      const dialog = page.getByRole('dialog', { name: 'Add Inventory Item' });
      const grid = dialog.getByRole('group', { name: 'Choose gear' });
      const name = dialog.getByRole('combobox', { name: 'Name' });
      const description = dialog.getByRole('textbox', { name: 'Description' });
      const save = dialog.getByRole('button', { name: 'Save', exact: true });
      const shown = () => grid.getByRole('button').allTextContents().then((t) => t.map((s) => s.trim()));

      // Older blank sheets have no starter gear. Give them a tagged item through the same editor.
      if (!(await savedInventory(page)).some(item => item.kind === kind)) {
        const starter = kind === 'loot' ? 'Courage (Sword)' : 'Movement (Boots)';
        await press(page.getByRole('button', { name: add, exact: true }));
        await press(dialog.getByRole('button', { name: 'Custom item' }));
        await name.fill(starter);
        await description.fill('A fictional starter item.');
        await press(save);
        await expect(dialog).toHaveCount(0);
        await expect.poll(async () => (await savedInventory(page)).some(item => item.kind === kind && item.name === starter)).toBe(true);
      }

      // Labels stay as they are; the catalogue is on screen before anything is typed.
      let expected = remaining(kind, await savedInventory(page));
      expect(expected.length, `${add} has catalogue left on a blank sheet`).toBeGreaterThan(0);
      expect(expected.length, `${add} hides the starter kit already saved`).toBeLessThan(coreItemsOfKind(kind).length);
      await press(page.getByRole('button', { name: add, exact: true }));
      await expect(grid).toBeVisible();
      const firstShown = await shown();
      expect(new Set(firstShown).size, `${add} shows no duplicate aliases`).toBe(firstShown.length);
      expect(firstShown, `${add} shows exactly the unsaved catalogue`).toEqual(expected.map((c) => c.gearName));
      for (const piece of expected) {
        await expect(grid.getByRole('button', { name: piece.gearName, exact: true })).toHaveAttribute('title', piece.description);
      }
      await expectNoClipping(page, grid);

      // Choosing a piece fills its catalogue description.
      const picked = expected[0]!;
      await press(grid.getByRole('button', { name: picked.gearName, exact: true }));
      await expect(name).toHaveValue(picked.gearName);
      await expect(description).toHaveValue(picked.description);
      const options = await dialog.locator(`datalist#cs-core-${kind} option`).evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
      expect(new Set(options).size, `${add} type-ahead has no duplicate aliases`).toBe(options.length);
      expect(options, `${add} type-ahead matches the picker`).toEqual(expected.map((c) => c.gearName));
      await press(save);
      await expect(dialog).toHaveCount(0);
      await expect.poll(async () => (await savedInventory(page)).some((i) => i.kind === kind && i.name === picked.gearName)).toBe(true);

      // A custom name the catalogue does not know.
      const customName = kind === 'loot' ? 'Lantern of Small Hours' : 'Hearthstone of Quiet Mornings';
      await press(page.getByRole('button', { name: add, exact: true }));
      await press(dialog.getByRole('button', { name: 'Custom item' }));
      await name.fill(customName);
      await description.fill('A fictional line written by hand.');
      await press(save);
      await expect(dialog).toHaveCount(0);
      await expect.poll(async () => (await savedInventory(page)).find((i) => i.name === customName)?.description)
        .toBe('A fictional line written by hand.');

      // Saved choices leave the picker, and an authored description survives choosing a piece.
      expected = remaining(kind, await savedInventory(page));
      await press(page.getByRole('button', { name: add, exact: true }));
      await expect(grid).toBeVisible();
      expect(await shown(), `${add} drops the piece just saved`).toEqual(expected.map((c) => c.gearName));
      expect(await shown()).not.toContain(picked.gearName);
      await press(dialog.getByRole('button', { name: 'Custom item' }));
      await description.fill('My own reason for carrying this.');
      await press(dialog.getByRole('button', { name: 'Browse gear' }));
      const second = expected[0]!;
      await press(grid.getByRole('button', { name: second.gearName, exact: true }));
      await expect(name).toHaveValue(second.gearName);
      await expect(description).toHaveValue('My own reason for carrying this.');
      await press(save);
      await expect(dialog).toHaveCount(0);
      await expect.poll(async () => (await savedInventory(page)).find((i) => i.name === second.gearName)?.description)
        .toBe('My own reason for carrying this.');
    }
  });
});
