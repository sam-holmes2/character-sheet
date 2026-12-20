/**
 * Rebuilds src/domain/demo/steve.json, the fictional Steve example shown before sign-in.
 * steve.json is Steve's source of truth: `npm run build:steve` re-applies the core upgrades below
 * (core enemy and gear text, Steve's routines, pins) to it in place, needing nothing outside this repo.
 * The original one-off import came from the v1 showcase files, e.g.
 *   git show d7e937e:steve-example-data.json > /tmp/steve-v1.json
 *   git show d7e937e:steve-life-periods-events.json > /tmp/steve-life.json
 *   npx tsx scripts/build-steve-demo.ts /tmp/steve-v1.json /tmp/steve-life.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { importV1ToV2 } from '../src/domain/importV1';
import { decoupleDerivedMeasures } from './steveMeasures';
import { withCoreText } from '../src/domain/bestiary';
import { withCoreItemText } from '../src/domain/armoury';
import { importLifeData } from '../src/domain/lifeTimeline';
import type { ModeEntry } from '../src/domain/modeInference';
import type { Quest, SheetV2 } from '../src/domain/types';
import type { WorkoutSession } from '../src/domain/workout';

const LANES: Record<string, string> = {
  Hobby: 'Hobbies',
  Movement: 'Hobbies',
  Work: 'Work / edu',
  'Home & people': 'People',
  Friends: 'People',
};

const SCENE_ART_BY_ID: Record<string, string> = {
  'steve-gratitude-table': 'legacy-table',
  'steve-gratitude-library': 'legacy-library-grounded-v5',
  'steve-gratitude-workshop': 'legacy-workshop',
  'steve-gratitude-home-draft': 'legacy-home',
};

const SIDE_DUE_DATES: Record<string, { dueDate: string; dueTime?: string }> = {
  'main-quest': { dueDate: '2026-10-11' },
  'weekend-visit': { dueDate: '2026-09-21', dueTime: '19:00' },
  'home-desk': { dueDate: '2026-09-23' },
  'online-course': { dueDate: '2026-09-26' },
  'budget-review': { dueDate: '2026-09-28' },
};

function replaceAnchorDate(dates: readonly string[], anchor: string, replacement?: string): string[] {
  const filtered = dates.filter((d) => d !== anchor);
  if (replacement && !filtered.includes(replacement)) filtered.push(replacement);
  return filtered.sort();
}

function upgradeSteveQuests(quests: readonly Quest[], anchor: string): Quest[] {
  return quests.map((q) => {
    const sideDue = SIDE_DUE_DATES[q.id];
    if (sideDue) {
      return { ...q, dueDate: sideDue.dueDate, ...(sideDue.dueTime ? { dueTime: sideDue.dueTime } : {}) };
    }
    switch (q.id) {
      case 'gym':
        return {
          ...q,
          title: 'Strength workout',
          completedDates: replaceAnchorDate(q.completedDates, anchor, '2026-09-17'),
          recurrence: { freq: 'daily', interval: 2, anchor, text: 'every 2 days' },
          nextDue: anchor,
          dueTime: '18:00',
          leadMinutes: 720,
        };
      case 'reading':
        return {
          ...q,
          completedDates: replaceAnchorDate(q.completedDates, anchor, '2026-09-18'),
          recurrence: { freq: 'daily', interval: 1, anchor: '2026-03-26', text: 'every day' },
          nextDue: anchor,
          dueTime: '21:00',
          leadMinutes: 960,
        };
      case 'walking':
        return {
          ...q,
          completedDates: replaceAnchorDate(q.completedDates, anchor, '2026-09-18'),
          recurrence: { freq: 'daily', interval: 1, anchor: '2026-03-25', text: 'every day' },
          nextDue: anchor,
          dueTime: '13:00',
          leadMinutes: 480,
        };
      case 'daily-steps':
        return {
          ...q,
          recurrence: { freq: 'daily', interval: 1, anchor: '2026-09-01', text: 'every day' },
          nextDue: anchor,
        };
      case 'meal-plan':
        return {
          ...q,
          completedDates: replaceAnchorDate(q.completedDates, anchor, '2026-09-13'),
          recurrence: { freq: 'weekly', interval: 1, anchor: '2026-09-20', text: 'every week' },
          nextDue: '2026-09-20',
          dueTime: '17:00',
        };
      case 'friend-contact':
        return {
          ...q,
          completedDates: replaceAnchorDate(q.completedDates, anchor, '2026-09-15'),
          recurrence: { freq: 'weekly', interval: 1, anchor: '2026-09-22', text: 'every week' },
          nextDue: '2026-09-22',
          dueTime: '19:00',
        };
      default:
        return q;
    }
  });
}

function buildSteveModeLog(): ModeEntry[] {
  return [
    { mode: 'Sleep', startedAt: '2026-09-18T00:00:00.000Z', source: 'auto' },
    { mode: 'Rest', startedAt: '2026-09-18T07:15:00.000Z', source: 'auto' },
    { mode: 'Move', startedAt: '2026-09-18T07:45:00.000Z', source: 'auto' },
    { mode: 'Work', startedAt: '2026-09-18T08:30:00.000Z', source: 'auto' },
    { mode: 'Work', startedAt: '2026-09-18T11:15:00.000Z', source: 'auto' },
    { mode: 'Rest', startedAt: '2026-09-18T12:30:00.000Z', source: 'auto' },
    { mode: 'Work', startedAt: '2026-09-18T13:15:00.000Z', source: 'auto' },
    { mode: 'Work', startedAt: '2026-09-18T16:00:00.000Z', source: 'auto' },
    { mode: 'Create', startedAt: '2026-09-18T17:15:00.000Z', source: 'auto' },
    { mode: 'Friends', startedAt: '2026-09-18T18:30:00.000Z', source: 'manual' },
    { mode: 'Rest', startedAt: '2026-09-18T21:15:00.000Z', source: 'auto' },
    { mode: 'Sleep', startedAt: '2026-09-18T22:45:00.000Z', source: 'auto' },
    { mode: 'Rest', startedAt: '2026-09-19T07:10:00.000Z', source: 'auto' },
    { mode: 'Move', startedAt: '2026-09-19T07:45:00.000Z', source: 'auto' },
    { mode: 'Create', startedAt: '2026-09-19T08:30:00.000Z', source: 'auto' },
    { mode: 'Create', startedAt: '2026-09-19T09:45:00.000Z', source: 'auto' },
    { mode: 'Create', startedAt: '2026-09-19T10:45:00.000Z', source: 'manual' },
    { mode: 'Rest', startedAt: '2026-09-19T11:45:00.000Z', source: 'auto', gap: true },
  ];
}

function buildSteveWorkoutLog(): WorkoutSession[] {
  const pull = (
    id: string,
    date: string,
    chinReps: string,
    rowWeight: string,
    rowReps: string,
    note?: string,
  ): WorkoutSession => ({
    id,
    day: 'pull',
    date,
    startedAt: `${date}T18:10:00.000Z`,
    finishedAt: `${date}T18:34:00.000Z`,
    entries: [
      { key: 'warmup:arm-circles', name: 'Arm circles', section: 'warmup', done: true },
      { key: 'pull:chin-ups', name: 'Chin-ups', section: 'main', done: true, reps: chinReps },
      { key: 'pull:backpack-rows', name: 'Backpack rows', section: 'main', done: true, weight: rowWeight, reps: rowReps },
      { key: 'cooldown:doorway-stretch', name: 'Doorway stretch', section: 'cooldown', done: true },
    ],
    ...(note ? { note } : {}),
  });
  const push = (
    id: string,
    date: string,
    squatReps: string,
    lungeReps: string,
    note?: string,
  ): WorkoutSession => ({
    id,
    day: 'push',
    date,
    startedAt: `${date}T18:05:00.000Z`,
    finishedAt: `${date}T18:27:00.000Z`,
    entries: [
      { key: 'warmup:arm-circles', name: 'Arm circles', section: 'warmup', done: true },
      { key: 'push:squats', name: 'Squats', section: 'main', done: true, reps: squatReps },
      { key: 'push:lunges', name: 'Lunges', section: 'main', done: true, reps: lungeReps },
      { key: 'cooldown:doorway-stretch', name: 'Doorway stretch', section: 'cooldown', done: true },
    ],
    ...(note ? { note } : {}),
  });

  return [
    pull('steve-wo-1', '2026-08-22', '5, 5, 4', '10kg', '10, 10, 8'),
    push('steve-wo-2', '2026-08-25', '10, 10, 8', '6, 6, 5'),
    pull('steve-wo-3', '2026-08-29', '6, 5, 5', '10kg', '12, 10, 10', 'Kept the session short and clean.'),
    push('steve-wo-4', '2026-09-02', '12, 10, 10', '7, 6, 6'),
    pull('steve-wo-5', '2026-09-06', '6, 6, 5', '12kg', '10, 10, 8'),
    push('steve-wo-6', '2026-09-10', '12, 12, 10', '8, 7, 6'),
    pull('steve-wo-7', '2026-09-14', '7, 6, 5', '12kg', '12, 10, 10', 'Slow negatives on the last set.'),
    push('steve-wo-8', '2026-09-17', '14, 12, 10', '8, 8, 7', 'Twenty-minute focus; felt steady.'),
  ];
}

export function upgradeSteveSheet(sheet: SheetV2, anchor: string): SheetV2 {
  sheet = {
    ...sheet,
    checkInHistory: decoupleDerivedMeasures(sheet.checkInHistory),
    // Enemy names and descriptions are common-core content (src/domain/bestiary.ts), shared like skills.
    enemies: sheet.enemies.map(withCoreText).map((e) => ({ ...e, pinned: e.creatureKey === 'beholder' ? true : undefined })),
    // Weapons (values) and Armor (needs) likewise come from the core armoury (src/domain/armoury.ts).
    inventory: sheet.inventory.map(withCoreItemText).map((i) =>
      // A short weapon leads the header slot so its name is never cut off.
      i.name === 'Curiosity' ? { ...i, priority: 1 } : i.name === 'Independence' ? { ...i, priority: 4 } : i,
    ),
    // Steve plays as a Barbarian and faces the Beholder first.
    skills: sheet.skills.map((sk) => ({ ...sk, pinned: sk.id === 'steve-skill-barbarian' ? true : undefined })),
    headerConfig: { ...sheet.headerConfig, avatarSkillId: 'steve-skill-barbarian' },
  };
  const achievements = sheet.achievements.map((a) => ({
    ...a,
    featured: a.id === 'protected-free-evenings' ? true : undefined,
  }));

  const allies = sheet.allies
    .filter((a) => !/^ally-\d+$/.test(a.id) || a.description.trim().length > 0)
    .map((a) => {
      if (a.id === 'steve-gratitude-maya') return { ...a, artKey: 'WomanYoungSquare' };
      const sceneArt = SCENE_ART_BY_ID[a.id];
      return sceneArt ? { ...a, artKey: sceneArt } : a;
    });

  return {
    ...sheet,
    achievements,
    quests: upgradeSteveQuests(sheet.quests, anchor),
    allies,
    story: {
      ...sheet.story,
      journal: sheet.story.journal.filter((entry) => entry.kind !== 'combat-log'),
    },
    modeLog: buildSteveModeLog(),
    workoutLog: buildSteveWorkoutLog(),
  };
}

const [v1Path, lifePath] = process.argv.slice(2);
if (!v1Path) {
  const file = 'src/domain/demo/steve.json';
  const { anchor, sheet } = JSON.parse(readFileSync(file, 'utf8')) as { anchor: string; sheet: SheetV2 };
  writeFileSync(file, `${JSON.stringify({ anchor, sheet: upgradeSteveSheet(sheet, anchor) })}\n`);
  console.log(`Steve rebuilt in place, anchored ${anchor}`);
} else if (v1Path && lifePath) {
  const v1 = JSON.parse(readFileSync(v1Path, 'utf8')) as Record<string, unknown>;
  const anchor = String(v1._demoAnchorDate ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor)) throw new Error('Steve data has no _demoAnchorDate');

  const life = JSON.parse(readFileSync(lifePath, 'utf8')) as {
    periods: Record<string, unknown>[];
    events: Record<string, unknown>[];
  };
  const lane = (item: Record<string, unknown>, fallback: string) => ({
    ...item,
    l: LANES[String(item.l)] ?? (item.l === 'Life' ? fallback : item.l),
  });
  const { periods, events } = importLifeData({
    periods: life.periods.map((p) => lane(p, 'Chapters')),
    events: life.events.map((e) => lane(e, 'Home')),
  });

  const imported = importV1ToV2(v1);
  imported.story = { ...imported.story, lifePeriods: periods, timelineEvents: events };
  const sheet = upgradeSteveSheet(imported, anchor);
  writeFileSync('src/domain/demo/steve.json', `${JSON.stringify({ anchor, sheet })}\n`);
  console.log(`Steve: ${periods.length} periods, ${events.length} events, ${sheet.quests.length} quests, ${sheet.allies.length} allies, ${sheet.story.journal.length} journal, ${sheet.modeLog?.length ?? 0} modeLog, ${sheet.workoutLog?.length ?? 0} workoutLog, anchored ${anchor}`);
}
