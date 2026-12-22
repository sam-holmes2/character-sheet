import { describe, expect, it } from 'vitest';
import { buildQuestInsights } from './questInsights';
import type { CheckInReading, Quest } from './types';

function makeRegularQuest(overrides: Partial<Quest> = {}): Quest {
  return {
    id: 'q-sport',
    kind: 'regular',
    title: 'Sport class',
    priority: 1,
    progress: 0,
    xpReward: 20,
    completedDates: [],
    ...overrides,
  };
}

describe('questInsights', () => {
  it('builds a 60-day intensity strip, streak, and 30d/all-time cadence without counting pending today as missed', () => {
    // 2026-12-19 is Saturday (dow 6). Scheduled Tue(2), Thu(4), Sat(6).
    const quest = makeRegularQuest({
      daysOfWeek: [2, 4, 6],
      completedDates: ['2026-11-10', '2026-12-12', '2026-12-15', '2026-12-17'],
      completionStatus: {
        '2026-12-15': 'on_time',
        '2026-12-17': 'late',
        '2026-12-10': 'missed',
      },
    });

    const insights = buildQuestInsights(quest, [], '2026-12-19');

    expect(insights.cells).toHaveLength(60);
    expect(insights.cells[0]?.dateIso).toBe('2026-10-21');
    expect(insights.cells[59]?.dateIso).toBe('2026-12-19');
    expect(insights.cells[59]?.status).toBe('pending');
    expect(insights.cells[57]).toMatchObject({ dateIso: '2026-12-17', status: 'late', intensity: 70 });
    expect(insights.cells[55]).toMatchObject({ dateIso: '2026-12-15', status: 'done', intensity: 100 });
    expect(insights.cells[50]).toMatchObject({ dateIso: '2026-12-10', status: 'missed', intensity: 0 });

    expect(insights.totalCompletions).toBe(4);
    expect(insights.done30d).toBe(3); // Dec 12, 15, 17 (Nov 10 is outside 30d window starting Nov 20)
    expect(insights.missed30d).toBe(1);
    // Scheduled Tue/Thu/Sat between 2026-11-20 (Fri) and 2026-12-19 (Sat): 13 days, minus pending today = 12
    expect(insights.scheduled30d).toBe(12);
    expect(insights.rate30d).toBe(25);
    expect(insights.cadence30dPerWeek).toBe(0.7);
    // Span from 2026-11-10 to 2026-12-19 is 40 days -> 4 / 40 * 7 = 0.7/wk
    expect(insights.cadenceAllPerWeek).toBe(0.7);
    expect(insights.streak).toBe(3);
    expect(insights.lastDoneIso).toBe('2026-12-17');
  });

  it('guards against small-N noise and returns no correlations when done or off days are too few', () => {
    const quest = makeRegularQuest({
      completedDates: ['2026-12-18'], // only 1 done day -> below MIN_GROUP (2)
    });
    const history: CheckInReading[] = [
      { date: '2026-12-14', measures: { energy: 40, move: 30 } },
      { date: '2026-12-15', measures: { energy: 42, move: 32 } },
      { date: '2026-12-16', measures: { energy: 45, move: 35 } },
      { date: '2026-12-17', measures: { energy: 44, move: 34 } },
      { date: '2026-12-18', measures: { energy: 95, move: 95 } },
    ];

    const insights = buildQuestInsights(quest, history, '2026-12-19');
    expect(insights.topCorrelations).toEqual([]);
    expect(insights.correlationWindowDays).toBe(5);
    expect(insights.correlationDoneDays).toBe(1);
    expect(insights.correlationNotDoneDays).toBe(4);
  });

  it('ranks top positive and negative check-in measure correlations cleanly when sample guard passes', () => {
    const quest = makeRegularQuest({
      completedDates: ['2026-12-12', '2026-12-15', '2026-12-17'],
    });
    const history: CheckInReading[] = [
      { date: '2026-12-11', measures: { move: 30, energy: 45, rest: 75, clarity: 60 } },
      { date: '2026-12-12', measures: { move: 85, energy: 78, rest: 55, clarity: 60 } },
      { date: '2026-12-13', measures: { move: 35, energy: 48, rest: 78, clarity: 61 } },
      { date: '2026-12-15', measures: { move: 90, energy: 82, rest: 52, clarity: 59 } },
      { date: '2026-12-16', measures: { move: 32, energy: 46, rest: 76, clarity: 60 } },
      { date: '2026-12-17', measures: { move: 88, energy: 80, rest: 54, clarity: 60 } },
    ];

    const insights = buildQuestInsights(quest, history, '2026-12-19');
    expect(insights.topCorrelations).toHaveLength(3);
    expect(insights.topCorrelations.map((c) => c.measureId)).toEqual(['move', 'energy', 'rest']);

    const moveCorr = insights.topCorrelations[0]!;
    expect(moveCorr.meanWhenDone).toBe(87.7);
    expect(moveCorr.meanWhenNotDone).toBe(32.3);
    expect(moveCorr.delta).toBe(55.3);
    expect(moveCorr.r).toBeGreaterThan(0.95);
    expect(moveCorr.doneDays).toBe(3);
    expect(moveCorr.notDoneDays).toBe(3);

    const restCorr = insights.topCorrelations[2]!;
    expect(restCorr.delta).toBeLessThan(-20);
    expect(restCorr.r).toBeLessThan(-0.9);
  });

  it('ignores ancient check-ins outside the active window and handles unscheduled regular quests', () => {
    const quest = makeRegularQuest({
      completedDates: ['2026-12-16', '2026-12-18'],
    });
    const history: CheckInReading[] = [
      // Ancient 2024 data should not pollute a habit started in Dec 2026
      { date: '2024-01-10', measures: { move: 100 } },
      { date: '2024-01-11', measures: { move: 100 } },
      { date: '2024-01-12', measures: { move: 100 } },
      { date: '2026-12-15', measures: { move: 40 } },
      { date: '2026-12-16', measures: { move: 80 } },
      { date: '2026-12-17', measures: { move: 42 } },
      { date: '2026-12-18', measures: { move: 84 } },
      { date: '2026-12-19', measures: { move: 44 } },
    ];

    const insights = buildQuestInsights(quest, history, '2026-12-19');
    expect(insights.rate30d).toBeNull();
    expect(insights.cadenceAllPerWeek).toBeNull(); // < 7 days span
    expect(insights.correlationWindowDays).toBe(5);
    expect(insights.topCorrelations[0]?.measureId).toBe('move');
    expect(insights.topCorrelations[0]?.delta).toBe(40);
  });
});
