import { expect, test } from './fixtures';
import { showHeader } from './sections';

/**
 * CS-159: every v2 panel opened from the keyboard is a modal dialog, takes focus on open and hands it
 * back to its launcher on Escape. The demo build also activates its service worker without an error.
 * Fictional Steve demo sheet only. a11y.spec.ts keeps the axe scan; nested pop-outs stay covered by
 * drawer-popouts.spec.ts and editor-popouts.spec.ts.
 */
test.use({ actionTimeout: 8_000 });

type Page = import('@playwright/test').Page;
type Locator = import('@playwright/test').Locator;
type Panel = { name: string; launcher: (page: Page) => Locator };

const tab = (id: string) => (page: Page) => page.locator(`.cs-section-tab[data-tab="${id}"]`);
const dock = (label: string) => (page: Page) => page.locator('.cs-dock-btn', { hasText: label });
const phoneSection = (label: string) => (page: Page) =>
  page.locator('.csf-tiles button, .csf-more button', { has: page.getByText(label, { exact: true }) });
const sheetButton = (page: Page) => page.getByRole('button', { name: 'Open Character Sheet', exact: true });

const DESKTOP: Panel[] = [
  { name: 'Character Sheet', launcher: sheetButton },
  ...['quests', 'skills', 'enemies', 'inventory', 'allies', 'achievements', 'story', 'stats', 'counters'].map((id) => ({
    name: `Section ${id}`,
    launcher: tab(id),
  })),
  { name: 'Check-in', launcher: (page) => page.locator('.cs-hud-header').getByRole('button', { name: /^Check-in/ }) },
  { name: 'Workout', launcher: dock('Move') },
  { name: 'Settings', launcher: dock('Settings') },
];

const PHONE: Panel[] = [
  { name: 'Character Sheet', launcher: sheetButton },
  ...['Weapons', 'Armor', 'Allies', 'Achievements', 'Story', 'Stats', 'Counters', 'Workout'].map((label) => ({
    name: `Section ${label}`,
    launcher: phoneSection(label),
  })),
  { name: 'Settings', launcher: (page) => page.locator('.csm-settings') },
];

const MODAL = '[role="dialog"][aria-modal="true"], dialog[open]';

async function ready(page: Page, phone: boolean) {
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.locator(phone ? '.csm-bar' : '.cs-hud-header')).toBeVisible();
}

async function expectModalDialog(dialog: Locator) {
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(/\S/);
  // A native <dialog> opened with showModal() is modal without aria-modal; everything else must declare it.
  const modal = await dialog.evaluate((el) =>
    el instanceof HTMLDialogElement ? el.matches(':modal') : el.getAttribute('role') === 'dialog' && el.getAttribute('aria-modal') === 'true',
  );
  expect(modal, 'panel is a modal dialog').toBe(true);
  await expect
    .poll(() => dialog.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== document.body), {
      message: 'focus moves into the panel on open',
      timeout: 8_000,
    })
    .toBe(true);
}

