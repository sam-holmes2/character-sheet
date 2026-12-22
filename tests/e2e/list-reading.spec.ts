import { coreItemFor } from '../../src/domain/armoury';
import type { InventoryItem } from '../../src/domain/types';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-471: the Allies and Inventory pop-outs read at 16px with 44px buttons (CS-470 trial, scoped in
 * src/ui/modals/listReading.css). At 320 and 390 (phone project) and 741 and 1440 (desktop project), on an
 * isolated fictional copy of Steve with default names and again with every name long and unbroken: every
 * visible HTML text node in the pop-out is at least 16px, stays inside its button, card, column or panel and
 * overlaps no other line or art in its scroll region; every button is at least 44px on both axes, inside the
 * pop-out, overlaps no other button and is the topmost element at its centre; no list container scrolls
 * sideways. Art and SVG plot geometry match the same page with the CS-471 rules removed. Ally and gear
 * details open and close by keyboard, and by touch on the phone, with the saved sheet unchanged. Overlap means
 * two boxes intersecting by over one pixel on both axes (CS-430 method); text may cross a box edge by 2px.
 */
const ACTION = 8_000;
const FLOOR = 16;
const TARGET = 44;
test.use({ actionTimeout: ACTION });

const LISTS = [
  { title: 'Allies', overview: /^Ally/ },
  { title: 'Inventory', overview: /^Inventory/ },
] as const;
const LONG = 'GuardianOfTheNorthernPass and the Lantern Bearer';
const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
// Renamed so the example-only roster clean-up leaves the fictional copy alone.
const base = { ...steve, name: 'Robin' };
const variants = {
  default: base,
  long: {
    ...base,
    allies: base.allies.map((a: { name: string }, i: number) => ({ ...a, name: `${LONG} ${i + 1}` })),
    // Custom names lose catalogue art unless the original icon is explicitly retained.
    inventory: base.inventory.map((g: InventoryItem, i: number) => ({ ...g, gearArt: coreItemFor(g.kind, g.name)?.icon, name: `${LONG} ${i + 1}` })),
  },
} as const;

async function importFixture(page: Page, sheet: object, marker: string) {
  await page.goto('/', { waitUntil: 'load', timeout: ACTION });
  await page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csf-more button:has(img[src*="uiSettings"]):visible').first().click();
  await page.locator('.cs-modal input[type="file"]').setInputFiles({
    name: 'robin.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain(marker);
}

/** Opens one list from the Character Sheet overview, the route both phone and desktop share. */
async function openList(page: Page, list: (typeof LISTS)[number]) {
  const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
  if (!(await overview.isVisible())) await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await overview.getByRole('button', { name: list.overview }).click();
  const dialog = page.locator(`.cs-backdrop-fullscreen[role="dialog"][aria-label~="${list.title}"]`);
  await expect(dialog.locator('.cs-portrait-frame, .cs-gear-art').first()).toBeVisible();
  return dialog;
}

/** CS-470's list audit: text, buttons, overflow and hit testing in one pass, then art and plot geometry. */
async function measure(dialog: Locator) {
  return dialog.locator('.cs-fullscreen-modal').evaluate(async (root) => {
    const inEditor = (n: Element) => n.closest('.cs-fullscreen-modal .cs-backdrop') !== null;
    const all = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)]
      .filter((n) => !inEditor(n) && n.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
    const rect = (n: Element) => n.getBoundingClientRect();
    const font = (n: Element) => parseFloat(getComputedStyle(n).fontSize);
    const tag = (n: Element) => `${n.localName}.${n.closest('[class]')?.classList[0] ?? '-'}`;
    await document.fonts.ready;
    const images = all('.cs-portrait-frame, .cs-gear-art') as HTMLImageElement[];
    await Promise.all(images.map((i) => i.decode().catch(() => undefined)));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const texts: [HTMLElement, Range][] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const t = walker.currentNode;
      const parent = t.parentElement;
      if (!parent || !t.textContent?.trim() || parent.closest('svg,style,script,.sr-only,[hidden]') || inEditor(parent)) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      if (range.getBoundingClientRect().width && parent.checkVisibility({ visibilityProperty: true })) texts.push([parent, range]);
    }
    const buttons = all('button') as HTMLButtonElement[];
    const issues: string[] = [];
    const panel = rect(root);
    // Gear lists scroll on their own; compare content only within the same scroll region.
    const region = (n: Element) => n.closest('.cs-inventory-list');
    const overlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1;
    const lines: [Range, DOMRect, HTMLElement][] = [];
    for (const [n, range] of texts) {
      const label = `${tag(n)} "${(n.textContent ?? '').trim().slice(0, 30)}"`;
      if (font(n) < 16) issues.push(`small text ${font(n)}px ${label}`);
      const owner = n.closest('button,article,.cs-inventory-col,.cs-panel');
      const box = owner ? rect(owner) : panel;
      for (const r of range.getClientRects()) {
        if (!r.width) continue;
        if (r.left < Math.max(panel.left, box.left) - 2 || r.right > Math.min(panel.right, box.right) + 2 ||
          (owner && (r.top < box.top - 2 || r.bottom > box.bottom + 2))) issues.push(`text outside ${label}`);
        if (lines.some(([other, b, o]) => region(n) === region(o) && other !== range && overlap(r, b))) issues.push(`text overlap ${label}`);
        if (images.some((i) => region(n) === region(i) && overlap(r, rect(i)))) issues.push(`art overlap ${label}`);
        lines.push([range, r, n]);
      }
    }
    const targets = buttons.map((b) => {
      const r = rect(b);
      return { text: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 30), width: r.width, height: r.height };
    });
    for (const [i, b] of buttons.entries()) {
      const r = rect(b);
      const label = `button "${targets[i].text}"`;
      if (r.width < 43.99 || r.height < 43.99) issues.push(`small target ${r.width.toFixed(1)}x${r.height.toFixed(1)} ${label}`);
      if (buttons.slice(0, i).some((o) => region(o) === region(b) && overlap(r, rect(o)))) issues.push(`target overlap ${label}`);
      if (r.left < panel.left - 1 || r.right > panel.right + 1) issues.push(`target outside ${label}`);
    }
    for (const n of [root, ...all('article,button,.cs-inventory-list,.cs-allies-grid,.cs-inventory-cols,.cs-inventory-col,.cs-inventory-name')]) {
      if (n.clientWidth && n.scrollWidth > n.clientWidth + 1) issues.push(`overflow ${tag(n)}`);
    }
    const scrolls = [root, ...root.querySelectorAll<HTMLElement>('*')].filter((n) => n.scrollHeight > n.clientHeight).map((n) => [n, n.scrollTop] as const);
    const enabled = buttons.filter((b) => !b.disabled);
    for (const b of enabled) {
      b.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = rect(b);
      if (!b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) issues.push(`blocked ${tag(b)} "${b.textContent?.trim().slice(0, 30)}"`);
    }
    for (const [n, y] of scrolls) n.scrollTop = y;
    return {
      texts: texts.length,
      minText: Math.min(...texts.map(([n]) => font(n))),
      buttons: buttons.length,
      enabled: enabled.length,
      minTarget: { width: Math.min(...targets.map((t) => t.width)), height: Math.min(...targets.map((t) => t.height)) },
      issues,
    };
  });
}

