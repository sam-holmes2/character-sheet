import type { JournalEntry } from '../../domain/types';

/** Period summary scales, per docs/story-data-contract.md (`chapter` = `week:YYYY-Www` | `month:YYYY-MM` | `year:YYYY`). */
export type PeriodScale = 'week' | 'month' | 'year';

export interface PeriodRef {
  scale: PeriodScale;
  /** `YYYY-Www`, `YYYY-MM` or `YYYY`. */
  key: string;
}

const PERIOD_RE = {
  week: /^\d{4}-W\d{2}$/,
  month: /^\d{4}-\d{2}$/,
  year: /^\d{4}$/,
} as const satisfies Record<PeriodScale, RegExp>;

/** Parses a reflection's chapter into a period ref; anything else is an ordinary entry. */
export function parsePeriodChapter(entry: Pick<JournalEntry, 'kind' | 'chapter'>): PeriodRef | null {
  if (entry.kind !== 'reflection' || !entry.chapter) return null;
  const idx = entry.chapter.indexOf(':');
  if (idx < 0) return null;
  const scale = entry.chapter.slice(0, idx);
  const key = entry.chapter.slice(idx + 1);
  if (scale !== 'week' && scale !== 'month' && scale !== 'year') return null;
  return PERIOD_RE[scale].test(key) ? { scale, key } : null;
}

export interface MonthGroup {
  ym: string;
  summary: JournalEntry | null;
  /** Ordinary entries and week summaries, newest first. */
  entries: JournalEntry[];
}

export interface YearGroup {
  year: string;
  summary: JournalEntry | null;
  months: MonthGroup[];
  /** Ordinary entries plus week summaries in the year (excludes month/year summaries). */
  entryCount: number;
}

const newestFirst = (a: JournalEntry, b: JournalEntry) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id);

/** Groups the journal year -> month -> entries, lifting month and year summaries above their period. */
export function groupJournal(journal: readonly JournalEntry[]): YearGroup[] {
  const years = new Map<string, { summary: JournalEntry | null; months: Map<string, MonthGroup> }>();
  const yearOf = (y: string) => {
    let g = years.get(y);
    if (!g) {
      g = { summary: null, months: new Map() };
      years.set(y, g);
    }
    return g;
  };
  const monthOf = (ym: string) => {
    const months = yearOf(ym.slice(0, 4)).months;
    let m = months.get(ym);
    if (!m) {
      m = { ym, summary: null, entries: [] };
      months.set(ym, m);
    }
    return m;
  };

  for (const e of journal) {
    const period = parsePeriodChapter(e);
    if (period?.scale === 'year') {
      const y = yearOf(period.key);
      if (!y.summary || e.id > y.summary.id) y.summary = e;
    } else if (period?.scale === 'month') {
      const m = monthOf(period.key);
      if (!m.summary || e.id > m.summary.id) m.summary = e;
    } else {
      monthOf(e.date.slice(0, 7)).entries.push(e);
    }
  }

  return [...years.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([year, g]) => {
      const months = [...g.months.values()].sort((a, b) => b.ym.localeCompare(a.ym));
      for (const m of months) m.entries.sort(newestFirst);
      return { year, summary: g.summary, months, entryCount: months.reduce((n, m) => n + m.entries.length, 0) };
    });
}

/** Entries from earlier years on today's month-day, with whole years elapsed. */
export function onThisDay(journal: readonly JournalEntry[], todayIso: string): { entry: JournalEntry; yearsAgo: number }[] {
  const md = todayIso.slice(4, 10);
  const year = Number(todayIso.slice(0, 4));
  return journal
    .filter((e) => e.date.slice(4, 10) === md && Number(e.date.slice(0, 4)) < year && !parsePeriodChapter(e))
    .map((entry) => ({ entry, yearsAgo: year - Number(entry.date.slice(0, 4)) }))
    .sort((a, b) => a.yearsAgo - b.yearsAgo || a.entry.id.localeCompare(b.entry.id));
}
