import { setQuestOutcome } from './actions';
import { describe, expect, it } from 'vitest';
import { ALLY_ART } from '../assets/allyArt';
import { createDemoSheet, refreshSteveExample, shiftDates } from './demoSheet';
import { modeSegments } from './modeInference';
import { laterItems, splitDoNowUpcoming } from './questSchedule';
import { exerciseHistories, trainingTotals } from './trainingStats';
import { isStrengthQuest } from './workout';

describe('Steve demo sheet', () => {
  it('shows the same bars now as in the latest check-in', () => {
    const sheet = createDemoSheet('2026-12-20');
    expect(sheet.checkIn).toEqual(sheet.checkInHistory.at(-1)!.measures);
  });

  it('is the fictional Steve, with his last Check-in on the day it is opened', () => {
    const sheet = createDemoSheet('2026-12-16');
    expect(sheet.name).toBe('Steve');
    expect(sheet.lastCheckInAt?.slice(0, 10)).toBe('2026-12-16');
    expect(sheet.story.lifePeriods.length).toBeGreaterThan(10);
    expect(sheet.checkInHistory.length).toBeGreaterThan(100);
  });

  it('features Shared Three Photographs, cleanly splits Now/Later/Workout, and avoids duplicate combat-log/stub allies', () => {
    const sheet = createDemoSheet('2026-12-20');
    expect(sheet.achievements.find((a) => a.featured)?.id).toBe('shared-three-photos');

    const split = splitDoNowUpcoming(sheet.quests, '2026-12-20T11:30');
    expect(split.doNow.some((i) => i.quest.kind === 'main')).toBe(false);
    expect(split.doNow.some((i) => isStrengthQuest(i.quest))).toBe(true);
    const later = laterItems(split.upcoming);
    expect(later.some((i) => i.quest.kind === 'regular')).toBe(true);
    expect(later.some((i) => i.quest.kind === 'side' && Boolean(i.quest.dueDate))).toBe(true);

    const maya = sheet.allies.find((a) => a.id === 'steve-gratitude-maya');
    expect(maya?.pinnedToHeader).toBe(true);
    expect(sheet.mainQuest.title).toBe('Build a happy, healthy life with the people I love');
    expect(sheet.quests.find(q => q.kind === 'main')).toMatchObject({
      title: sheet.mainQuest.title, nextStep: sheet.mainQuest.nextStep,
      doneWhen: sheet.mainQuest.doneWhen, whyItMatters: sheet.mainQuest.whyItMatters,
    });
    expect(maya?.artKey).toBe('WomanYoungSquare');
    const scenes = sheet.allies.filter((a) => a.kind === 'scene');
    expect(new Set(scenes.map((a) => a.artKey)).size).toBe(scenes.length);
    for (const a of sheet.allies) {
      expect(a.description.trim().length).toBeGreaterThan(0);
      expect(ALLY_ART[a.artKey]).toBeDefined();
    }

    expect(sheet.story.journal.some((j) => j.kind === 'combat-log')).toBe(false);

    const from = new Date(2026, 11, 20).getTime();
    const to = new Date(2026, 11, 20, 11, 30).getTime();
    expect(modeSegments(sheet.modeLog ?? [], from, to).length).toBeGreaterThan(2);

    const totals = trainingTotals(sheet.workoutLog, '2026-12-20');
    expect(totals.sessions).toBeGreaterThanOrEqual(6);
    const mainExercises = exerciseHistories(sheet.workoutLog).filter((h) => h.section === 'main');
    expect(mainExercises.map((h) => h.key).sort()).toEqual([
      'pull:backpack-rows',
      'pull:chin-ups',
      'push:lunges',
      'push:squats',
    ]);
  });

  it('preserves a visitor’s own quest and pinned ally when refreshing old example gear', () => {
    const sheet = createDemoSheet('2026-12-21');
    sheet.mainQuest.title = 'Build a boat';
    const sword = sheet.inventory.find(i => i.id === 'loot-4')!;
    Object.assign(sword, { name: 'Independence', priority: 4, description: 'Know what matters and choose the next step yourself.' });
    Object.assign(sheet.inventory.find(i => i.id === 'loot-1')!, { name: 'Curiosity', priority: 1 });
    for (const ally of sheet.allies) ally.pinnedToHeader = ally.name === 'Leo';
    const updated = refreshSteveExample(sheet);
    expect(updated.mainQuest.title).toBe('Build a boat');
    expect(updated.allies.find(a => a.pinnedToHeader)?.name).toBe('Leo');
    expect(updated.inventory.find(i => i.id === 'loot-4')?.name).toBe('Sword of Courage');
    expect(refreshSteveExample(updated)).toBe(updated);
  });

  it('moves dates in values and keys, and leaves ids and text alone', () => {
    const moved = shiftDates(
      { at: '2026-09-19T12:00:00.000Z', day: '2026-09-19', id: 'lp-2026-09-19-x', note: 'on 2026-09-19 we', log: { '2026-09-18': 1 } },
      3,
    );
    expect(moved).toEqual({
      at: '2026-09-22T12:00:00.000Z',
      day: '2026-09-22',
      id: 'lp-2026-09-19-x',
      note: 'on 2026-09-19 we',
      log: { '2026-09-21': 1 },
    });
  });
});

describe('Steve demo check-ins look like a person', () => {
  const pearson = (a: number[], b: number[]) => {
    const n = a.length;
    const ma = a.reduce((x, y) => x + y, 0) / n;
    const mb = b.reduce((x, y) => x + y, 0) / n;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return num / Math.sqrt(da * db);
  };

  it('has no pair of measures that move in lockstep (Stats would show r = 1.00)', () => {
    const h = createDemoSheet('2026-12-20').checkInHistory;
    const keys = Object.keys(h[0].measures) as (keyof (typeof h)[0]['measures'])[];
    for (const a of keys) {
      for (const b of keys) {
        if (a >= b) continue;
        const r = pearson(h.map((e) => e.measures[a] ?? 0), h.map((e) => e.measures[b] ?? 0));
        expect(Math.abs(r), `${a} vs ${b}`).toBeLessThan(0.95);
      }
    }
  });

  it('lets every due Quest in the example earn XP when it is first ticked', () => {
    const today = '2026-12-23';
    const sheet = createDemoSheet(today);
    const none = sheet.quests.filter((q) => q.xpReward > 0 && !q.completedDates.includes(today) && setQuestOutcome(sheet, q.id, today, 'on_time').xpGained === 0);
    expect(none.map((q) => q.title)).toEqual([]);
  });
});
