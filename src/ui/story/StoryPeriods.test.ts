import { describe, expect, it } from 'vitest';
import type { StoryPeriodSummary } from '../../domain/storyBridge';
import { mergePeriods, periodTitle } from './StoryPeriods';

const bridge = (key: string, granularity: StoryPeriodSummary['granularity'], start: string, end: string): StoryPeriodSummary => ({
  key,
  granularity,
  start,
  end,
  status: 'draft',
  origin: 'review-pipeline',
  paragraphs: [{ text: 'account', quotes: [] }],
  quotes: [],
});

describe('Journal periods', () => {
  const journal = [
    { id: 'w', date: '2026-10-19', kind: 'reflection' as const, chapter: 'week:2026-W43', text: 'confirmed week' },
    { id: 'e', date: '2026-08-02', kind: 'experience' as const, text: 'an entry' },
  ];

  it('prefers the confirmed sheet summary and keeps the bridge account beside it', () => {
    const weeks = mergePeriods(journal, [bridge('2026-W43', 'week', '2026-10-19', '2026-10-25'), bridge('2026-W44', 'week', '2026-10-26', '2026-11-01')], 'week');
    expect(weeks.map((w) => [w.key, w.status, !!w.bridge])).toEqual([
      ['2026-W44', 'draft', true],
      ['2026-W43', 'confirmed', true],
    ]);
  });

  it('gives every journal quarter a card, replaced by an account when one exists', () => {
    const q = mergePeriods(journal, [bridge('2026-Q4', 'quarter', '2026-10-01', '2026-12-31')], 'quarter');
    expect(q.map((p) => [p.key, p.status])).toEqual([
      ['2026-Q4', 'draft'],
      ['2026-Q3', 'none'],
    ]);
    expect(mergePeriods(journal, [], 'year').map((p) => p.key)).toEqual(['2026']);
  });

  it('titles periods', () => {
    expect(periodTitle({ key: '2026-W43', granularity: 'week', start: '2026-10-19', end: '2026-10-25' })).toBe('Week 43 · 19 Oct to 25 Oct 2026');
    expect(periodTitle({ key: '2026-Q4', granularity: 'quarter', start: '2026-10-01', end: '2026-12-31' })).toBe('Q4 2026 · 1 Oct to 31 Dec');
  });
});
