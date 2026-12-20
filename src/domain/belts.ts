import { dueTimeForDate, isCs28QuestScheduledOn } from './questSchedule';
import type {
  BeltRank,
  CalendarEvent,
  Enemy,
  Quest,
  SkillMastery,
  XpLogEntry,
} from './types';

export interface BeltStyle {
  rank: BeltRank;
  index: 0 | 1 | 2 | 3 | 4;
  roman: 'I' | 'II' | 'III' | 'IV' | 'V';
  label: string;
  fill: string;
  text: string;
  trim?: string;
  minMastery: number;
  nextThreshold: number | null;
}

export const BELT_TIERS: readonly BeltStyle[] = [
  { rank: 'white', index: 0, roman: 'I', label: 'White', fill: '#dedad0', text: '#1a1814', minMastery: 0, nextThreshold: 20 },
  { rank: 'blue', index: 1, roman: 'II', label: 'Blue', fill: '#1e4898', text: '#f6f3ec', minMastery: 20, nextThreshold: 45 },
  { rank: 'purple', index: 2, roman: 'III', label: 'Purple', fill: '#6030a0', text: '#f6f3ec', minMastery: 45, nextThreshold: 70 },
  { rank: 'brown', index: 3, roman: 'IV', label: 'Brown', fill: '#703818', text: '#f6f3ec', minMastery: 70, nextThreshold: 90 },
  { rank: 'black', index: 4, roman: 'V', label: 'Master', fill: '#c0a040', trim: '#b82828', text: '#1a1814', minMastery: 90, nextThreshold: null },
] as const;

export const BASE_LEVEL_XP = 500;
export const LEVEL_SPAN_GROWTH = 1.2;

export function getBeltRank(mastery: number): BeltRank {
  return getBeltStyle(mastery).rank;
}

export function getBeltStyle(mastery: number): BeltStyle {
  const m = Math.max(0, Math.min(100, mastery));
  for (let i = BELT_TIERS.length - 1; i >= 0; i -= 1) {
    if (m >= BELT_TIERS[i].minMastery) return BELT_TIERS[i];
  }
  return BELT_TIERS[0];
}

export interface BeltProgress {
  belt: BeltStyle;
  floor: number;
  ceiling: number;
  pctInTier: number;
  toNextBelt: number;
}

export function getBeltProgress(mastery: number): BeltProgress {
  const m = Math.max(0, Math.min(100, mastery));
  const belt = getBeltStyle(m);
  const floor = belt.minMastery;
  const ceiling = belt.nextThreshold ?? 100;
  const span = Math.max(1, ceiling - floor);
  const pctInTier = Math.min(100, Math.max(0, Math.round(((m - floor) / span) * 100)));
  const toNextBelt = belt.nextThreshold !== null ? Math.max(0, ceiling - m) : 0;
  return { belt, floor, ceiling, pctInTier, toNextBelt };
}

export function getSkillFocusScore(
  skill: Pick<SkillMastery, 'importance' | 'mastery'>,
): number {
  return skill.importance * 1.15 + (100 - skill.mastery) * 0.65;
}

export const IMPORTANCE_TIERS = [
  { tier: 1 as const, roman: 'I', label: 'Minor', min: 0, max: 20 },
  { tier: 2 as const, roman: 'II', label: 'Low', min: 21, max: 40 },
  { tier: 3 as const, roman: 'III', label: 'Medium', min: 41, max: 60 },
  { tier: 4 as const, roman: 'IV', label: 'High', min: 61, max: 80 },
  { tier: 5 as const, roman: 'V', label: 'Core', min: 81, max: 100 },
] as const;

export function getSkillImportanceTier(importance: number): 1 | 2 | 3 | 4 | 5 {
  const imp = Math.max(0, Math.min(100, importance));
  if (imp <= 20) return 1;
  if (imp <= 40) return 2;
  if (imp <= 60) return 3;
  if (imp <= 80) return 4;
  return 5;
}

export function sortSkillsByFocusPriority<
  T extends Pick<SkillMastery, 'importance' | 'mastery' | 'name' | 'pinned'>,
