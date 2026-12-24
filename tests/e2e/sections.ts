import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson } from './fixtures';

/**
 * How a person reaches each part of the sheet. Desktop: the Home panels and the Character Sheet overview.
 * Phone: the bottom tabs, the tiles on the Sheet tab, and pick-a-picture adding.
 */
export type RosterKind = 'skill' | 'enemy';

const ROSTER = {
  skill: { title: 'Skills', tab: 'skills', add: '+ Add Skill', form: 'Add Skill', picker: 'Class', field: 'Skill name', phoneAdd: '+ Add a skill', phoneForm: 'Add a skill', submit: 'Add skill' },
  enemy: { title: 'Enemies', tab: 'enemies', add: '+ Add Enemy', form: 'Add Enemy', picker: 'Creature', field: 'Enemy name', phoneAdd: '+ Add an enemy', phoneForm: 'Add an enemy', submit: 'Add enemy' },
} as const;

export async function openRoster(page: Page, kind: RosterKind, phone: boolean): Promise<Locator> {
  const r = ROSTER[kind];
  if (phone) {
    await page.locator(`.csm-bar [data-tab="${r.tab}"]`).click();
    const tab = page.locator('.csm-page', { has: page.getByRole('heading', { name: new RegExp(`^${r.title}`) }) });
    await expect(tab).toBeVisible();
    return tab;
  }
  await page.getByRole('region', { name: r.title }).getByRole('button', { name: new RegExp(r.title) }).click();
  const view = page.getByRole('dialog', { name: r.title });
  await expect(view).toBeVisible();
  return view;
}

/** One card in the list, never the desktop view's filters and forms. Skills come in a list for each role. */
export const rosterCard = (view: Locator, phone: boolean, text: string) =>
  view.locator(phone ? '.csm-card' : '.cs-class-grid .cs-class-card', { hasText: text }).first();

/**
 * Adds one Skill or Enemy. `pick` chooses the nth stock picture, or one by its label. With no `pick` it is
 * made from scratch. Returns the name the form offered. `beforeAdd` runs with the form filled in, unsaved.
 */
export async function addToRoster(
  page: Page, view: Locator, kind: RosterKind, phone: boolean,
  { name, pick, beforeAdd }: { name?: string; pick?: number | string; beforeAdd?: () => Promise<void> },
): Promise<string> {
  const r = ROSTER[kind];
  let offered = '';
  if (phone) {
    await page.getByRole('button', { name: r.phoneAdd, exact: true }).click();
    const form = page.getByRole('dialog', { name: r.phoneForm });
    const tiles = form.locator('.csm-pick-tile');
    await expect(form.locator('.csm-pick-tile[aria-pressed="true"]')).toHaveCount(0);
    if (pick !== undefined) {
      const tile = typeof pick === 'number' ? tiles.nth(pick) : tiles.filter({ hasText: new RegExp(`^${pick}`, 'i') }).first();
      offered = (await tile.locator('small').textContent()) ?? '';
      await tile.click();
    }
    if (name) await form.getByLabel(r.field).fill(name);
    await beforeAdd?.();
    await form.getByRole('button', { name: r.submit, exact: true }).click();
    await expect(form).toHaveCount(0);
    return offered;
  }
  await view.getByRole('button', { name: r.add }).click();
  const form = view.getByRole('form', { name: r.form });
  await expect(form.getByLabel(r.picker)).toHaveValue('');
  if (pick !== undefined) {
    await form.getByLabel(r.picker).selectOption(typeof pick === 'number' ? { index: pick } : pick);
    offered = (await form.getByLabel(r.field).getAttribute('placeholder')) ?? '';
  }
  if (name) await form.getByLabel(r.field).fill(name);
  await beforeAdd?.();
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  return offered;
}

export async function openCard(page: Page, view: Locator, text: string | null, kind: RosterKind, phone: boolean): Promise<Locator> {
  const cards = view.locator(phone ? '.csm-card' : '.cs-class-grid .cs-class-card');
  await (text === null ? cards.first() : cards.filter({ hasText: text })).click();
  const pop = page.getByRole('dialog', { name: `${kind} details` });
  await expect(pop).toBeVisible();
  return pop;
}

const SECTIONS = {
  Allies: { overview: /^Ally/, phone: '[data-tile="allies"]' },
  Inventory: { overview: /^Inventory/, phone: '[data-tile="weapons"]' },
  Story: { overview: /^Story/, phone: '[data-tile="story"]' },
  Achievements: { overview: /^Achievements/, phone: '.csf-more button:has-text("Achievements")' },
  Stats: { overview: /^Vitals/, phone: '.csf-more button:has-text("Stats")' },
} as const;

/** Opens a section that is a pop-out at both widths. */
export async function openSection(page: Page, section: keyof typeof SECTIONS, phone: boolean): Promise<Locator> {
  const s = SECTIONS[section];
  if (phone) {
    await page.locator('.csm-bar [data-tab="sheet"]').click();
    await page.locator(s.phone).click();
  } else {
    await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
    await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: s.overview }).click();
  }
  const view = page.getByRole('dialog', { name: new RegExp(`^${section}`) });
  await expect(view).toBeVisible();
  return view;
}

/** The phone's Sheet tab is the sheet itself, so the header with its name, title and pins is on the other tabs. */
export async function showHeader(page: Page, phone: boolean) {
  if (phone) await page.locator('.csm-bar [data-tab="quests"]').click();
}

export async function closeAll(page: Page) {
  for (let i = 0; i < 5 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Settings, then the file picker. The picker is behind Restore. */
export async function importSheet(page: Page, sheet: object, phone: boolean) {
  if (phone) await page.locator('.csm-bar [data-tab="sheet"]').click();
  await page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csm-settings:visible').first().click();
  const settings = page.locator('.cs-modal');
  await settings.getByRole('button', { name: /^Restore/ }).click();
  await settings.locator('input[type="file"]').setInputFiles({
    name: 'robin.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sheet)),
  });
}

/** The shared ideas never open by themselves, so these tests need a player with their own late list that does. */
const ownEvening = {
  id: 'night-winddown', title: 'Lights out soon', startTime: '22:30', endTime: '04:00', enabled: true, autoPopup: true,
  activities: ['Reading', 'Brush teeth', 'Feed the goldfish', 'Lock the shed', 'Set an alarm'].map((title, i) => ({ id: `own-${i}`, title })),
};

/** Opens Steve's sheet, gives it that list and leaves the app on a page that has not loaded it yet. */
export async function giveOwnEvening(page: Page) {
  await page.goto('/?demo=steve');
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Steve"');
  // Away from the app first, so nothing it saves can land on top.
  await page.route('**/seed', (r) => r.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,"><title>Seed</title>' }));
  await page.goto('/seed');
  await page.evaluate((menu) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('character_sheet_v2');
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      const kv = tx.objectStore('kv');
      const get = kv.get('sheet');
      get.onsuccess = () => kv.put({ ...get.result, activityMenus: [menu] }, 'sheet');
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), ownEvening);
}

/** A blank sheet of your own, past the first steps, which have a phone's screen to themselves. */
export async function startBlank(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Quick picks' }).click();
  await page.getByRole('region', { name: 'Start your sheet' }).getByRole('button', { name: 'Start blank' }).click();
}

/** How many steps the open tour has. The phone's has one more, for Compass. */
export async function tourLength(page: Page): Promise<number> {
  const words = await page.getByText(/^Step 1 of \d+$/).textContent();
  return Number(words!.trim().split(' ').pop());
}
