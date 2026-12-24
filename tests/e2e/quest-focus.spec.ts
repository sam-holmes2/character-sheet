import type { Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { asOwnSheet } from './ownSheet';
import { showHeader } from './sections';

/**
 * CS-489: keyboard focus on a dashboard Quest button stays clear of the header, section tabs, floating status
 * and dock (CS-488 method). On the fictional Steve demo at 320 and 390 (phone shell) and 601, 741 and 1440
 * (desktop), with synthetic AI usage from three providers and again with usage absent, and at 320x568 with a
 * 32px root: from the element before the first Quest button, Tab reaches every visible Quest button in order,
 * and Shift+Tab from the element after the last reaches them in reverse. After each key, with no scrolling by
 * the test, the focused button's centre and both vertical edges are the topmost element there (at the 32px
 * root, centre and top edge for a button taller than the room above the status stack). Mouse focus
 * does not scroll, and focus alone changes nothing in the saved sheet.
 */
const ACTION = 8_000;
// The service worker would answer repeat loads itself, past the stubbed usage routes.
test.use({ actionTimeout: ACTION, serviceWorkers: 'block' });

const soon = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
// Fictional readings only: no account, profile or usage file is read.
const ENTRIES = ['claude-personal', 'claude-work', 'codex'].map((id, i) => ({
  id, label: ['Personal', 'Work', 'Codex'][i], fiveHourUsed: [0, 25, 100][i], weekUsed: [null, 100, 0][i],
  status: i === 0 ? 'stale' : 'ok', credits: i === 2 ? 12345 : null, ageSec: 5, fiveHourReset: soon(2), weekReset: soon(72),
}));

async function open(page: Page, usage: boolean, width: number, height: number, rootPx?: number) {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await asOwnSheet(page); // usage is off on Steve
  await page.route('**/__capabilities', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ aiUsage: usage }) }));
  await page.route('**/__local-ai-usage.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ entries: ENTRIES }) }));
  await page.setViewportSize({ width, height });
  // The capability probe precedes the first usage reading; page load alone waits for neither.
  const ready = page.waitForResponse(usage ? '**/__local-ai-usage.json' : '**/__capabilities', { timeout: 10_000 });
  await page.goto('/', { waitUntil: 'load', timeout: ACTION });
  await ready.catch(() => undefined);
  await showHeader(page, width <= 600);
  if (rootPx) await page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px`; }, rootPx);
  await page.evaluate(() => document.fonts.ready);
  if (usage) await expect(page.getByTestId('ai-usage-strip'), `${width}x${height} usage strip`).toHaveCount(1);
  const selector = width <= 600 ? '.csm-quest button' : '.cs-quest-row button, .cs-later-item button';
  await expect(page.locator(selector).first()).toBeVisible();
  return selector;
}

type Step = { index: number; covered: boolean; topEdge: boolean; bottomEdge: boolean; height: number; blocker: string | null };

async function walk(page: Page, selector: string, reverse: boolean) {
  const count = await page.evaluate(({ sel, reverse }) => {
    const usable = (n: HTMLElement) => n.tabIndex >= 0 && !(n as HTMLButtonElement).disabled && n.getClientRects().length > 0 && !n.closest('[inert]');
    const all = [...document.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,[tabindex]')].filter(usable);
    const items = all.filter((n) => n.matches(sel));
    const anchor = reverse ? all[all.indexOf(items.at(-1)!) + 1] : all[all.indexOf(items[0]) - 1];
    anchor.scrollIntoView({ block: 'center', behavior: 'instant' });
    anchor.focus({ preventScroll: true });
    return items.length;
  }, { sel: selector, reverse });
  const dates = await page.locator('input[type="date"]').count();
  const seen: Step[] = [];
  for (let i = 0; i < count + 20 + dates * 6 && seen.length < count; i += 1) {
    await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab');
    const step = await page.evaluate(async (sel) => {
      const n = document.activeElement as HTMLElement | null;
      if (!n?.matches(sel)) return null;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = n.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const hit = (y: number) => n.contains(document.elementFromPoint(x, y));
      const top = document.elementFromPoint(x, r.top + r.height / 2);
      return {
        index: [...document.querySelectorAll(sel)].indexOf(n),
        covered: !hit(r.top + r.height / 2),
        topEdge: !hit(r.top + 3),
        bottomEdge: !hit(r.bottom - 3),
        height: Math.round(r.height),
        blocker: hit(r.top + r.height / 2) ? null : (top?.className?.toString() || 'outside viewport'),
      };
    }, selector);
    if (step) seen.push(step);
  }
  return { count, seen };
}

test.describe('Quest focus (CS-489)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Quest focus: every Quest button reached both ways with centre and edges clear of header, tabs and dock', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const phone = testInfo.project.name === 'mobile-chromium';
    const cases = phone
      ? [[320, 839], [390, 839], [320, 568, 32]] as const
      : [[601, 900], [741, 1218], [1440, 900]] as const;
    let saved: string | undefined;
    const log: Record<string, unknown> = {};

    for (const [width, height, rootPx] of cases as readonly (readonly [number, number, number?])[]) {
      for (const usage of [true, false]) {
        const where = `${width}x${height}${rootPx ? ` root ${rootPx}px` : ''} usage ${usage ? 'synthetic' : 'absent'}`;
        const selector = await open(page, usage, width, height, rootPx);
        saved ??= await savedSheetJson(page);
        const orders: number[][] = [];
        for (const reverse of [false, true]) {
          const { count, seen } = await walk(page, selector, reverse);
          const dir = reverse ? 'Shift+Tab' : 'Tab';
          expect(count, `${where}: Quest buttons`).toBeGreaterThanOrEqual(4);
          expect.soft(new Set(seen.map((s) => s.index)).size, `${where} ${dir}: every Quest button reached`).toBe(count);
          // Known gap at a 32px root: the phone status stack leaves less room than a ~254px Quest button, so only
          // its centre and top edge can be cleared; the clipped bottom edges are recorded, not failed.
          const tooTall = seen.filter((s) => rootPx && s.bottomEdge && !s.topEdge && !s.covered);
          const bad = seen.filter((s) => !tooTall.includes(s) && (s.covered || s.topEdge || s.bottomEdge))
            .map((s) => `#${s.index} ${s.covered ? `centre under ${s.blocker}` : s.topEdge ? 'top edge clipped' : 'bottom edge clipped'}`);
          expect.soft(bad, `${where} ${dir}: focused buttons covered`).toEqual([]);
          if (bad.length) await page.screenshot({ path: testInfo.outputPath(`quest-focus-${width}-${usage}-${reverse}.png`) });
          orders.push(seen.map((s) => s.index));
          log[`${where} ${dir}`] = { count, reached: seen.length, covered: bad, bottomClippedTooTall: tooTall.map((s) => `#${s.index} ${s.height}px`) };
        }
        expect.soft(orders[1], `${where}: reverse order mirrors forward order`).toEqual([...orders[0]].reverse());
      }
      if (!rootPx) await page.screenshot({ path: testInfo.outputPath(`quest-focus-${width}.png`) });
    }

    // Pointer focus leaves the scroll position alone.
    const selector = await open(page, true, phone ? 390 : 1440, phone ? 700 : 900);
    // A half-covered button, which keyboard focus would scroll clear. Focus from code counts as the keyboard in Chrome, so press it.
    const at = await page.evaluate((sel) => {
      const all = [...document.querySelectorAll<HTMLElement>(sel)];
      for (const [index, n] of all.entries()) {
        const on = (y: number, r: DOMRect) => n.contains(document.elementFromPoint(r.left + r.width / 2, y));
        window.scrollTo(0, n.getBoundingClientRect().top + window.scrollY - window.innerHeight);
        for (let i = 0; i < 300; i += 1) {
          const r = n.getBoundingClientRect();
          if (on(r.top + r.height / 2, r)) {
            if (on(r.bottom - 3, r)) break;
            return { index, x: r.left + r.width / 2, y: r.top + r.height / 2, scrollY: window.scrollY };
          }
          window.scrollBy(0, 2);
        }
      }
      return null;
    }, selector);
    expect(at, 'a Quest button half under the dock').not.toBeNull();
    await page.mouse.move(at!.x, at!.y);
    await page.mouse.down();
    const after = await page.evaluate(async ({ sel, index }) => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { focused: document.activeElement === document.querySelectorAll(sel)[index], scrollY: window.scrollY };
    }, { sel: selector, index: at!.index });
    // Let go elsewhere, so nothing is clicked.
    await page.mouse.move(1, 1);
    await page.mouse.up();
    expect(after, 'a press focuses the button and does not scroll').toEqual({ focused: true, scrollY: at!.scrollY });

    expect(await savedSheetJson(page), 'focus alone saves nothing').toBe(saved);
    await testInfo.attach('quest-focus', { body: JSON.stringify(log, null, 2), contentType: 'application/json' });
  });
});
