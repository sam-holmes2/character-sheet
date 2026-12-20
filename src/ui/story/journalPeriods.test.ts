import { describe, expect, it } from 'vitest';
import type { JournalEntry } from '../../domain/types';
import { groupJournal, onThisDay, parsePeriodChapter } from './journalPeriods';

const je = (id: string, date: string, kind: JournalEntry['kind'] = 'experience', chapter?: string): JournalEntry => ({
  id,
  date,
  text: id,
  kind,
  chapter,
});

describe('parsePeriodChapter', () => {
  it('parses contract chapters on reflections only', () => {
    expect(parsePeriodChapter(je('a', '2026-03-01', 'reflection', 'month:2026-03'))).toEqual({ scale: 'month', key: '2026-03' });
    expect(parsePeriodChapter(je('b', '2026-01-01', 'reflection', 'year:2026'))).toEqual({ scale: 'year', key: '2026' });
    expect(parsePeriodChapter(je('c', '2026-03-09', 'reflection', 'week:2026-W11'))).toEqual({ scale: 'week', key: '2026-W11' });
    expect(parsePeriodChapter(je('d', '2026-03-01', 'experience', 'month:2026-03'))).toBeNull();
    expect(parsePeriodChapter(je('e', '2026-03-01', 'reflection', 'Spring Reset'))).toBeNull();
    expect(parsePeriodChapter(je('f', '2026-03-01', 'reflection', 'month:March'))).toBeNull();
  });
});

describe('groupJournal', () => {
  it('lifts month and year summaries above their period and keeps weeks inline', () => {
    const years = groupJournal([
      je('e1', '2026-03-14'),
      je('w11', '2026-03-09', 'reflection', 'week:2026-W11'),
      je('m3', '2026-03-01', 'reflection', 'month:2026-03'),
      je('y26', '2026-01-01', 'reflection', 'year:2026'),
      je('m2', '2026-02-01', 'reflection', 'month:2026-02'),
      je('old', '2019-06-02'),
    ]);
    expect(years.map((y) => y.year)).toEqual(['2026', '2019']);
    const y26 = years[0];
    expect(y26.summary?.id).toBe('y26');
    expect(y26.months.map((m) => m.ym)).toEqual(['2026-03', '2026-02']);
    expect(y26.months[0].summary?.id).toBe('m3');
    expect(y26.months[0].entries.map((e) => e.id)).toEqual(['e1', 'w11']);
    expect(y26.months[1].entries).toEqual([]);
    expect(y26.entryCount).toBe(2);
  });
});

describe('onThisDay', () => {
  it('returns earlier-year entries on today with years elapsed', () => {
    const hits = onThisDay([je('a', '2024-12-19'), je('b', '2016-12-19'), je('c', '2026-12-19'), je('d', '2025-12-18')], '2026-12-19');
    expect(hits.map((h) => [h.entry.id, h.yearsAgo])).toEqual([
      ['a', 2],
      ['b', 10],
    ]);
  });
});
