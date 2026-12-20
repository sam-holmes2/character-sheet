import { describe, expect, it } from 'vitest';
import {
  buildFeltSeries,
  buildTicks,
  importLifeData,
  isoToMs,
  KEY_IMPORTANCE,
  laneOf,
  packTracks,
  tickUnitFor,
} from './lifeTimeline';

describe('Story life timeline', () => {
  it('imports v1 life data with lanes, key flags and stable ids', () => {
    const raw = {
      periods: [
        { n: 'Club Season', l: 'Sport', a: '2019-01-01', b: '2021-06-01', d: 'grind', f: 1 },
        { n: 'Now', l: 'Chapters', a: '2025-01-01', b: '', d: '', f: 0 },
        { n: 'Bad', l: 'Sport', a: 'not a date' },
      ],
      events: [{ n: 'Spring Open', l: 'Sport', t: '2022-05-01', d: 'gold', hot: 1 }, { n: 'Odd', l: 'Mystery', t: '2020-01-01' }],
    };
    const a = importLifeData(raw);
    const b = importLifeData(raw);
    expect(a.periods.map((p) => p.id)).toEqual(b.periods.map((p) => p.id));
    expect(a.periods).toHaveLength(2);
    expect(a.periods[0]).toMatchObject({ lane: 'Sport', category: 'pursuits', importance: KEY_IMPORTANCE, endDate: '2021-06-01' });
    expect(a.periods[1]!.endDate).toBeUndefined();
    expect(a.events[0]).toMatchObject({ lane: 'Sport', importance: KEY_IMPORTANCE });
    expect(laneOf(a.events[1]!)).toBe('Frameworks');
  });

  it('picks finer calendar ticks as zoom increases', () => {
    expect(tickUnitFor(0.05)).toBe('decade');
    expect(tickUnitFor(0.2)).toBe('year');
    expect(tickUnitFor(2)).toBe('month');
    expect(tickUnitFor(8)).toBe('week');
    expect(tickUnitFor(60)).toBe('day');
    const ticks = buildTicks(isoToMs('2026-01-15'), isoToMs('2026-04-15'), 2);
    expect(ticks.filter((t) => t.ms >= isoToMs('2026-01-15')).map((t) => t.label)).toEqual(['Feb', 'Mar', 'Apr']);
  });

  it('packs overlapping spans into separate tracks', () => {
    const tracks = packTracks([
      { id: 'a', x0: 0, x1: 100 },
      { id: 'b', x0: 50, x1: 120 },
      { id: 'c', x0: 110, x1: 150 },
    ]);
    expect([tracks.get('a'), tracks.get('b'), tracks.get('c')]).toEqual([0, 1, 0]);
  });

  it('averages the 4-Element Check-in per bucket and falls back on legacy rows', () => {
    const series = buildFeltSeries(
      [
        { date: '2026-11-02', measures: { rest: 40, move: 60, clarity: 80, health: 50 } },
        { date: '2026-11-20', measures: { rest: 20, clarity: 40, connection: 70 } },
        { date: '2025-03-04', measures: { rest: 30, move: 50 } },
      ],
      'month',
    );
    expect(series).toEqual([
      { ms: Date.UTC(2025, 2, 1), clarity: null, energy: null, health: null, connection: null, legacy: 40 },
      { ms: Date.UTC(2026, 10, 1), clarity: 60, energy: null, health: 50, connection: 70, legacy: null },
    ]);
  });
});
