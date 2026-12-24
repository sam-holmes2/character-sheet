import { useEffect, useState } from 'react';
import { getCapabilities } from './capabilities';
import { sensitiveRows } from '../domain/egress';
import { useSheetStore } from '../state/useSheetStore';
import type { SheetV2 } from '../domain/types';

/**
 * Global Sensitive toggle: when on, anything that might be awkward for someone else to read
 * is blurred across the whole app (show-and-tell mode). Deterministic: a keyword list plus
 * elements marked `data-sensitive`. It is a courtesy screen, not a security boundary.
 */

const KEY = 'cs-sensitive-hidden';
const EVENT = 'cs-sensitive-change';

const DEFAULT_SENSITIVE_WORDS = ['nsfw', 'private', 'confidential', 'password', 'secret', 'salary', 'medical', 'therapy'];

export const SENSITIVE_PATTERN = new RegExp(`\\b(${DEFAULT_SENSITIVE_WORDS.join('|')})\\b`, 'i');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Keyword list plus (CS-166) the exact names of items marked Sensitive in their pop-out. */
export function buildSensitivePattern(extraWords?: string[], itemNames: string[] = []): RegExp {
  const words = [...DEFAULT_SENSITIVE_WORDS, ...(extraWords ?? [])].filter(Boolean);
  const names = itemNames.map((n) => n.trim()).filter((n) => n.length >= 2).map(escapeRe);
  const parts = [`\\b(?:${words.join('|')})\\b`, ...(names.length ? [`(?<![\\p{L}\\p{N}])(?:${names.join('|')})(?![\\p{L}\\p{N}])`] : [])];
  return new RegExp(parts.join('|'), 'iu');
}

/** CS-166: every name of everything marked Sensitive, as saved and as the player renamed it, with a Quest's steps and an Enemy's minions. */
export function sensitiveItemNames(sheet: Pick<SheetV2, 'quests' | 'skills' | 'enemies'>): string[] {
  const { quests, skills, enemies, minions } = sensitiveRows(sheet);
  return [...quests.map((q) => q.title), ...[...skills, ...enemies].flatMap((r) => [r.name, r.playerText?.name ?? '']), ...minions.map((m) => m.name)].filter(Boolean);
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
      // CS-48: phone Skill, Enemy and list rows too, so Hiding sensitive conceals the whole row there as well.
      const row = el.closest('li, .cs-quest-card, .cs-quest-row, .cs-class-card, .cs-life-item, .cs-card-slot, tr, .cs-inbox-item, .csm-skill, .csm-enemy, .csm-card') ?? el;
      row.classList.add(REDACT);
    }
  }
  (root as Element).querySelectorAll?.('[data-sensitive]').forEach((el) => el.classList.add(REDACT));
}

/** Mounted once at the app root. */
export function useSensitiveRedaction() {
  const [on] = useSensitiveHidden();
  const { sheet } = useSheetStore();
  const namesKey = JSON.stringify(sensitiveItemNames(sheet));
  useEffect(() => {
    const itemNames = JSON.parse(namesKey) as string[];
    document.body.classList.toggle('cs-sensitive-on', on);
    if (!on) {
      document.querySelectorAll(`.${REDACT}`).forEach((el) => el.classList.remove(REDACT));
      return;
    }
    let pattern = buildSensitivePattern(undefined, itemNames);
    let queued = false;
    const run = () => {
      queued = false;
      // Clear first so an item unmarked while hiding comes back at once.
      document.querySelectorAll(`.${REDACT}`).forEach((el) => el.classList.remove(REDACT));
      redactTree(document.body, pattern);
    };
    run();
    void getCapabilities().then((caps) => {
      if (caps.sensitiveWords?.length) {
        pattern = buildSensitivePattern(caps.sensitiveWords, itemNames);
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
  }, [on, namesKey]);
}
