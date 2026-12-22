import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-149: Watcher folded into Monk. A fictional saved player, built from the Steve example,
 * still carries the archived stock Watcher title next to a custom and an earned title. Skills shows Monk once
 * with the catalogue motto, Rumination counts Monk only, and neither title control offers Watcher, while the
 * saved titles list keeps it. Fictional data only; no personal routes.
 */
test.use({ actionTimeout: 8_000 });

type Page = import('@playwright/test').Page;

const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
// Renamed, so the example-only roster clean-up (steveRoster.ts) leaves it alone, as for a real player.
const archived = {
  ...steve,
  name: 'Robin',
  title: 'Watcher',
  titles: [...steve.titles, 'Watcher', 'Lantern Keeper'],
  earnedTitles: [{ id: 'robin-earned-steady', name: 'Steady Hand', why: 'Kept a fictional promise', source: 'fixture', earnedAt: '2026-09-18' }],
};

async function importArchived(page: Page) {
  await page.goto('/', { waitUntil: 'load' });
  await page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csf-more button:has(img[src*="uiSettings"]):visible').first().click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('.cs-modal input[type="file"]').setInputFiles({
    name: 'robin.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archived)),
  });
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
  await closeAll(page);
}

async function closeAll(page: Page) {
  for (let i = 0; i < 5 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function openSection(page: Page, link: string, destination: string) {
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: new RegExp('^' + link) }).click();
  const view = page.getByRole('dialog', { name: new RegExp('^' + destination) });
  await expect(view).toBeVisible();
  return view;
}

test.describe('Monk title retirement (CS-149)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone width');
  });

  test('Monk title retirement: Skills shows Monk once with its motto and Rumination counts Monk only', async ({ page }) => {
    await importArchived(page);

    const skills = await openSection(page, 'Strongest skills', 'Skills');
    const monk = skills.locator('.cs-class-grid .cs-class-card', { hasText: 'Monk' });
    await expect(monk).toHaveCount(1);
    await expect(skills).not.toContainText('Watcher');
    await monk.click();
    const drawer = page.getByRole('dialog', { name: 'skill details' });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('“Stay with it”');
    // Glossary definition is unchanged.
    await expect(drawer).toContainText('Give a moment, a feeling or a difficult process time to unfold');
    await closeAll(page);

    const enemies = await openSection(page, 'Enemy', 'Enemies');
    await expect(enemies).not.toContainText('Watcher');
    await enemies.locator('.cs-class-grid .cs-class-card', { hasText: 'RUMINATION' }).click();
    const ghost = page.getByRole('dialog', { name: 'enemy details' });
    await expect(ghost).toBeVisible();
    await expect(ghost).toContainText('Counter · Monk');
    await expect(ghost).not.toContainText('Watcher');
    await closeAll(page);
  });

  test('Monk title retirement: picker and quick buttons drop Watcher and keep custom, earned and saved titles', async ({ page }) => {
    await importArchived(page);

    await page.locator('.cs-featured-title-btn:visible, .csm-title:visible').first().click();
    const modal = page.getByRole('dialog', { name: 'Achievements and Titles' });
    await expect(modal).toBeVisible();
    const picker = modal.getByRole('combobox', { name: 'Select active title' });
    await expect(picker.locator('option', { hasText: 'Watcher' })).toHaveCount(0);
    await expect(picker.locator('option', { hasText: 'Monk' })).toHaveCount(1);
    await expect(modal.getByRole('button', { name: 'Watcher', exact: true })).toHaveCount(0);

    // The existing choice is retained without letting it be chosen again.
    await expect(picker).toHaveValue('Watcher');
    await expect(picker.locator('option:checked')).toBeDisabled();
    expect(JSON.parse(await savedSheetJson(page)).title).toBe('Watcher');

    // Custom title, through the picker then the quick button.
    await picker.selectOption('Lantern Keeper');
    await expect.poll(() => savedSheetJson(page), { timeout: 5_000 }).toContain('"title":"Lantern Keeper"');
    await modal.getByRole('button', { name: 'Monk', exact: true }).click();
    await expect.poll(() => savedSheetJson(page), { timeout: 5_000 }).toContain('"title":"Monk"');
    const custom = modal.getByRole('button', { name: 'Lantern Keeper', exact: true });
    await custom.click();
    await expect(custom).toHaveClass(/cs-btn-gold/);
    await expect(picker).toHaveValue('Lantern Keeper');

    // Earned title stays wearable.
    const earned = modal.getByRole('button', { name: /Steady Hand/ });
    await earned.click();
    await expect(earned).toHaveAttribute('aria-pressed', 'true');

    // The saved list keeps the archived title; only the display drops it.
    const saved = JSON.parse(await savedSheetJson(page)) as { titles: string[]; title: string };
    expect(saved.titles).toContain('Watcher');
    expect(saved.titles).toContain('Lantern Keeper');
    expect(saved.title).toBe('Lantern Keeper');
    await expect(modal).not.toContainText('Watcher');
  });
});
