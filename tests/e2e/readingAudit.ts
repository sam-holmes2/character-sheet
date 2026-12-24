import type { Locator, Page } from '@playwright/test';

/**
 * Shared reading-floor audit for scoped CSS fixes (CS-430 method, as in list-reading.spec.ts).
 * Overlap means two boxes intersect by over one pixel on both axes; text may cross its owner's edge by 2px.
 */
export const FLOOR = 16;
export const TARGET = 44;

export interface AuditScope {
  /** Elements whose own text nodes must read at the floor. */
  text: string;
  /** Buttons that must be 44px targets, inside the panel, unblocked at their centre and not overlapping. */
  buttons: string;
  /** Owner box for text-outside checks. */
  owner?: string;
  /** Containers that must not scroll sideways (the root always is). */
  noOverflow?: string;
}

export interface AuditResult {
  texts: number;
  minText: number;
  buttons: number;
  minTarget: { width: number; height: number };
  issues: string[];
}

export async function auditReading(root: Locator, scope: AuditScope): Promise<AuditResult> {
  return root.evaluate(async (el, scope) => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const visible = (n: Element) => n.getClientRects().length > 0 && n.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const rect = (n: Element) => n.getBoundingClientRect();
    const font = (n: Element) => parseFloat(getComputedStyle(n).fontSize);
    const tag = (n: Element) => `${n.localName}.${n.closest('[class]')?.classList[0] ?? '-'}`;
    const overlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1;
    const panel = rect(el);
    const issues: string[] = [];

    const owners = [...el.querySelectorAll(scope.text)].filter(visible);
    const lines: [DOMRect, Text][] = [];
    let count = 0;
    let minText = Infinity;
    for (const n of owners) {
      for (const c of n.childNodes) {
        if (c.nodeType !== 3 || !c.textContent?.trim() || (c.parentElement && c.parentElement.closest('svg,.sr-only,[hidden]'))) continue;
        const range = document.createRange();
        range.selectNodeContents(c);
        if (!range.getBoundingClientRect().width) continue;
        count += 1;
        minText = Math.min(minText, font(n));
        const label = `${tag(n)} "${c.textContent.trim().slice(0, 30)}"`;
        if (font(n) < 16) issues.push(`small text ${font(n)}px ${label}`);
        const owner = scope.owner ? n.closest(scope.owner) : null;
        const box = owner ? rect(owner) : panel;
        for (const r of range.getClientRects()) {
          if (r.width <= 1) continue;
          if (r.left < Math.max(panel.left, box.left) - 2 || r.right > Math.min(panel.right, box.right) + 2 ||
            (owner && (r.top < box.top - 2 || r.bottom > box.bottom + 2))) issues.push(`text outside ${label}`);
          if (lines.some(([b, t]) => t !== c && overlap(r, b))) issues.push(`text overlap ${label}`);
          lines.push([r, c as Text]);
        }
      }
    }

    const buttons = [...el.querySelectorAll<HTMLButtonElement>(scope.buttons)].filter(visible);
    const sizes = buttons.map((b) => rect(b));
    for (const [i, b] of buttons.entries()) {
      const r = sizes[i];
      const label = `button "${(b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 30)}"`;
      if (r.width < 43.99 || r.height < 43.99) issues.push(`small target ${r.width.toFixed(1)}x${r.height.toFixed(1)} ${label}`);
      if (sizes.slice(0, i).some((o) => overlap(r, o))) issues.push(`target overlap ${label}`);
      if (r.left < panel.left - 1 || r.right > panel.right + 1) issues.push(`target outside ${label}`);
    }
    for (const n of [el, ...(scope.noOverflow ? el.querySelectorAll(scope.noOverflow) : [])]) {
      if (n.clientWidth && n.scrollWidth > n.clientWidth + 1) issues.push(`overflow ${tag(n)} by ${n.scrollWidth - n.clientWidth}px`);
    }
    const scrolls = [el, ...el.querySelectorAll<HTMLElement>('*')].filter((n) => n.scrollHeight > n.clientHeight).map((n) => [n, n.scrollTop] as const);
    for (const b of buttons.filter((x) => !x.disabled)) {
      b.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = rect(b);
      if (!b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) issues.push(`blocked ${tag(b)} "${b.textContent?.trim().slice(0, 30)}"`);
    }
    for (const [n, y] of scrolls) n.scrollTop = y;
    return {
      texts: count,
      minText,
      buttons: buttons.length,
      minTarget: { width: Math.min(...sizes.map((s) => s.width)), height: Math.min(...sizes.map((s) => s.height)) },
      issues: [...new Set(issues)],
    };
  }, scope);
}

/**
 * Boxes and object fit of art and charts, read without scrolling so two style states compare like for like.
 * Rounded to whole pixels: moving content by a fractional offset can snap one image by under half a pixel.
 */
export async function geometry(root: Locator, selector: string) {
  return root.evaluate((el, selector) =>
    [...el.querySelectorAll(selector)].filter((n) => n.getClientRects().length).map((n) => {
      // Layout size, not the painted box: a hover transform under the pointer is not a geometry change.
      const r = n instanceof HTMLElement ? { width: n.offsetWidth, height: n.offsetHeight } : n.getBoundingClientRect();
      const s = getComputedStyle(n);
      return [Math.round(r.width), Math.round(r.height), s.objectFit, s.objectPosition];
    }), selector);
}

/**
 * Removes the live rules whose selector (or enclosing @media) matches `pattern`, or puts them back.
 * Lets a test compare geometry with and without one ticket's scoped stylesheet on the same page.
 */
export async function toggleRules(page: Page, key: string, pattern: string, on: boolean): Promise<number> {
  return page.evaluate(({ key, pattern, on }) => {
    const store = window as unknown as Record<string, [CSSStyleSheet | CSSGroupingRule, number, string][]>;
    if (on) {
      for (const [sheet, index, text] of (store[key] ?? []).reverse()) sheet.insertRule(text, index);
      store[key] = [];
      return 0;
    }
    const re = new RegExp(pattern);
    const removed: [CSSStyleSheet | CSSGroupingRule, number, string][] = [];
    const walk = (parent: CSSStyleSheet | CSSGroupingRule) => {
      const rules = parent.cssRules;
      for (let i = rules.length - 1; i >= 0; i -= 1) {
        const rule = rules[i];
        if (rule instanceof CSSStyleRule && re.test(rule.selectorText)) {
          removed.push([parent, i, rule.cssText]);
          parent.deleteRule(i);
        } else if (rule instanceof CSSGroupingRule) walk(rule);
      }
    };
    for (const sheet of [...document.styleSheets]) {
      try { walk(sheet); } catch { /* cross-origin sheet */ }
    }
    store[key] = removed;
    return removed.length;
  }, { key, pattern, on });
}

/** Activates a control the way the project's reader would: a tap on touch, a click otherwise. */
export async function press(control: Locator, touch: boolean) {
  await control.scrollIntoViewIfNeeded();
  if (touch) await control.tap();
  else await control.click();
}

/** Enlarges root text (browser zoom of text only) so wrapping can be checked; returns a reset. */
export async function enlargeText(page: Page, px: number) {
  await page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px`; }, px);
  return () => page.evaluate(() => { document.documentElement.style.fontSize = ''; });
}
