import { addDaysIso } from './belts';
import { stockRoster } from './catalogueView';
import steve from './demo/steve.json';
import { normalizeV2 } from './importV1';
import type { SheetV2 } from './types';
import type { WorkoutPlan } from './workout';

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function shiftString(s: string, days: number): string {
  if (DATE.test(s)) return new Date(Date.parse(`${s}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  if (DATE_TIME.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? s : new Date(ms + days * DAY_MS).toISOString();
  }
  return s;
}

/** Moves every date (values and date keys) by whole days, so the story keeps its shape. */
export function shiftDates<T>(value: T, days: number): T {
  if (typeof value === 'string') return shiftString(value, days) as T;
  if (Array.isArray(value)) return value.map((v) => shiftDates(v, days)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [shiftString(k, days), shiftDates(v, days)]),
    ) as T;
  }
  return value;
}

/** Steve's home routine, so the demo can show a workout being logged. */
const STEVE_WORKOUTS: WorkoutPlan = {
  routines: {
    warmup: [{ key: 'warmup:arm-circles', name: 'Arm circles' }],
    pull: [
      { key: 'pull:chin-ups', name: 'Chin-ups' },
      { key: 'pull:backpack-rows', name: 'Backpack rows', weight: '10kg' },
    ],
    push: [
      { key: 'push:squats', name: 'Squats' },
      { key: 'push:lunges', name: 'Lunges' },
    ],
    cooldown: [{ key: 'cooldown:doorway-stretch', name: 'Doorway stretch' }],
  },
  liftsPerWeek: 2,
  dayNames: { pull: 'Upper body', push: 'Legs' },
};

/** The fictional Steve example, moved so his latest day is today. Shown until a device joins a real sheet. */
export function createDemoSheet(todayIso: string): SheetV2 {
  const days = Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${steve.anchor}T00:00:00Z`)) / DAY_MS);
  const sheet = normalizeV2(shiftDates(steve.sheet, days) as unknown as Record<string, unknown>);
  // XP already logged for a Quest not yet done today would make its first tick earn nothing.
  const open = new Set(sheet.quests.filter((q) => !q.completedDates.includes(todayIso)).map((q) => q.id));
  const xpLog = sheet.xpLog.map((x) => (x.sourceType === 'quest' && x.date === todayIso && open.has(x.sourceId) ? { ...x, date: addDaysIso(todayIso, -1) } : x));
  return { ...sheet, xpLog, ...stockRoster(sheet), workoutPlan: STEVE_WORKOUTS };
}

/** Refresh only recognizable stock fields in an existing visitor demo. Keep edits and progress. */
export function refreshSteveExample(sheet: SheetV2): SheetV2 {
  if (sheet.name !== 'Steve' || sheet.headerConfig.avatarSkillId !== 'steve-skill-barbarian'
    || !sheet.allies.some(a => a.id === 'steve-gratitude-maya')) return sheet;

  const oldTitle = 'Get my evenings back while settling into the new job';
  const current = steve.sheet.mainQuest;
  const project = {
    title: current.title, nextStep: current.nextStep,
    doneWhen: current.doneWhen, whyItMatters: current.whyItMatters,
  };
  const originalQuest = sheet.mainQuest.title === oldTitle
    && sheet.mainQuest.nextStep === 'Agree the two evenings and the handover.'
    && sheet.mainQuest.whyItMatters === 'Steve likes his new job and wants a life outside it too.'
    && sheet.mainQuest.doneWhen === 'Keep two work-free evenings each week for four consecutive weeks, then decide which arrangements to keep.'
    && sheet.mainQuest.description === 'Finish work at the agreed time on two chosen days each week, leaving Steve free to exercise, make photographs, see friends or do something else.';
  const marketQuest = sheet.mainQuest.title === "Make a photo zine about the Saturday market"
    && sheet.mainQuest.nextStep === "Ask the flower seller if I can photograph her setting up."
    && sheet.mainQuest.whyItMatters === "I want the traders to see what I love about their stalls."
    && sheet.mainQuest.doneWhen === "Choose 12 photos, print ten copies and give the traders their copies."
    && sheet.mainQuest.description === "Tell the story of one market day, from the first van arriving to the last stall folding up.";
  const stockQuest = originalQuest || marketQuest;
  const stockKit = sheet.inventory.some(i => i.id === 'loot-1' && i.name === 'Curiosity' && i.priority === 1)
    && sheet.inventory.some(i => i.id === 'loot-4' && i.name === 'Independence' && i.priority === 4 && i.description === 'Know what matters and choose the next step yourself.');
  const stockTitle = sheet.achievements.some(a => a.featured && a.id === 'protected-free-evenings');
  const showMaya = !sheet.headerConfig.showAlly && !sheet.allies.some(a => a.pinnedToHeader);
  if (!stockQuest && !stockKit && !stockTitle) return sheet;
  return {
    ...sheet,
    mainQuest: stockQuest ? { ...sheet.mainQuest, ...project, description: current.description } : sheet.mainQuest,
    quests: sheet.quests.map(q => stockQuest && q.kind === 'main' && q.title === sheet.mainQuest.title && q.nextStep === sheet.mainQuest.nextStep && q.doneWhen === sheet.mainQuest.doneWhen && q.whyItMatters === sheet.mainQuest.whyItMatters ? { ...q, ...project } : q),
    achievements: sheet.achievements.map(a => stockTitle ? { ...a, featured: a.id === 'shared-three-photos' } : a),
    allies: sheet.allies.map(a => showMaya && a.id === 'steve-gratitude-maya' ? { ...a, pinnedToHeader: true } : a),
    inventory: sheet.inventory.map(item => {
      if (!stockKit || (item.id !== 'loot-1' && item.id !== 'loot-4')) return item;
      const next = steve.sheet.inventory.find(i => i.id === item.id);
      return next ? { ...item, name: next.name, priority: next.priority, description: item.id === 'loot-4' ? next.description : item.description } : item;
    }),
  };
}
