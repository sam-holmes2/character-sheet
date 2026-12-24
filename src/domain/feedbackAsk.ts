import type { SheetV2 } from './types';

/** What this device remembers about asking for feedback. */
export interface FeedbackMark {
  /** Days the app was opened, up to the ones that matter. */
  days: string[];
  /** Times the card has been shown. */
  asks: number;
  lastAskMs?: number;
  /** The card is up and has not been answered. */
  open?: boolean;
  /** "Don't ask again". */
  stopped?: boolean;
  /** A Quest was just finished, or a level gained. */
  wonMs?: number;
  /** The day the sheet was set up. */
  setUpOn?: string;
  /** The version last opened, and the day it changed. */
  version?: string;
  updatedOn?: string;
  /** The day the small line was closed. */
  lineClosedOn?: string;
  /** When a level was last gained. */
  levelMs?: number;
  /** When the donation card was shown, newest last; whether it is up; and "Don't ask again". */
  thanksMs?: number[];
  thanksOpen?: boolean;
  thanksStopped?: boolean;
}

const DAY = 86_400_000;
export const DAYS_BEFORE_ASKING = 3;
export const DAYS_BETWEEN_ASKS = 30;
export const MOST_ASKS = 3;
/** Donations wait much longer than feedback (CS-549). */
export const DAYS_BEFORE_THANKS = 10;
export const THANKS_A_YEAR = 2;
const JUST_NOW_MS = 30 * 60_000;

export const newMark = (): FeedbackMark => ({ days: [], asks: 0 });

/** Nobody is asked anything late at night. */
export const isQuietHour = (now: Date) => now.getHours() >= 21 || now.getHours() < 8;

/** A Quest finished today, or a level gained. A whole sheet arriving at once is not a win. */
export function isWin(before: SheetV2, after: SheetV2, todayIso: string): boolean {
  if (before.name !== after.name) return false;
  const had = new Set(before.xpLog.map((e) => e.id));
  const fresh = after.xpLog.filter((e) => !had.has(e.id));
  if (!fresh.length || fresh.length > 3) return false;
  return after.level > before.level || fresh.some((e) => e.sourceType === 'quest' && e.amount > 0 && e.date.slice(0, 10) === todayIso);
}

export function opened(mark: FeedbackMark, todayIso: string, version?: string): FeedbackMark {
  const days = mark.days.includes(todayIso) || mark.days.length >= DAYS_BEFORE_THANKS ? mark.days : [...mark.days, todayIso];
  const changed = version !== undefined && version !== mark.version;
  return { ...mark, days, ...(changed ? { version, ...(mark.version ? { updatedOn: todayIso } : {}) } : {}) };
}

const longAgo = (then: number | undefined, ms: number) => then === undefined || ms - then >= DAYS_BETWEEN_ASKS * DAY;

/** Whether a new card may go up now. */
export function mayAsk(mark: FeedbackMark, hardDay: boolean, now: Date): boolean {
  const ms = now.getTime();
  return !mark.stopped && !mark.open && !hardDay && !isQuietHour(now)
    && mark.asks < MOST_ASKS
    && mark.days.length >= DAYS_BEFORE_ASKING
    && !mark.thanksOpen && longAgo(mark.lastAskMs, ms) && longAgo(mark.thanksMs?.at(-1), ms)
    && mark.wonMs !== undefined && ms - mark.wonMs >= 0 && ms - mark.wonMs < JUST_NOW_MS;
}

export const asked = (mark: FeedbackMark, nowMs: number): FeedbackMark => ({ ...mark, asks: mark.asks + 1, lastAskMs: nowMs, open: true });

/** An unanswered card stays while they look round, and is gone by the next day. */
export const cardUp = (mark: FeedbackMark, hardDay: boolean, now: Date) =>
  Boolean(mark.open) && !mark.stopped && !hardDay && !isQuietHour(now) && mark.lastAskMs !== undefined && new Date(mark.lastAskMs).toDateString() === now.toDateString();

/** Whether the donation card may go up: a level just gained, well into using the app, never near a feedback card. */
export function mayThank(mark: FeedbackMark, hardDay: boolean, now: Date): boolean {
  const ms = now.getTime();
  const shown = mark.thanksMs ?? [];
  return !mark.thanksStopped && !mark.thanksOpen && !mark.open && !hardDay && !isQuietHour(now)
    && mark.days.length >= DAYS_BEFORE_THANKS
    && shown.filter((at) => ms - at < 365 * DAY).length < THANKS_A_YEAR
    && longAgo(mark.lastAskMs, ms) && longAgo(shown.at(-1), ms)
    && mark.levelMs !== undefined && ms - mark.levelMs >= 0 && ms - mark.levelMs < JUST_NOW_MS;
}

export const thanked = (mark: FeedbackMark, nowMs: number): FeedbackMark => ({ ...mark, thanksOpen: true, thanksMs: [...(mark.thanksMs ?? []), nowMs].slice(-THANKS_A_YEAR) });

export const thanksUp = (mark: FeedbackMark, hardDay: boolean, now: Date) => {
  const at = mark.thanksMs?.at(-1);
  return Boolean(mark.thanksOpen) && !mark.thanksStopped && !hardDay && !isQuietHour(now) && at !== undefined && new Date(at).toDateString() === now.toDateString();
};

/** The one small line, on the day of setting up or of an update. */
export function lineFor(mark: FeedbackMark, hardDay: boolean, todayIso: string, now: Date): 'setup' | 'update' | null {
  if (hardDay || isQuietHour(now) || mark.lineClosedOn === todayIso) return null;
  if (mark.setUpOn === todayIso) return 'setup';
  return mark.updatedOn === todayIso ? 'update' : null;
}