/** Art and SVG plot boxes, read without scrolling so the two states compare like for like. */
async function geometry(dialog: Locator) {
  return dialog.locator('.cs-fullscreen-modal').evaluate((root) => {
    const keep = (n: Element) => n.closest('.cs-fullscreen-modal .cs-backdrop') === null;
    const art = [...root.querySelectorAll<HTMLImageElement>('.cs-portrait-frame, .cs-gear-art')].filter(keep).map((i) => {
      const r = i.getBoundingClientRect();
      const s = getComputedStyle(i);
      return [Math.round(r.width * 100) / 100, Math.round(r.height * 100) / 100, s.objectFit, s.objectPosition, i.naturalWidth];
    });
    const plots = [...root.querySelectorAll('svg.cs-quadrant-svg')].filter(keep).map((s) => {
      const r = s.getBoundingClientRect();
      return [Math.round(r.width * 100) / 100, Math.round(r.height * 100) / 100];
    });
    return { art, plots };
  });
}

/** Removes the CS-471 rules from the live stylesheet, or puts them back. Matches by their dialog scope. */
async function toggleListReading(page: Page, on: boolean) {
  return page.evaluate((on) => {
    const w = window as unknown as { __cs471?: [CSSStyleSheet, number, string][] };
    if (on) {
      for (const [sheet, index, text] of (w.__cs471 ?? []).reverse()) sheet.insertRule(text, index);
      w.__cs471 = [];
      return 0;
    }
    const removed: [CSSStyleSheet, number, string][] = [];
    for (const sheet of [...document.styleSheets]) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (let i = rules.length - 1; i >= 0; i -= 1) {
        const rule = rules[i];
        if (rule instanceof CSSStyleRule && /cs-backdrop-fullscreen\[aria-label~?="?(Allies|Inventory)"?\]/.test(rule.selectorText)) {
          removed.push([sheet, i, rule.cssText]);
          sheet.deleteRule(i);
        }
      }
    }
    w.__cs471 = removed;
    return removed.length;
  }, on);
}

