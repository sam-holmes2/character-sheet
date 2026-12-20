import { describe, expect, it } from 'vitest';
import { MAX_REST_MINS, getRunningRest, restMinutesForDate, startRest, stopRest } from './restTimers';

describe('Rest timers', () => {
  it('times sessions, closes the open one when another starts, and sums per day', () => {
    const t = (h: number, m: number) => new Date(2026, 11, 13, h, m);
    let log = startRest([], 'rest', t(9, 0));
    expect(getRunningRest(log)?.kind).toBe('rest');
    log = startRest(log, 'rest', t(9, 20)); // closes the first at 20m
    log = stopRest(log, t(9, 45));
    expect(getRunningRest(log)).toBeNull();
    expect(restMinutesForDate(log, '2026-12-13')).toEqual({ rest: 45 });
  });

  it('caps a forgotten timer instead of logging a whole day', () => {
    const log = stopRest(startRest([], 'rest', new Date(2026, 11, 13, 13, 0)), new Date(2026, 11, 14, 8, 0));
    expect(log[0]?.minutes).toBe(MAX_REST_MINS);
  });
});
