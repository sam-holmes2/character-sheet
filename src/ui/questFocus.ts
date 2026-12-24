import type { FocusEvent } from 'react';

/**
 * CS-489: a Quest control reached by keyboard stays clear of whatever is drawn over it (the sticky header,
 * section tabs, floating status and dock), on both dashboard layouts. Chrome's own focus scroll only keeps the
 * element inside the viewport, so a button can land behind fixed chrome. After the browser scrolls, this probes
 * the focused control's top edge, centre and bottom edge; if something else is on top, it scrolls just enough to
 * clear that cover (or the viewport edge) with a small gap. Pointer focus is left alone, so taps and clicks never
 * move the page, and focus never activates anything.
 */
const GAP = 8;
const MAX_PASSES = 3;

/** Scrollable ancestors from nearest outwards, ending with the page. */
function scrollers(el: HTMLElement): Element[] {
  const out: Element[] = [];
  for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const { overflowY } = getComputedStyle(n);
    if ((overflowY === 'auto' || overflowY === 'scroll') && n.scrollHeight > n.clientHeight + 1) out.push(n);
  }
  out.push(document.scrollingElement ?? document.documentElement);
  return out;
}

/**
 * The box covering `el` at (x, y), or null when `el` is on top there. The cover widens to its nearest fixed or
 * sticky ancestor (a whole tab bar, not one label), never to a container that also holds `el`.
 */
function coverAt(el: HTMLElement, x: number, y: number): DOMRect | null {
  if (y < 0 || y >= window.innerHeight) return null;
  const top = document.elementFromPoint(x, y);
  if (!top || el.contains(top)) return null;
  for (let n: Element | null = top; n && !n.contains(el); n = n.parentElement) {
    const { position } = getComputedStyle(n);
    if (position === 'fixed' || position === 'sticky') return n.getBoundingClientRect();
  }
  return top.getBoundingClientRect();
}

/** How far to scroll so `el` sits clear of covers and viewport edges; 0 when it already does. */
export function focusClearance(el: HTMLElement): number {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return 0;
  const x = r.left + r.width / 2;
  const mid = r.top + r.height / 2;
  let upper = 0;
  let lower = window.innerHeight;
  for (const y of [r.top + 2, mid, r.bottom - 2]) {
    const cover = coverAt(el, x, y);
    if (!cover) continue;
    // Chrome pins headers and tabs to the top half of the viewport and the dock and status to the bottom half.
    // (Comparing with the control's own centre misreads a tall header that hides the whole control.)
    if (cover.top + cover.height / 2 < window.innerHeight / 2) upper = Math.max(upper, cover.bottom);
    else lower = Math.min(lower, cover.top);
  }
  // Keep up to GAP clear on each side, less when the band is barely taller than the control.
  const gap = Math.max(0, Math.min(GAP, (lower - upper - r.height) / 2));
  if (r.top < upper + gap - 0.5) return r.top - upper - gap;
  if (r.bottom > lower - gap + 0.5) {
    // Never push the top under an upper cover to clear the bottom.
    return Math.min(r.bottom - lower + gap, Math.max(0, r.top - upper - gap));
  }
  return 0;
}

export function keepFocusClear(el: HTMLElement) {
  // An inner list may scroll first; whatever it cannot move, the next scroller out (finally the page) does.
  const chain = scrollers(el);
  for (let i = 0; i < MAX_PASSES * chain.length; i += 1) {
    const delta = focusClearance(el);
    if (Math.abs(delta) < 1) return;
    const moved = chain.some((scroller) => {
      const before = scroller.scrollTop;
      scroller.scrollBy({ top: delta, behavior: 'instant' });
      return scroller.scrollTop !== before;
    });
    if (!moved) return;
  }
}

/** onFocus for a Quest row: keyboard focus only, after the browser's own focus scroll has settled. */
export function onQuestFocus(e: FocusEvent<HTMLElement>) {
  const target = e.target;
  if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return;
  requestAnimationFrame(() => {
    if (document.activeElement === target) keepFocusClear(target);
  });
}
