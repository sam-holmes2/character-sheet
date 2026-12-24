import { writeFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { openSection } from './sections';
import { auditReading, enlargeText, FLOOR, press, TARGET, toggleRules } from './readingAudit';

/**
 * CS-483: the Story pop-out's header, view tabs, timeline toolbar, date range, legend and guidance read at
 * 16px with 44px buttons (CS-482 compact trial, scoped in src/ui/modals/storyControls.css). On the fictional
 * Steve demo at 320 and 390 (phone project) and 601, 741 and 1440 (desktop project): no small text, small,
 * blocked or overlapping buttons, or sideways scrolling, also with text enlarged to 32px. The chart box and
 * every SVG label's text, position and size match the same page with the CS-483 rules removed, and the visible
 * timeline at each CS-482 trial viewport is at least what the compact trial kept. Presets work by
 * keyboard and, on the phone, by touch; the view tabs switch and return; pan and zoom stay in
 * timeline-reading.spec.ts. Nothing is saved.
 */
const ACTION = 8_000;
test.use({ actionTimeout: ACTION });

const SCOPE = {
  text: '.cs-fullscreen-head, .cs-fullscreen-head *, .cs-stats-subnav *, .cs-life-toolbar *, .cs-life-legend, .cs-life-legend *, .cs-life-hint',
  buttons: '.cs-fullscreen-head button, .cs-stats-subnav button, .cs-life-toolbar button',
  noOverflow: '.cs-fullscreen-head, .cs-stats-subnav, .cs-life-toolbar, .cs-life-legend',
};
const RULES = String.raw`:has\(> \.cs-story-view\)`;
/** CS-482 trial viewports and the visible timeline its compact trial kept there, less 2px rounding. */
const TRIAL: Record<number, { height: number; visible: number }> = {
  320: { height: 568, visible: 134 },
  390: { height: 844, visible: 435 },
  601: { height: 900, visible: 453 },
  741: { height: 1218, visible: 598 },
  1440: { height: 900, visible: 509 },
};

async function openStory(page: Page) {
  await page.goto('/', { waitUntil: 'load', timeout: ACTION });
  await page.evaluate(() => document.fonts.ready);
  const dialog = await openSection(page, 'Story', page.viewportSize()!.width <= 600);
  await expect(dialog.locator('svg.cs-life-svg')).toBeVisible();
  await expect(dialog.locator('g.cs-life-period').first()).toBeAttached();
  return dialog;
}

/** Chart box, SVG label text, positions and sizes, and how much of the chart shows without scrolling. */
async function chart(root: Locator) {
  return root.evaluate((el) => {
    el.scrollTop = 0;
    const svg = el.querySelector('svg.cs-life-svg')!;
    const box = svg.getBoundingClientRect();
    return {
      box: [Math.round(box.width), Math.round(box.height)],
      labels: [...svg.querySelectorAll('text')].map((t) => [t.textContent, t.getAttribute('x'), t.getAttribute('y'), getComputedStyle(t).fontSize]),
      visible: Math.max(0, Math.round(Math.min(box.bottom, el.getBoundingClientRect().bottom, innerHeight) - box.top)),
    };
  });
}

test.describe('Story controls (CS-483)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Story controls: 16px labels and 44px buttons, chart geometry intact, presets and tabs by keyboard and touch', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [601, 741, 1440];
    const sizes: Record<string, unknown> = {};
    await page.addInitScript(() => localStorage.removeItem('cs-story-timeline-view'));
    let saved: string | undefined;

    for (const width of widths) {
      const where = `${width}px`;
      await page.setViewportSize({ width, height: TRIAL[width].height });
      const dialog = await openStory(page);
      const root = dialog.locator('> .cs-fullscreen-modal');
      saved ??= await savedSheetJson(page);
      await page.mouse.move(1, 1);

      const m = await auditReading(root, SCOPE);
      expect(m.texts, `${where}: text measured`).toBeGreaterThan(5);
      expect(m.buttons, `${where}: buttons measured`).toBeGreaterThan(8);
      expect.soft(m.minText, `${where}: smallest control text px`).toBeGreaterThanOrEqual(FLOOR);
      expect.soft(m.minTarget.width, `${where}: narrowest button`).toBeGreaterThanOrEqual(TARGET - 0.01);
      expect.soft(m.minTarget.height, `${where}: shortest button`).toBeGreaterThanOrEqual(TARGET - 0.01);
      expect.soft(m.issues, `${where}: text, target, overflow and hit issues`).toEqual([]);

      const styled = await chart(root);
      await page.screenshot({ path: testInfo.outputPath(`story-controls-${width}.png`) });
      const removed = await toggleRules(page, 'cs483', RULES, false);
      expect(removed, `${where}: CS-483 rules found in the live stylesheet`).toBeGreaterThan(0);
      const plain = await chart(root);
      await toggleRules(page, 'cs483', RULES, true);
      expect(styled.labels.length, `${where}: SVG labels measured`).toBeGreaterThan(3);
      expect.soft(styled.box, `${where}: chart box unchanged`).toEqual(plain.box);
      expect.soft(styled.labels, `${where}: SVG label text, positions and sizes unchanged`).toEqual(plain.labels);
      expect.soft(styled.visible, `${where}: visible timeline kept (was ${plain.visible}px)`).toBeGreaterThanOrEqual(TRIAL[width].visible);
      sizes[where] = { ...m, issues: m.issues.length, chart: styled.box, visible: styled.visible, visibleWithout: plain.visible };

      // Presets: keyboard everywhere, touch on the phone.
      const span = dialog.locator('.cs-life-span');
      const start = await span.textContent();
      const year = dialog.getByRole('button', { name: 'Year', exact: true });
      await year.focus();
      await page.keyboard.press('Enter');
      await expect(span, `${where}: Enter applies Year`).not.toHaveText(start ?? '');
      const afterYear = await span.textContent();
      await press(dialog.getByRole('button', { name: 'Month', exact: true }), phone);
      await expect(span, `${where}: ${phone ? 'tap' : 'click'} applies Month`).not.toHaveText(afterYear ?? '');
      await press(dialog.getByRole('button', { name: /Back$/ }), phone);
      await expect(span, `${where}: Back restores Year`).toHaveText(afterYear ?? '');

      // View tabs switch and return.
      const tabs = dialog.getByRole('navigation', { name: 'Story views' });
      await press(tabs.getByRole('button', { name: 'Journal', exact: true }), phone);
      await expect(dialog.locator('svg.cs-life-svg'), `${where}: Journal replaces the timeline`).toHaveCount(0);
      const timelineTab = tabs.getByRole('button', { name: 'Timeline', exact: true });
      await timelineTab.focus();
      await page.keyboard.press('Enter');
      await expect(dialog.locator('svg.cs-life-svg'), `${where}: Enter returns to the timeline`).toBeVisible();

      // Enlarged text wraps instead of clipping or scrolling sideways.
      const reset = await enlargeText(page, 32);
      const big = await auditReading(root, SCOPE);
      expect.soft(big.issues, `${where} enlarged: text, target, overflow and hit issues`).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`story-controls-${width}-32px.png`) });
      await reset();
      await page.keyboard.press('Escape');
    }
    expect(await savedSheetJson(page), 'presets and tabs save nothing').toBe(saved);

    const file = testInfo.outputPath('story-controls-sizes.json');
    writeFileSync(file, JSON.stringify(sizes, null, 2));
    await testInfo.attach('story-controls-sizes', { path: file, contentType: 'application/json' });
  });
});
