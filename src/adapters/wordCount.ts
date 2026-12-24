import { dayOf } from '../domain/localDay';
import { addDaysIso } from '../domain/belts';
import type { SheetV2 } from '../domain/types';
import {
  aggregateWordSamples,
  countWords,
  type DailyWordCountEntry,
  type WordHarnessId,
  type WordSample,
} from './wordCountTypes';

export type { DailyWordCountEntry, WordHarnessId };

export interface WordCountAdapter {
  fetchDailyWordCounts(dateRange: readonly string[]): Promise<DailyWordCountEntry[]>;
}

const CLIENT_TTL_MS = 30_000;
const clientCache = new Map<number, { atMs: number; byDate: Map<string, DailyWordCountEntry> }>();
const clientInflight = new Map<number, Promise<Map<string, DailyWordCountEntry>>>();

function readCachedRange(dateRange: readonly string[], nowMs: number): DailyWordCountEntry[] | null {
  const days = Math.max(1, dateRange.length);
  let best: { days: number; atMs: number; byDate: Map<string, DailyWordCountEntry> } | null = null;
  for (const [cachedDays, entry] of clientCache.entries()) {
    if (nowMs - entry.atMs >= CLIENT_TTL_MS) {
      clientCache.delete(cachedDays);
      continue;
    }
    if (cachedDays >= days && (!best || cachedDays < best.days)) {
      best = { days: cachedDays, ...entry };
    }
  }
  if (!best) return null;
  // Ensure every requested date is within the cached map or matches today's range.
  return dateRange.map((date) => best.byDate.get(date) ?? { date, total: 0, byHarness: {} });
}

export function peekCachedDailyWordCounts(dateRange: readonly string[]): DailyWordCountEntry[] | null {
  if (!import.meta.env.DEV || dateRange.length === 0) return null;
  return readCachedRange(dateRange, Date.now());
}

export class LocalDevWordCountAdapter implements WordCountAdapter {
  async fetchDailyWordCounts(dateRange: readonly string[]): Promise<DailyWordCountEntry[]> {
    if (!import.meta.env.DEV || typeof fetch === 'undefined') {
      return dateRange.map((date) => ({ date, total: 0, byHarness: {} }));
    }
    const nowMs = Date.now();
    const cached = readCachedRange(dateRange, nowMs);
    if (cached) return cached;

    const days = Math.max(1, dateRange.length);
    let flight = clientInflight.get(days);
    if (!flight) {
      flight = (async () => {
        const res = await fetch(`/__local-word-counts.json?days=${days}`, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) return new Map<string, DailyWordCountEntry>();
        const data = (await res.json()) as { days?: DailyWordCountEntry[] };
        const byDate = new Map((data.days ?? []).map((d) => [d.date, d]));
        clientCache.set(days, { atMs: Date.now(), byDate });
        return byDate;
      })();
      clientInflight.set(days, flight);
    }

    try {
      const byDate = await flight;
      return dateRange.map((date) => byDate.get(date) ?? { date, total: 0, byHarness: {} });
    } catch {
      return dateRange.map((date) => ({ date, total: 0, byHarness: {} }));
    } finally {
      if (clientInflight.get(days) === flight) clientInflight.delete(days);
    }
  }
}

export class StaticWordCountAdapter implements WordCountAdapter {
  constructor(private readonly entries: readonly DailyWordCountEntry[] = []) {}

  async fetchDailyWordCounts(dateRange: readonly string[]): Promise<DailyWordCountEntry[]> {
    const byDate = new Map(this.entries.map((e) => [e.date, e]));
    return dateRange.map((date) => byDate.get(date) ?? { date, total: 0, byHarness: {} });
  }
}

export function buildRecentDateRange(todayIso: string, numDays = 7): string[] {
  const out: string[] = [];
  for (let i = -(numDays - 1); i <= 0; i += 1) {
    out.push(addDaysIso(todayIso, i));
  }
  return out;
}

/** Merge in-app writing inside Character Sheet (Inbox rawLog + Check-in notes) into the Journal bucket. */
export function mergeSheetWritingIntoDailyCounts(
  entries: readonly DailyWordCountEntry[],
  sheet: Pick<SheetV2, 'rawLog' | 'checkInHistory'>,
): DailyWordCountEntry[] {
  const dateRange = entries.map((e) => e.date);
  const sheetSamples: WordSample[] = [];

  for (const item of sheet.rawLog) {
    const date = dayOf(item.at);
    const words = countWords(item.text);
    if (words > 0) sheetSamples.push({ date, words });
  }
  for (const reading of sheet.checkInHistory) {
    if (!reading.note) continue;
    const words = countWords(reading.note);
    if (words > 0) sheetSamples.push({ date: reading.date, words });
  }

  const csOnly = aggregateWordSamples({ journal: sheetSamples }, dateRange);
  return entries.map((entry, idx) => {
    const extra = csOnly[idx]?.byHarness.journal ?? 0;
    if (extra === 0) return entry;
    return {
      date: entry.date,
      total: entry.total + extra,
      byHarness: {
        ...entry.byHarness,
        journal: (entry.byHarness.journal ?? 0) + extra,
      },
    };
  });
}
