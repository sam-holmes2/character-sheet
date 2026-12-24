import { useEffect, useLayoutEffect, useState } from 'react';
import { getCapabilities } from './capabilities';
import { PRIVATE_WORDS, namesSource, sensitiveNames } from '../domain/egress';
import { useSheetStore } from '../state/useSheetStore';

/**
 * Global Sensitive toggle: when on, anything that might be awkward for someone else to read
 * is blurred across the whole app (show-and-tell mode). Deterministic: a keyword list plus
 * elements marked `data-sensitive`. It is a courtesy screen, not a security boundary.
 */

const KEY = 'cs-sensitive-hidden';
const EVENT = 'cs-sensitive-change';

export const SENSITIVE_PATTERN = new RegExp(`\\b(${PRIVATE_WORDS.join('|')})\\b`, 'i');

/** Keyword list plus (CS-166) the names of items marked Sensitive in their pop-out. */
export function buildSensitivePattern(extraWords?: string[], itemNames: string[] = []): RegExp {
  const words = [...PRIVATE_WORDS, ...(extraWords ?? [])].filter(Boolean);
  return new RegExp([`\\b(?:${words.join('|')})\\b`, namesSource(itemNames)].filter(Boolean).join('|'), 'iu');
}

export const isSensitiveHidden = (): boolean => localStorage.getItem(KEY) === '1';

export function setSensitiveHidden(on: boolean) {
  localStorage.setItem(KEY, on ? '1' : '0');
  window.dispatchEvent(new Event(EVENT));
}

export function useSensitiveHidden(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(isSensitiveHidden);
  useEffect(() => {
    const sync = () => setOn(isSensitiveHidden());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return [on, setSensitiveHidden];
}

const REDACT = 'cs-redacted';

/** Where a hidden tooltip waits, so a blurred row does not tell its name on hover. */
const TITLE = 'data-cs-title';
// Redact the whole row it sits in when that row is small (a quest card, list item, bar).
// CS-48: phone Skill, Enemy and list rows too, so Hiding sensitive conceals the whole row there as well.
const ROW = 'li, .cs-quest-card, .cs-quest-row, .cs-class-card, .cs-life-item, .cs-card-slot, tr, .cs-inbox-item, .csm-skill, .csm-enemy, .csm-card';

/** The smallest element that owns matching text, whether written on the page, in a box or as a tooltip. */
function redactTree(root: HTMLElement, pattern: RegExp) {
  const exempt = (el: Element) => !!el.closest('[data-sensitive-exempt]');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || exempt(el) || !pattern.test(n.textContent ?? '')) continue;
    // A choice in a list cannot be blurred, so it is left out of the list. The box is blurred below if it is the one chosen.
    (el instanceof HTMLOptionElement ? el : el.closest(ROW) ?? el).classList.add(REDACT);
  }
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select').forEach((box) => {
    const text = box instanceof HTMLSelectElement ? [...box.selectedOptions].map((o) => o.text).join('\n') : box.value;
    if (!exempt(box) && pattern.test(text)) box.classList.add(REDACT);
  });
  root.querySelectorAll('[data-sensitive]').forEach((el) => el.classList.add(REDACT));
  root.querySelectorAll('[title]').forEach((el) => {
    const title = el.getAttribute('title')!;
    if (exempt(el) || !pattern.test(title)) return;
    el.setAttribute(TITLE, title);
    el.removeAttribute('title');
  });
}

function clearRedaction() {
  document.querySelectorAll(`.${REDACT}`).forEach((el) => el.classList.remove(REDACT));
  document.querySelectorAll(`[${TITLE}]`).forEach((el) => {
    if (!el.hasAttribute('title')) el.setAttribute('title', el.getAttribute(TITLE)!);
    el.removeAttribute(TITLE);
  });
}

/** Mounted once at the app root. */
export function useSensitiveRedaction() {
  const [on] = useSensitiveHidden();
  const { sheet } = useSheetStore();
  const namesKey = JSON.stringify(sensitiveNames(sheet));
  // Before the screen is drawn, or a private name can be read for a moment as each page opens.
  useLayoutEffect(() => {
    const itemNames = JSON.parse(namesKey) as string[];
    document.body.classList.toggle('cs-sensitive-on', on);
    if (!on) {
      clearRedaction();
      return;
    }
    let pattern = buildSensitivePattern(undefined, itemNames);
    let obs: MutationObserver | null = null;
    let ended = false;
    const run = () => {
      // An answer still on its way when hiding ends must not blur everything again.
      if (ended) return;
      // Clear first so an item unmarked while hiding comes back at once.
      clearRedaction();
      redactTree(document.body, pattern);
      // Its own marks are not a change to look at.
      obs?.takeRecords();
    };
    run();
    void getCapabilities().then((caps) => {
      if (caps.sensitiveWords?.length) {
        pattern = buildSensitivePattern(caps.sensitiveWords, itemNames);
        run();
      }
    });
    obs = new MutationObserver(run);
    // `class` too: a row that is picked or reordered is given a fresh class, which drops the blur.
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'value', 'title'] });
    document.addEventListener('input', run, true);
    return () => {
      ended = true;
      obs?.disconnect();
      document.removeEventListener('input', run, true);
    };
  }, [on, namesKey]);
}