>(skills: readonly T[]): T[] {
  return [...skills].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const diff = getSkillFocusScore(b) - getSkillFocusScore(a);
    if (Math.abs(diff) > 1e-9) return diff;
    if (b.importance !== a.importance) return b.importance - a.importance;
    return a.name.localeCompare(b.name);
  });
}

export function getEnemyThreatScore(
  enemy: Pick<Enemy, 'priority' | 'rank' | 'hp'>,
): number {
  return enemy.priority * 10 + enemy.rank * 6 + enemy.hp * 0.25;
}

export function sortEnemiesByThreatPriority<
  T extends Pick<Enemy, 'priority' | 'rank' | 'hp' | 'name' | 'pinned'>,
>(enemies: readonly T[]): T[] {
  return [...enemies].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const diff = getEnemyThreatScore(b) - getEnemyThreatScore(a);
    if (Math.abs(diff) > 1e-9) return diff;
    return a.name.localeCompare(b.name);
  });
}

export function cumulativeXpForLevel(level: number): number {
  let cum = 0;
  let span = BASE_LEVEL_XP;
  for (let l = 1; l < Math.max(1, level); l += 1) {
    cum += span;
    span = Math.round(span * LEVEL_SPAN_GROWTH);
  }
  return cum;
}

export function computeLevelState(xpTotal: number): {
  level: number;
  xpIntoLevel: number;
  xpToNext: number;
} {
  const safeTotal = Math.max(0, Math.round(xpTotal));
  let level = 1;
  let cum = 0;
  let span = BASE_LEVEL_XP;
  while (safeTotal >= cum + span) {
    cum += span;
    level += 1;
    span = Math.round(span * LEVEL_SPAN_GROWTH);
  }
  return {
    level,
    xpIntoLevel: safeTotal - cum,
    xpToNext: span,
  };
}

