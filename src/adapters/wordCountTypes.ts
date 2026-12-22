export type WordHarnessId = 'antigravity' | 'claude' | 'codex' | 'journal';

export interface DailyWordCountEntry {
  date: string;
  total: number;
  byHarness: Partial<Record<WordHarnessId, number>>;
}

export interface WordSample {
  date: string;
  words: number;
}

export function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const matches = cleaned.match(/\S+/g);
  return matches ? matches.length : 0;
}

export function aggregateWordSamples(
  harnessSamples: Partial<Record<WordHarnessId, readonly WordSample[]>>,
  dateRange: readonly string[],
): DailyWordCountEntry[] {
  const dateSet = new Set(dateRange);
  const byDate = new Map<string, DailyWordCountEntry>();
  for (const date of dateRange) {
    byDate.set(date, { date, total: 0, byHarness: {} });
  }

  for (const [harness, samples] of Object.entries(harnessSamples) as [
    WordHarnessId,
    readonly WordSample[] | undefined,
  ][]) {
    if (!samples) continue;
    for (const sample of samples) {
      if (!dateSet.has(sample.date) || sample.words <= 0) continue;
      const bucket = byDate.get(sample.date)!;
      bucket.byHarness[harness] = (bucket.byHarness[harness] ?? 0) + sample.words;
      bucket.total += sample.words;
    }
  }

  return dateRange.map((date) => byDate.get(date)!);
}
