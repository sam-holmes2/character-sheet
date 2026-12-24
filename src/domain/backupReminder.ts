import { dayOf, localDay } from './localDay';
import { addDays } from './recurrence';
import { CHECKIN_MEASURES, type SheetV2 } from './types';

/** How much this device holds, in rows: entries, quests, messages and so on. */
export interface Held {
  sheet: number;
  /** Chats and settings, which never go to Google Drive. */
  rest: number;
}

export interface BackupMark {
  /** Last backup, or when this device first looked if there has never been one. */
  sinceMs: number;
  saved: boolean;
  /** What was held then. Absent until the next look. */
  held?: Held;
  /** "Not now" was tapped. */
  quietUntilMs?: number;
}

const DAY = 86_400_000;
export const QUIET_DAYS = 14;

/** Every list entry anywhere inside, so one more message, quest or journal entry counts as one. */
export function countRows(value: unknown): number {
  if (Array.isArray(value)) return value.reduce<number>((n, v) => n + 1 + countRows(v), 0);
  if (!value || typeof value !== 'object') return 0;
  return Object.values(value).reduce<number>((n, v) => n + countRows(v), 0);
}

/** Low overall, or very low in one, at the latest Check-in today or yesterday. */
export function isHardDay(sheet: SheetV2, now: Date): boolean {
  const latest = sheet.checkInHistory.reduce<SheetV2['checkInHistory'][number] | undefined>((a, b) => (!a || b.date >= a.date ? b : a), undefined);
  if (!latest) return false;
  if (dayOf(latest.date) < addDays(localDay(now), -1)) return false;
  const scores = CHECKIN_MEASURES.map((m) => latest.measures[m.id]).filter((v): v is number => v !== undefined);
  if (!scores.length) return false;
  return Math.min(...scores) <= 25 || scores.reduce((a, b) => a + b, 0) / scores.length < 45;
}

/** A lot added: after a week with no backup at all, or two weeks since the last. A little: after six weeks. */
export function backupDue(mark: BackupMark, held: Held, inDrive: boolean, nowMs: number): boolean {
  if (mark.quietUntilMs && nowMs < mark.quietUntilMs) return false;
  const was = mark.held ?? { sheet: 0, rest: 0 };
  const changed = Math.abs(held.rest - was.rest) + (inDrive ? 0 : Math.abs(held.sheet - was.sheet));
  const days = (nowMs - mark.sinceMs) / DAY;
  return (changed >= 25 && days >= (mark.saved ? 14 : 7)) || (changed >= 5 && days >= 42);
}

export function backupWords(mark: BackupMark, inDrive: boolean, device: string, nowMs: number): string {
  const weeks = Math.floor((nowMs - mark.sinceMs) / (7 * DAY));
  const last = mark.saved ? `Your last one was ${weeks} weeks ago.` : 'You don’t have one yet.';
  return `${last} If you lose this ${device}, your ${inDrive ? 'chats go' : 'sheet and chats go'} with it.`;
}