export function addDaysIso(dateIso: string, deltaDays: number): string {
  const dt = new Date(`${dateIso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function dayOfWeekFromIso(dateIso: string): number {
  return new Date(`${dateIso}T12:00:00Z`).getUTCDay();
}

export interface XpSegments {
  earlier: number;
  thisWeek: number;
  today: number;
  xpIntoLevel: number;
  levelSpan: number;
  pctEarlier: number;
  pctThisWeek: number;
  pctToday: number;
}

export function getXpSegments(
  xpLog: readonly XpLogEntry[],
  xpTotal: number,
  xpToNext: number,
  todayIso: string,
): XpSegments {
  const safeTotal = Math.max(0, Math.round(xpTotal));
  const safeNext = Math.max(1, Math.round(xpToNext));

  let xpIntoLevel: number;
  let levelSpan: number;

  if (safeTotal < safeNext) {
    xpIntoLevel = safeTotal;
    levelSpan = safeNext;
  } else {
    const derived = computeLevelState(safeTotal);
    xpIntoLevel = derived.xpIntoLevel;
    levelSpan = safeNext === derived.xpToNext ? derived.xpToNext : safeNext;
    if (xpIntoLevel >= levelSpan) {
      xpIntoLevel = xpIntoLevel % levelSpan;
    }
  }

  const weekStartIso = addDaysIso(todayIso, -6);
  let rawToday = 0;
  let rawThisWeek = 0;

  for (const entry of xpLog) {
    if (entry.amount <= 0) continue;
    if (entry.date === todayIso) {
      rawToday += entry.amount;
    } else if (entry.date >= weekStartIso && entry.date < todayIso) {
      rawThisWeek += entry.amount;
    }
  }

  const today = Math.min(xpIntoLevel, rawToday);
  const thisWeek = Math.min(xpIntoLevel - today, rawThisWeek);
  const earlier = Math.max(0, xpIntoLevel - today - thisWeek);

  const toPct = (n: number): number =>
    Math.min(100, Math.max(0, Math.round((n / levelSpan) * 1000) / 10));

  return {
    earlier,
    thisWeek,
    today,
    xpIntoLevel,
    levelSpan,
    pctEarlier: toPct(earlier),
    pctThisWeek: toPct(thisWeek),
    pctToday: toPct(today),
  };
}

export type QuestSortMode = 'priority' | 'dayOrder';

export interface ScheduledQuest extends Quest {
  doneToday: boolean;
  effectiveDueTime?: string;
  matchedEvent?: CalendarEvent;
  shiftedIn: boolean;
}

export function matchQuestEventForDate(
  quest: Quest,
  events: readonly CalendarEvent[],
  dateIso?: string,
): CalendarEvent | undefined {
  const kw = quest.gcalKeyword?.trim().toLowerCase();
  if (!kw) return undefined;
  return events.find((ev) => {
    if (dateIso && !ev.startIso.startsWith(dateIso)) return false;
    return ev.title.toLowerCase().includes(kw);
  });
}

function extractTimeHHMM(iso: string): string | undefined {
  const match = /T(\d{2}:\d{2})/.exec(iso);
  return match?.[1];
}

function isQuestScheduled(
  quest: Quest,
  dateIso: string,
  matchedEvent: CalendarEvent | undefined,
): { scheduled: boolean; shiftedIn: boolean } {
  const overrides = quest.dateOverrides;
  const shiftedIn = Boolean(
    overrides && Object.values(overrides).some((target) => target === dateIso),
  );

  if (overrides && Object.prototype.hasOwnProperty.call(overrides, dateIso)) {
    const target = overrides[dateIso];
    if (target === 'skip' || target !== dateIso) {
      return { scheduled: shiftedIn, shiftedIn };
    }
  }

  if (shiftedIn || matchedEvent) {
    return { scheduled: true, shiftedIn };
  }

  const cs28 = isCs28QuestScheduledOn(quest, dateIso);
  if (cs28 !== undefined) return { scheduled: cs28, shiftedIn: false };

  if (quest.daysOfWeek && quest.daysOfWeek.length > 0) {
    return {
      scheduled: quest.daysOfWeek.includes(dayOfWeekFromIso(dateIso)),
      shiftedIn: false,
    };
  }

  return { scheduled: true, shiftedIn: false };
}

const KIND_ORDER: Record<Quest['kind'], number> = {
  main: 0,
  side: 1,
  regular: 2,
};

export function getScheduledQuestsForDate(
  quests: readonly Quest[],
  dateIso: string,
  calendarEvents: readonly CalendarEvent[],
  mode: QuestSortMode,
): ScheduledQuest[] {
  const scheduled: ScheduledQuest[] = [];

  for (const quest of quests) {
    const matchedEvent = matchQuestEventForDate(quest, calendarEvents, dateIso);
    const { scheduled: include, shiftedIn } = isQuestScheduled(quest, dateIso, matchedEvent);
    if (!include) continue;

    const effectiveDueTime =
      dueTimeForDate(quest, dateIso) ?? (matchedEvent ? extractTimeHHMM(matchedEvent.startIso) : undefined);

    scheduled.push({
      ...quest,
      doneToday: quest.completedDates.includes(dateIso),
      effectiveDueTime,
      matchedEvent,
      shiftedIn,
    });
  }

  scheduled.sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;

    if (mode === 'dayOrder') {
      if (a.effectiveDueTime && b.effectiveDueTime) {
        const cmp = a.effectiveDueTime.localeCompare(b.effectiveDueTime);
        if (cmp !== 0) return cmp;
      } else if (a.effectiveDueTime) {
        return -1;
      } else if (b.effectiveDueTime) {
        return 1;
      }
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.title.localeCompare(b.title);
    }

    // Priority / Urgency mode: active items before doneToday, then priority with GCal/due urgency boost.
    if (a.doneToday !== b.doneToday) return a.doneToday ? 1 : -1;
    const scoreA = a.priority - (a.matchedEvent ? 0.4 : 0) - (a.effectiveDueTime ? 0.2 : 0);
    const scoreB = b.priority - (b.matchedEvent ? 0.4 : 0) - (b.effectiveDueTime ? 0.2 : 0);
    if (scoreA !== scoreB) return scoreA - scoreB;
    if (a.effectiveDueTime && b.effectiveDueTime) {
      const cmp = a.effectiveDueTime.localeCompare(b.effectiveDueTime);
      if (cmp !== 0) return cmp;
    }
    if (KIND_ORDER[a.kind] !== KIND_ORDER[b.kind]) {
      return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    }
    return a.title.localeCompare(b.title);
  });

  return scheduled;
}
