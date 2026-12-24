import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { asOwnSheet } from './ownSheet';
import { FLOOR, TARGET, toggleRules } from './readingAudit';

/**
 * CS-487: the whole Inbox draft stays visible as Camp resizes (CS-486 trial, src/ui/workbench/inboxReading.css
 * plus InboxBar's width re-measure). A fictional three-bullet draft on Steve's demo goes 1440 to 741 to 601
 * and back: no bullet hides any text, values stay exact, draft text is 18px, actions 16px, every control 44px
 * and topmost at its centre once scrolled to (clear of the sticky header and floating status). Typing, Tab and
 * Shift+Tab still edit, grow and indent; enlarged text hides nothing; and with CSS content sizing removed the
 * fallback re-measure still shows every line. The sheet is not saved.
 */
const ACTION = 8_000;
test.use({ actionTimeout: ACTION });

const DRAFT = [
  { id: 'demo1', depth: 0, text: 'Pack a compass and the extra map for the long walk along the coast. '.repeat(4) },
  { id: 'demo2', depth: 1, text: 'Check the ferry departure time and find a sheltered place to stop for lunch. '.repeat(3) },
  { id: 'demo3', depth: 1, text: 'Find a new route home.' },
];
const STEPS = [[1440, 900], [741, 1218], [601, 800], [1440, 900]] as const;

async function measure(panel: Locator) {
  return panel.evaluate(async (p) => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = (n: Element) => n.getBoundingClientRect();
    const px = (n: Element) => parseFloat(getComputedStyle(n).fontSize);
    const buttons = [...p.querySelectorAll<HTMLButtonElement>('.cs-panel-title button, .cs-outline-row-actions button')];
    const areas = [...p.querySelectorAll<HTMLTextAreaElement>('textarea')];
    const blocked: string[] = [];
    for (const n of [...buttons, ...areas]) {
      n.scrollIntoView({ block: 'center', behavior: 'instant' });
      const b = box(n);
      if (!n.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))) blocked.push((n.getAttribute('aria-label') ?? n.textContent ?? '').trim().slice(0, 30));
    }
    p.scrollIntoView({ block: 'start', behavior: 'instant' });
    return {
      hidden: areas.map((a) => a.scrollHeight - a.clientHeight),
      values: areas.map((a) => a.value),
      buttonPx: Math.min(...buttons.map(px)),
      draftPx: Math.min(...areas.map(px)),
      small: [...buttons, ...areas].filter((n) => box(n).width < 43.99 || box(n).height < 43.99).map((n) => (n.getAttribute('aria-label') ?? n.textContent ?? '').trim().slice(0, 30)),
      sideways: Math.max(p.scrollWidth - p.clientWidth, ...areas.map((n) => n.scrollWidth - n.clientWidth)),
      blocked,
    };
  });
}

function check(m: Awaited<ReturnType<typeof measure>>, values: string[], where: string) {
  expect.soft(Math.max(...m.hidden), `${where}: draft text hidden in a bullet (px)`).toBeLessThanOrEqual(1);
  expect.soft(m.values, `${where}: draft values exact`).toEqual(values);
  expect.soft(m.draftPx, `${where}: draft px`).toBeGreaterThanOrEqual(18);
  expect.soft(m.buttonPx, `${where}: action px`).toBeGreaterThanOrEqual(FLOOR);
  expect.soft(m.small, `${where}: controls under ${TARGET}px`).toEqual([]);
  expect.soft(m.sideways, `${where}: sideways scroll`).toBeLessThanOrEqual(1);
  expect.soft(m.blocked, `${where}: controls covered at their centre`).toEqual([]);
}

async function depth(page: Page, index: number) {
  return page.locator('section[aria-label="Inbox"] .cs-outline-row').nth(index).evaluate((r) => (r as HTMLElement).style.paddingLeft);
}

test.describe('Inbox reading (CS-487)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Camp Inbox is the desktop dashboard panel');
  });

  test('Inbox reading: whole draft visible through resizes, 18px draft, 44px actions, edits and fallback sizing', async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    await asOwnSheet(page); // Steve has a draft place of his own
    await page.addInitScript((draft) => {
      if (!sessionStorage.getItem('cs487-seeded')) {
        localStorage.setItem('cs-inbox-outline-draft-v2', JSON.stringify(draft));
        sessionStorage.setItem('cs487-seeded', '1');
      }
    }, DRAFT);
    await page.goto('/', { waitUntil: 'load', timeout: ACTION });
    const panel = page.locator('section[aria-label="Inbox"]');
    await expect(panel.locator('textarea')).toHaveCount(3);
    const saved = await savedSheetJson(page);
    let values = DRAFT.map((d) => d.text);

    for (const [i, [width, height]] of STEPS.entries()) {
      await page.setViewportSize({ width, height });
      check(await measure(panel), values, `${width}px step ${i + 1}`);
      await page.screenshot({ path: testInfo.outputPath(`inbox-reading-${i + 1}-${width}.png`) });
    }

    // Typing grows the bullet; Tab indents and Shift+Tab outdents.
    await page.setViewportSize({ width: 741, height: 1218 });
    const last = panel.locator('textarea').nth(2);
    await last.click();
    await page.keyboard.press('End');
    const added = ' Then walk back along the cliffs before dark and note what changed.'.repeat(2);
    await page.keyboard.type(added);
    values = [values[0], values[1], values[2] + added];
    check(await measure(panel), values, '741px after typing');
    const before = await depth(page, 2);
    await last.focus();
    await page.keyboard.press('Shift+Tab');
    await expect.poll(() => depth(page, 2), { message: 'Shift+Tab outdents' }).not.toBe(before);
    await panel.locator('textarea').nth(2).focus();
    await page.keyboard.press('Tab');
    await expect.poll(() => depth(page, 2), { message: 'Tab indents' }).toBe(before);
    check(await measure(panel), values, '741px after indent and outdent');

    // Enlarged text.
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    check(await measure(panel), values, '741px enlarged');
    await page.screenshot({ path: testInfo.outputPath('inbox-reading-741-32px.png') });
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });

    // Fallback: without CSS content sizing, the width re-measure keeps every line visible.
    await page.setViewportSize({ width: 1440, height: 900 });
    const removed = await toggleRules(page, 'cs487', String.raw`textarea\.cs-outline-input`, false);
    expect(removed, 'content-sizing rule found').toBeGreaterThan(0);
    // An edit re-renders the outline, which measures every bullet as a browser without content sizing would.
    const first = panel.locator('textarea').first();
    await first.fill(values[0] + ' ');
    await first.fill(values[0]);
    for (const [width, height] of [[1440, 900], [741, 1218], [601, 800], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      const m = await measure(panel);
      expect.soft(Math.max(...m.hidden), `${width}px fallback: draft text hidden (px)`).toBeLessThanOrEqual(1);
      expect.soft(m.values, `${width}px fallback: values exact`).toEqual(values);
    }
    await toggleRules(page, 'cs487', '', true);

    expect(await savedSheetJson(page), 'editing the draft saves nothing to the sheet').toBe(saved);
  });
});
