/**
 * CS-28 Todoist-grade recurrence. Pure date maths on `YYYY-MM-DD` strings
 * (calendar days, no time zones), so results never drift with DST.
 */

export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Recurrence {
  freq: RecurrenceFreq;
  /** Every N units (every 5 days, every other month = 2). */
  interval: number;
  /** First valid occurrence; intervals count from here. */
  anchor: string;
  /** weekly: 0 = Sunday .. 6 = Saturday. Defaults to the anchor's weekday. */
  weekdays?: number[];
  /** monthly / yearly: day of month (clamped to short months). */
  monthDay?: number;
  /** monthly: e.g. last Saturday = { weekday: 6, nth: -1 }. */
  nthWeekday?: { weekday: number; nth: number };
  /** yearly: 1-12. */
  month?: number;
  /** Next date counts from completion, not from the schedule ("every! 3 days"). */
  afterCompletion?: boolean;
  /** Original human text, shown back to the user. */
  text?: string;
}

const DAY_MS = 86_400_000;

function toUtc(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  return toIso(new Date(toUtc(iso).getTime() + days * DAY_MS));
}

function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / DAY_MS);
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

function weekdayOf(iso: string): number {
  return toUtc(iso).getUTCDay();
}

function matchesNthWeekday(iso: string, weekday: number, nth: number): boolean {
  const d = toUtc(iso);
  if (d.getUTCDay() !== weekday) return false;
  const day = d.getUTCDate();
  if (nth > 0) return Math.ceil(day / 7) === nth;
  const dim = daysInMonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
  return day + 7 * -nth > dim && day + 7 * (-nth - 1) <= dim;
}

/** True when the rule schedules an occurrence on `dateIso`. */
export function occursOn(rule: Recurrence, dateIso: string): boolean {
  const date = dateIso.slice(0, 10);
  const anchor = rule.anchor.slice(0, 10);
  if (date < anchor) return false;
  const n = Math.max(1, Math.round(rule.interval || 1));
  const a = toUtc(anchor);
  const d = toUtc(date);

  switch (rule.freq) {
    case 'daily':
      return daysBetween(anchor, date) % n === 0;
    case 'weekly': {
      const days = rule.weekdays?.length ? rule.weekdays : [a.getUTCDay()];
      if (!days.includes(d.getUTCDay())) return false;
      const weekStart = (iso: string) => addDays(iso, -weekdayOf(iso));
      return Math.round(daysBetween(weekStart(anchor), weekStart(date)) / 7) % n === 0;
    }
    case 'monthly': {
      const months =
        (d.getUTCFullYear() - a.getUTCFullYear()) * 12 + d.getUTCMonth() - a.getUTCMonth();
      if (months % n !== 0) return false;
      if (rule.nthWeekday) return matchesNthWeekday(date, rule.nthWeekday.weekday, rule.nthWeekday.nth);
      const want = rule.monthDay ?? a.getUTCDate();
      const dim = daysInMonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
      return d.getUTCDate() === Math.min(want, dim);
    }
    case 'yearly': {
      if ((d.getUTCFullYear() - a.getUTCFullYear()) % n !== 0) return false;
      const month = rule.month ?? a.getUTCMonth() + 1;
      if (d.getUTCMonth() + 1 !== month) return false;
      const want = rule.monthDay ?? a.getUTCDate();
      return d.getUTCDate() === Math.min(want, daysInMonth(d.getUTCFullYear(), month));
    }
  }
}

/** First occurrence on or after `fromIso` (inclusive). Searches up to 12 years. */
export function nextOccurrence(rule: Recurrence, fromIso: string): string | undefined {
  let cursor = fromIso.slice(0, 10) < rule.anchor ? rule.anchor.slice(0, 10) : fromIso.slice(0, 10);
  for (let i = 0; i < 366 * 12; i += 1) {
    if (occursOn(rule, cursor)) return cursor;
    cursor = addDays(cursor, 1);
  }
  return undefined;
}

/**
 * Next due date after completing the occurrence due `dueIso` on `completedIso`.
 * Scheduled rules skip to the first occurrence after the due date and after
 * the completion; after-completion rules count `interval` units from completion.
 */
