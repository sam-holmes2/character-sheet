/**
 * Neutral UI contract for the local dev story bridge (`/__story-sources`).
 * The local plugin supplies summaries and snippets; the UI only renders what it returns.
 */

export type StoryGranularity = 'day' | 'week' | 'month' | 'quarter' | 'year';
export const PERIOD_GRANULARITIES = ['week', 'month', 'quarter', 'year'] as const;
export type PeriodGranularity = (typeof PERIOD_GRANULARITIES)[number];

/** A verbatim quote pinned to its source file. */
export interface MibQuote {
  quote: string;
  /** Relative path inside the local journal/transcript store. */
  path: string;
  turnId?: string;
  line?: number;
  date: string;
  label?: string;
}

export interface StoryPeriodParagraph {
  text: string;
  /** Indexes into the period's `quotes`. */
  quotes: number[];
}

export interface StoryPeriodSummary {
  key: string;
  granularity: PeriodGranularity;
  start: string;
  end: string;
  status: 'confirmed' | 'draft';
  origin: 'review-pipeline' | 'story-draft';
  title?: string;
  paragraphs: StoryPeriodParagraph[];
  quotes: MibQuote[];
  coverage?: string;
}

export interface JournalIndexItem {
  path: string;
  date: string;
  kind: 'journal' | 'journal-chat';
  bytes: number;
}

export interface StoryDraftEntry {
  date: string;
  title: string;
  summary?: string;
}

export interface StorySummaryResponse {
  ok: boolean;
  periods: StoryPeriodSummary[];
  total: number;
  offset: number;
  limit: number;
  journalIndex: { items: JournalIndexItem[]; total: number };
  draftEntries: StoryDraftEntry[];
}

export interface StorySnippetResponse {
  ok: boolean;
  error?: string;
  path?: string;
  /** 1-based number of the first returned line. */
  startLine?: number;
  lines?: string[];
  /** 1-based line where the quote begins, when one was asked for and found. */
  matchLine?: number | null;
  totalLines?: number;
  nextOffset?: number | null;
}

export interface ModelReadSection {
  /** Matches one of the response's `files`; the private add-on decides which files there are. */
  path: string;
  heading: string;
  body: string;
  highlight: boolean;
}

export interface ModelReadResponse {
  ok: boolean;
  sections: ModelReadSection[];
  files: { path: string; modifiedAt: string | null; title?: string; blurb?: string }[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function periodGranularity(key: string): PeriodGranularity | null {
  if (/^\d{4}-W\d{2}$/.test(key)) return 'week';
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) return 'month';
  if (/^\d{4}-Q[1-4]$/.test(key)) return 'quarter';
  if (/^\d{4}$/.test(key)) return 'year';
  return null;
}

/** Inclusive ISO bounds of a period key (`YYYY-Www`, `YYYY-MM`, `YYYY-Qn`, `YYYY`). */
export function periodBounds(key: string): { start: string; end: string } | null {
  const g = periodGranularity(key);
  if (!g) return null;
  const y = Number(key.slice(0, 4));
  if (g === 'week') {
    const w = Number(key.slice(6));
    // ISO week 1 holds 4 January.
    const jan4 = Date.UTC(y, 0, 4);
    const dow = (new Date(jan4).getUTCDay() + 6) % 7;
    const start = jan4 - dow * 86_400_000 + (w - 1) * 7 * 86_400_000;
    return { start: isoOf(new Date(start)), end: isoOf(new Date(start + 6 * 86_400_000)) };
  }
  if (g === 'month') {
    const m = Number(key.slice(5));
    return { start: isoOf(new Date(Date.UTC(y, m - 1, 1))), end: isoOf(new Date(Date.UTC(y, m, 0))) };
  }
  if (g === 'quarter') {
    const q = Number(key.slice(6));
    return { start: isoOf(new Date(Date.UTC(y, (q - 1) * 3, 1))), end: isoOf(new Date(Date.UTC(y, q * 3, 0))) };
  }
  return { start: `${y}-01-01`, end: `${y}-12-31` };
}
