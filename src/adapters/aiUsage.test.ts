import { describe, expect, it } from 'vitest';
import { batteryScale, pickAiUsage, STALE_AFTER_SEC } from './aiUsage';

const NOW = Date.parse('2026-12-19T19:30:00Z');
const T = NOW / 1000 - 30;

describe('Claude usage bars from the SwiftBar usage state', () => {
  it('keeps only allowlisted numbers per account, Personal first', () => {
    const state = {
      _notified: { Work: true },
      Work: {
        t: T,
        backoff_until: null,
        data: {
          five_hour: { utilization: 4.0, resets_at: '2026-12-19T21:00:00+00:00' },
          seven_day: { utilization: 1.0, resets_at: '2026-12-26T18:00:00+00:00' },
          extra_usage: { used_credits: 12.5, currency: 'GBP' },
          seven_day_breakdown: { rows: [{ name: 'secret project' }] },
        },
      },
      Personal: {
        t: T,
        data: {
          five_hour: { utilization: 7.4, resets_at: '2026-12-19T20:50:00+00:00' },
          seven_day: { utilization: 91.0, resets_at: '2026-12-21T00:00:00+00:00' },
        },
      },
    };
    const out = pickAiUsage(state, NOW);
    expect(out.map((e) => e.id)).toEqual(['claude-personal', 'claude-work']);
    expect(out[0]).toMatchObject({ fiveHourUsed: 7, weekUsed: 91, status: 'bad', ageSec: 30 });
    expect(out[1]).toMatchObject({ fiveHourUsed: 4, weekUsed: 1, status: 'ok' });
    expect(Object.keys(out[0]).sort()).toEqual(['ageSec', 'fiveHourReset', 'fiveHourUsed', 'id', 'label', 'status', 'weekReset', 'weekUsed']);
    expect(JSON.stringify(out)).not.toMatch(/secret|GBP|credits|notified/);
  });

  it('marks an old reading stale so the bars never pass off old numbers as live', () => {
    const state = { Personal: { t: NOW / 1000 - STALE_AFTER_SEC - 1, data: { five_hour: { utilization: 10 }, seven_day: { utilization: 20 } } } };
    expect(pickAiUsage(state, NOW)[0].status).toBe('stale');
  });

  it('survives a missing or malformed state file', () => {
    expect(pickAiUsage(null)).toEqual([]);
    expect(pickAiUsage([])).toEqual([]);
    expect(pickAiUsage({ Personal: 'x', 'bad/label': { data: { five_hour: { utilization: 5 } } } })).toEqual([]);
  });

  it('scales battery area to plan capacity (Work Max 5x vs Personal Pro)', () => {
    expect(batteryScale('Work') ** 2 / batteryScale('Personal') ** 2).toBeCloseTo(5);
    expect(batteryScale('Someone else')).toBe(1);
  });
});