test.describe('Dialog focus return', () => {
  for (const viewport of ['desktop', 'phone'] as const) {
    const panels = viewport === 'desktop' ? DESKTOP : PHONE;
    for (const panel of panels) {
      test(`${viewport}: ${panel.name} is a modal dialog that takes and returns focus`, async ({ page, isMobile }) => {
        test.skip(isMobile !== (viewport === 'phone'), `${viewport} matrix runs on its own project`);
        await ready(page, isMobile);
        if (panel.name === 'Character Sheet') await showHeader(page, isMobile);

        const launcher = panel.launcher(page);
        await launcher.focus();
        await expect(launcher).toBeFocused();
        await page.keyboard.press('Enter');

        const dialog = page.locator(MODAL).last();
        await expectModalDialog(dialog);

        await page.keyboard.press('Escape');
        await expect(page.locator(MODAL)).toHaveCount(0);
        await expect(launcher).toBeFocused();
      });
    }
  }

  for (const [panel, label] of [['Skills', 'Strongest skills'], ['Achievements', 'Achievements']] as const) {
    test(`Sheet overview returns focus after ${panel}`, async ({ page, isMobile }) => {
      await ready(page, isMobile);
      await showHeader(page, isMobile);
      const launcher = sheetButton(page);
      for (const exit of ['Escape', 'Close']) {
        await launcher.press('Enter');
        const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
        await overview.getByRole('button', { name: new RegExp('^' + label) }).press('Enter');
        const destination = page.getByRole('dialog', { name: new RegExp('^' + panel) });
        await expectModalDialog(destination);
        if (exit === 'Escape') await page.keyboard.press('Escape');
        else await destination.getByRole('button', { name: /^Close/i }).first().press('Enter');
        await expect(page.locator(MODAL)).toHaveCount(0);
        await expect(launcher).toBeFocused();
      }
    });
  }

  test('Tab wraps past the final Quest date without skipping its segments', async ({ page, isMobile }) => {
    await ready(page, isMobile);
    await showHeader(page, isMobile);
    const launcher = sheetButton(page);
    await launcher.press('Enter');
    await page.getByRole('dialog', { name: 'Character Sheet' }).getByRole('button', { name: /^Main Quest/ }).press('Enter');
    const quests = page.getByRole('dialog', { name: /^Quests/ });
    const close = quests.getByRole('button', { name: /^Close/ }).first();
    const due = quests.locator('input[type=date]').last();
    const escaped = await quests.evaluateHandle(panel => {
      const outside: string[] = [];
      document.addEventListener('focusin', event => {
        if (event.target instanceof Element && !panel.contains(event.target)) outside.push(event.target.tagName);
      });
      return outside;
    });
    await close.press('Shift+Tab');
    await expect(due).toBeFocused();
    await due.focus();
    const original = await due.inputValue();
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('Tab');
      await expect(due).toBeFocused();
    }
    for (let i = 0; i < 3 && await due.evaluate(el => el === document.activeElement); i++) {
      await page.keyboard.press('Tab');
    }
    await expect(close).toBeFocused();
    await expect(due).toHaveValue(original);
    expect(await escaped.jsonValue()).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(launcher).toBeFocused();
  });

  test('the inner Ally editor wraps and closes before its parent panel', async ({ page, isMobile }) => {
    await ready(page, isMobile);
    await showHeader(page, isMobile);
    const launcher = sheetButton(page);
    await launcher.press('Enter');
    await page.getByRole('dialog', { name: 'Character Sheet' }).getByRole('button', { name: /^Ally/ }).press('Enter');
    const allies = page.getByRole('dialog', { name: /^Allies/ });
    await allies.getByRole('button', { name: '+ Add Ally' }).press('Enter');
    const editor = page.getByRole('dialog', { name: 'Add Ally' });
    const controls = editor.locator('button:enabled:visible, input:enabled:visible, textarea:enabled:visible');
    await controls.last().focus();
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Tab');
      await expect(controls.first()).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(controls.last()).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(allies).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(launcher).toBeFocused();
  });

  test('demo build activates its service worker with a clean console', async ({ page, context, isMobile }) => {
    const workerErrors: string[] = [];
    const watch = (sw: import('@playwright/test').Worker) =>
      sw.on('console', (msg) => {
        if (msg.type() === 'error') workerErrors.push(msg.text());
      });
    context.serviceWorkers().forEach(watch);
    context.on('serviceworker', watch);

    await ready(page, isMobile);
    const state = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((r) => setTimeout(() => r(null), 15_000)),
      ]);
      if (!reg?.active) return 'not registered';
      const sw = reg.active;
      if (sw.state !== 'activated') {
        await new Promise<void>((r) => sw.addEventListener('statechange', () => sw.state === 'activated' && r()));
      }
      return `${new URL(sw.scriptURL).pathname} ${sw.state}`;
    });
    expect(state).toBe('/sw.js activated');
    // Page console and pageerror are asserted empty by the shared verify gate after each test.
    expect(workerErrors, `service worker console errors: ${workerErrors.join(' | ')}`).toEqual([]);
  });
});