/** Activates a control the way the project's reader would: a tap on touch, a click otherwise. */
async function press(control: Locator, touch: boolean) {
  await control.scrollIntoViewIfNeeded();
  if (touch) await control.tap();
  else await control.click();
}

/** Opens a detail editor and closes it again by keyboard (Enter, Escape) and by touch or click (Cancel). */
async function openAndClose(page: Page, dialog: Locator, opener: Locator, editorName: string, touch: boolean, where: string) {
  const editor = page.getByRole('dialog', { name: editorName, exact: true });
  await opener.scrollIntoViewIfNeeded();
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(editor, `${where}: Enter opens ${editorName}`).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor, `${where}: Escape closes ${editorName}`).toBeHidden();
  await expect(dialog, `${where}: Escape leaves the list open`).toBeVisible();
  await press(opener, touch);
  await expect(editor, `${where}: ${touch ? 'tap' : 'click'} opens ${editorName}`).toBeVisible();
  await press(editor.getByRole('button', { name: 'Cancel', exact: true }).first(), touch);
  await expect(editor, `${where}: Cancel closes ${editorName}`).toBeHidden();
  await expect(dialog, `${where}: Cancel leaves the list open`).toBeVisible();
}

test.describe('Ally and Inventory reading (CS-471)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Ally and Inventory reading: lists read at 16px with 44px buttons, art unchanged, details open and close without saving', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [741, 1440];
    const height = phone ? 839 : 900;
    const sizes: Record<string, unknown> = {};
    page.on('dialog', (d) => d.accept());

    for (const [variant, sheet] of Object.entries(variants)) {
      await importFixture(page, sheet, variant === 'long' ? `"name":"${LONG} 1"` : '"name":"Robin"');
      for (const width of widths) {
        await page.setViewportSize({ width, height });
        await page.goto('/', { waitUntil: 'load', timeout: ACTION });
        await page.evaluate(() => document.fonts.ready);
        for (const list of LISTS) {
          const where = `${list.title} ${variant} ${width}px`;
          const dialog = await openList(page, list);
          await expect(dialog.locator('.cs-ally-card strong, .cs-inventory-name').first()).toContainText(variant === 'long' ? LONG : /\S/);

          const m = await measure(dialog);
          expect(m.texts, `${where}: text measured`).toBeGreaterThan(0);
          expect(m.buttons, `${where}: buttons measured`).toBeGreaterThan(0);
          expect.soft(m.minText, `${where}: smallest text px`).toBeGreaterThanOrEqual(FLOOR);
          expect.soft(m.minTarget.width, `${where}: narrowest button`).toBeGreaterThanOrEqual(TARGET - 0.01);
          expect.soft(m.minTarget.height, `${where}: shortest button`).toBeGreaterThanOrEqual(TARGET - 0.01);
          expect.soft(m.issues, `${where}: text, target, overflow and hit issues`).toEqual([]);

          // Art and plots are the same with and without the CS-471 rules.
          const styled = await geometry(dialog);
          const removed = await toggleListReading(page, false);
          expect(removed, `${where}: CS-471 rules found in the live stylesheet`).toBeGreaterThan(0);
          const plain = await geometry(dialog);
          await toggleListReading(page, true);
          expect(styled.art.length, `${where}: art measured`).toBeGreaterThan(0);
          expect.soft(styled.art, `${where}: art geometry unchanged`).toEqual(plain.art);
          expect.soft(styled.plots, `${where}: plot geometry unchanged`).toEqual(plain.plots);
          sizes[where] = { ...m, issues: m.issues.length, art: styled.art, plots: styled.plots, rulesRemovedForBaseline: removed };

          await page.screenshot({ path: testInfo.outputPath(`list-reading-${list.title}-${variant}-${width}.png`) });

          if (variant === 'default') {
            const saved = await savedSheetJson(page);
            if (list.title === 'Allies') {
              await openAndClose(page, dialog, dialog.getByRole('button', { name: 'Edit', exact: true }).first(), 'Edit Ally', phone, where);
            } else {
              await openAndClose(page, dialog, dialog.locator('.cs-inventory-item').first(), 'Edit Inventory Item', phone, where);
            }
            expect(await savedSheetJson(page), `${where}: closing details saves nothing`).toBe(saved);
          }

          // Close the list: Escape for Allies, the Close button for Inventory.
          if (list.title === 'Allies') await page.keyboard.press('Escape');
          else await press(dialog.getByRole('button', { name: /^Close/ }), phone);
          await expect(dialog, `${where}: list closes`).toBeHidden();
        }
      }
    }

    const file = testInfo.outputPath('list-reading-sizes.json');
    writeFileSync(file, JSON.stringify(sizes, null, 2));
    await testInfo.attach('list-reading-sizes', { path: file, contentType: 'application/json' });
  });
});
