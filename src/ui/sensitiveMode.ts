import { useEffect, useState } from 'react';
import { getCapabilities } from './capabilities';

/**
 * Global Sensitive toggle: when on, anything that might be awkward for someone else to read
 * is blurred across the whole app (show-and-tell mode). Deterministic: a keyword list plus
 * elements marked `data-sensitive`. It is a courtesy screen, not a security boundary.
 */

const KEY = 'cs-sensitive-hidden';
const EVENT = 'cs-sensitive-change';

const DEFAULT_SENSITIVE_WORDS = ['nsfw', 'private', 'confidential', 'password', 'secret', 'salary', 'medical', 'therapy'];

export const SENSITIVE_PATTERN = new RegExp(`\\b(${DEFAULT_SENSITIVE_WORDS.join('|')})\\b`, 'i');

function buildSensitivePattern(extraWords?: string[]): RegExp {
  const words = [...DEFAULT_SENSITIVE_WORDS, ...(extraWords ?? [])].filter(Boolean);
  return new RegExp(`\\b(${words.join('|')})\\b`, 'i');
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

/** The smallest element that owns a matching text node or SVG <text>. */
function redactTree(root: ParentNode, pattern: RegExp) {
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || el.closest('[data-sensitive-exempt]')) continue;
    if (pattern.test(n.textContent ?? '')) {
      // Redact the whole row it sits in when that row is small (a quest card, list item, bar).
      const row = el.closest('li, .cs-quest-card, .cs-life-item, .cs-card-slot, tr, .cs-inbox-item') ?? el;
      row.classList.add(REDACT);
    }
  }
  (root as Element).querySelectorAll?.('[data-sensitive]').forEach((el) => el.classList.add(REDACT));
}

/** Mounted once at the app root. */
export function useSensitiveRedaction() {
  const [on] = useSensitiveHidden();
  useEffect(() => {
    document.body.classList.toggle('cs-sensitive-on', on);
    if (!on) {
      document.querySelectorAll(`.${REDACT}`).forEach((el) => el.classList.remove(REDACT));
      return;
    }
    let pattern = SENSITIVE_PATTERN;
    let queued = false;
    const run = () => {
      queued = false;
      redactTree(document.body, pattern);
    };
    run();
    void getCapabilities().then((caps) => {
      if (caps.sensitiveWords?.length) {
        pattern = buildSensitivePattern(caps.sensitiveWords);
        run();
      }
    });
    const obs = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(run);
    });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => obs.disconnect();
  }, [on]);
}