export function nextDueAfterCompletion(
  rule: Recurrence,
  dueIso: string,
  completedIso: string,
): string | undefined {
  if (rule.afterCompletion) {
    const restarted: Recurrence = { ...rule, anchor: completedIso.slice(0, 10) };
    return nextOccurrence(restarted, addDays(completedIso, 1));
  }
  const after = dueIso > completedIso ? dueIso : completedIso;
  return nextOccurrence(rule, addDays(after, 1));
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5, sat: 6, saturday: 6,
};
const ORDINALS: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, last: -1 };
const UNITS: Record<string, RecurrenceFreq> = {
  day: 'daily', days: 'daily', week: 'weekly', weeks: 'weekly',
  month: 'monthly', months: 'monthly', year: 'yearly', years: 'yearly',
};

export interface ParsedRecurrence {
  rule: Recurrence;
  /** `HH:MM` when the text carried "at 18:00". */
  dueTime?: string;
}

/**
 * Parse Todoist-style recurrence phrases ("every Sunday at 08:00",
 * "every 5 days", "every other month", "every last saturday", "every 28th",
 * "every year", "every! 3 days"). Returns undefined for anything else so the
 * importer can report it rather than guess.
 */
export function parseRecurrence(text: string, anchorIso: string): ParsedRecurrence | undefined {
  let s = text.trim().toLowerCase().replace(/\s+/g, ' ');
  let dueTime: string | undefined;
  const at = /\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(s);
  if (at) {
    let h = Number(at[1]);
    if (at[3] === 'pm' && h < 12) h += 12;
    if (at[3] === 'am' && h === 12) h = 0;
    dueTime = `${String(h).padStart(2, '0')}:${at[2] ?? '00'}`;
    s = s.slice(0, at.index);
  }
  const afterCompletion = s.startsWith('every!');
  s = s.replace(/^every!?\s*/, '');
  const anchor = anchorIso.slice(0, 10);
  const base = { anchor, ...(afterCompletion ? { afterCompletion } : {}), text: text.trim() };
  const done = (rule: Recurrence): ParsedRecurrence => ({ rule, ...(dueTime ? { dueTime } : {}) });

  if (s === 'day' || s === '') return done({ ...base, freq: 'daily', interval: 1 });
  if (s === 'weekday' || s === 'workday') return done({ ...base, freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] });
  if (s === 'weekend') return done({ ...base, freq: 'weekly', interval: 1, weekdays: [0, 6] });

  const other = /^other (day|week|month|year)$/.exec(s);
  if (other) return done({ ...base, freq: UNITS[other[1]], interval: 2 });

  // Every other Tuesday starts with the next one, so the fortnights count from there.
  const otherDay = WEEKDAYS[/^other (\w+)$/.exec(s)?.[1] ?? ''];
  if (otherDay !== undefined) {
    return done({ ...base, anchor: addDays(anchor, (otherDay - weekdayOf(anchor) + 7) % 7), freq: 'weekly', interval: 2, weekdays: [otherDay] });
  }

  const unit = /^(\d+)?\s*(days?|weeks?|months?|years?)$/.exec(s);
  if (unit) return done({ ...base, freq: UNITS[unit[2]], interval: Number(unit[1] ?? 1) });

  const nth = /^(first|1st|second|2nd|third|3rd|fourth|4th|last) (\w+)$/.exec(s);
  if (nth && nth[2] in WEEKDAYS) {
    return done({ ...base, freq: 'monthly', interval: 1, nthWeekday: { weekday: WEEKDAYS[nth[2]], nth: ORDINALS[nth[1]] } });
  }

  const monthDay = /^(\d{1,2})(st|nd|rd|th)?$/.exec(s);
  if (monthDay) return done({ ...base, freq: 'monthly', interval: 1, monthDay: Number(monthDay[1]) });

  const days = s.split(/\s*(?:,|and)\s*/).filter(Boolean);
  if (days.length && days.every((d) => d in WEEKDAYS)) {
    return done({ ...base, freq: 'weekly', interval: 1, weekdays: [...new Set(days.map((d) => WEEKDAYS[d]))].sort() });
  }
  return undefined;
}
