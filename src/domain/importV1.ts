import { localDay } from './localDay';
import { ALLY_ART } from '../assets/allyArt';
import { DEFAULT_ACTIVITY_MENUS, withoutRetiredMenu } from './activityMenu';
import { cumulativeXpForLevel } from './belts';
import { PlainError } from './plainError';
import type { ModeEntry } from './modeInference';
import type { Recurrence } from './recurrence';
import { LEGACY_REST_KINDS, REST_KINDS, type RestSession } from './restTimers';
import { targetKey } from './sportSettings';
import {
  DEFAULT_HEADER_CONFIG,
  HARNESSES,
  createDefaultCheckIn,
  sanitizeQuestLinks,
  type Achievement,
  type ActivityMenuItem,
  type ActivityMenuWindow,
  type AllyEntry,
  type AllyKind,
  type CalendarEvent,
  type CheckInReading,
  type EarnedTitle,
  type ElementId,
  type Enemy,
  type EnemyRank,
  type HeaderConfig,
  type InboxEntry,
  type InventoryItem,
  type InventoryKind,
  type JournalEntry,
  type LifePeriod,
  type MainQuestSummary,
  type MeasureId,
  type Minion,
  type PlayerText,
  type Quest,
  type QuestStep,
  type RoleId,
  type SheetV2,
  type SkillMastery,
  type StoryData,
  type TimelineCategory,
  type TimelineEvent,
  type XpLogEntry,
  type XpSourceType,
  type BinnedQuest,
} from './types';
import { EQUIPMENT_IDS } from './exerciseLibrary';
import { WORKOUT_DAYS, STORED_SECTIONS, type RoutineExercise, type SavedWorkout, type WorkoutEntry, type WorkoutPart, type WorkoutPlan, type WorkoutRoutines, type WorkoutSession } from './workout';

type AnyRec = Record<string, unknown>;

function asRecord(val: unknown): AnyRec | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as AnyRec) : null;
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeIsoDate(raw: unknown): string {
  const s = asStr(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return localDay(new Date());
}

/** A date that may be only a year or a month: both are kept as written, never turned into today. */
function pastDate(raw: unknown): string {
  const [, year, month] = /^(\d{4})(?:-(\d{2}))?$/.exec(asStr(raw).trim()) ?? [];
  if (!year) return normalizeIsoDate(raw);
  return month && +month >= 1 && +month <= 12 ? `${year}-${month}` : year; // a month that does not exist leaves the year
}

function normalizeElement(raw: unknown): ElementId {
  const s = asStr(raw, 'earth').trim().toLowerCase();
  if (s === 'air' || s === 'fire' || s === 'earth' || s === 'water') return s;
  return 'earth';
}

function normalizeRole(raw: unknown): RoleId {
  const s = asStr(raw, 'Lead').trim().toLowerCase();
  if (s === 'lead') return 'Lead';
  if (s === 'dps') return 'DPS';
  if (s === 'tank') return 'Tank';
  if (s === 'support') return 'Support';
  return 'Lead';
}

function normalizePriority(raw: unknown): 1 | 2 | 3 | 4 | 5 {
  const n = clamp(asNum(raw, 3), 1, 5);
  return n as 1 | 2 | 3 | 4 | 5;
}

/** v1 class ids whose art lives under a different v2 manifest key. */
const CLASS_ART_ALIASES: Record<string, string> = {
  strategist: 'hunter',
  architect: 'engineer',
  scientist: 'seeker',
  herald: 'mediator',
};

function slugifyKey(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/^(mastery-|the-)/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return CLASS_ART_ALIASES[slug] ?? slug;
}

/** CS-230: keep only string name and description in a row's player text; drop anything else. */
function withValidPlayerText<T extends { playerText?: PlayerText }>(row: T): T {
  if (row.playerText === undefined) return row;
  const raw = asRecord(row.playerText);
  const { playerText: _drop, ...rest } = row;
  const text: PlayerText = {};
  if (typeof raw?.name === 'string' && raw.name.trim()) text.name = raw.name;
  if (typeof raw?.description === 'string' && raw.description.trim()) text.description = raw.description;
  return (text.name || text.description ? { ...rest, playerText: text } : rest) as T;
}

// ---------------------------------------------------------------- boundary schema (CS-134)

/** Returned by a parser that cannot use the value. */
export const BAD = Symbol('bad');

/**
 * Checks one untrusted value. `strict` (synced ops) refuses anything malformed; otherwise
 * (whole sheets) it repairs what it can, so one bad field never costs the rest of the sheet.
 * `undefined` means "leave the key out".
 */
export type Parse = (v: unknown, strict: boolean) => unknown;

interface NeedField { parse: Parse; required: true; fallback?: unknown }
interface OptField { parse: Parse; required: false; nullable?: boolean; fallback?: unknown }

/** One field per key of T, so a field added to the type fails typecheck until it is parsed here. */
export type Shape<T> = { readonly [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? OptField : NeedField };

/** `fallback` is what a whole sheet gets when the value is missing or unusable. */
export const need = (parse: Parse, fallback?: unknown): NeedField => ({ parse, required: true, fallback });
export const opt = (parse: Parse): OptField => ({ parse, required: false, nullable: true });

export const str: Parse = (v, strict) =>
  typeof v === 'string' ? v : !strict && typeof v === 'number' && Number.isFinite(v) ? String(v) : BAD;
export const id: Parse = (v, strict) => str(v, strict) || BAD;
export const num: Parse = (v, strict) => {
  const n = !strict && typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : BAD;
};
export const bool: Parse = (v) => (typeof v === 'boolean' ? v : BAD);
/** A whole number in range; a sheet's out-of-range value is clamped. */
export const whole = (min: number, max: number): Parse => (v, strict) => {
  const n = num(v, strict);
  if (typeof n !== 'number') return BAD;
  if (Number.isInteger(n) && n >= min && n <= max) return n;
  return strict ? BAD : clamp(n, min, max);
};
export const oneOf = (values: readonly unknown[], repair?: (v: unknown) => unknown): Parse => (v, strict) =>
  values.includes(v) ? v : !strict && repair ? repair(v) : BAD;

function isDay(v: string): boolean {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v; // 2026-02-30 rolls over
}
/** A real `YYYY-MM-DD`: date maths on anything else throws while an op replays. */
export const day: Parse = (v, strict) => {
  if (typeof v !== 'string') return BAD;
  const d = strict ? v : v.slice(0, 10);
  return isDay(d) ? d : BAD;
};
/** Story and achievement dates may be only a year or a month; blank means not set. */
export const looseDate: Parse = (v, strict) =>
  typeof v === 'string' && (!strict || v === '' || /^\d{4}(-\d{2}(-\d{2}.*)?)?$/.test(v)) ? v : BAD;
export const instant: Parse = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : BAD);

export const list = (item: Parse): Parse => (v, strict) => {
  if (!Array.isArray(v)) return BAD;
  const out = v.map((x) => item(x, strict));
  return strict && out.includes(BAD) ? BAD : out.filter((x) => x !== BAD);
};
export const dict = (item: Parse): Parse => (v, strict) => {
  const rec = asRecord(v);
  if (!rec) return BAD;
  const out = Object.entries(rec).map(([k, x]) => [k, x === undefined ? x : item(x, strict)] as const);
  return strict && out.some(([, x]) => x === BAD) ? BAD : Object.fromEntries(out.filter(([, x]) => x !== BAD));
};
/** Unknown keys pass through, so a sheet or op from a newer build keeps its extra fields. */
export const obj = <T,>(shape: Shape<T>): Parse => (v, strict) => {
  const rec = asRecord(v);
  if (!rec) return BAD;
  const out: AnyRec = { ...rec };
  for (const [key, field] of Object.entries(shape) as [string, NeedField | OptField][]) {
    const raw = Object.hasOwn(rec, key) ? rec[key] : undefined;
    if (!field.required && (raw === undefined || (raw === null && field.nullable))) continue;
    const parsed = raw === undefined ? BAD : field.parse(raw, strict);
    if (parsed === undefined) delete out[key];
    else if (parsed !== BAD) out[key] = parsed;
    else if (strict) return BAD;
    else if (field.fallback !== undefined) out[key] = structuredClone(field.fallback);
    else if (field.required) return BAD;
    else delete out[key];
  }
  return out;
};
/** The same fields, none of them required; one that must always hold a value still refuses null. */
export const partial = <T,>(shape: Shape<T>): Shape<Partial<T>> =>
  Object.fromEntries(
    (Object.entries(shape) as [string, NeedField | OptField][]).map(([k, f]) => [k, { ...f, required: false }]),
  ) as unknown as Shape<Partial<T>>;
/** Rows of a sheet list. A row that lost its id gets a stable one rather than being dropped. */
const rows = <T extends { id: string }>(key: string, shape: Shape<T>): Parse => (v, strict) => {
  const named = strict || !Array.isArray(v)
    ? v
    : v.map((x, i) => {
        const rec = asRecord(x);
        return rec && id(rec.id, false) === BAD ? { ...rec, id: `${key}-row-${i + 1}` } : x;
      });
  return list(obj(shape))(named, strict);
};

/** Unsafe links go; the Quest or op they sat on stays. An explicit empty list still means "no links". */
const links: Parse = (v) => (Array.isArray(v) && v.length === 0 ? v : sanitizeQuestLinks(v));

const measures: Shape<Partial<Record<MeasureId, number>>> = {
  rest: { parse: num, required: false },
  move: { parse: num, required: false },
  nourish: { parse: num, required: false },
  care: { parse: num, required: false },
  clarity: { parse: num, required: false },
  energy: { parse: num, required: false },
  health: { parse: num, required: false },
  connection: { parse: num, required: false },
};
const recurrence: Shape<Recurrence> = {
  freq: need(oneOf(['daily', 'weekly', 'monthly', 'yearly'])),
  interval: need(num, 1),
  anchor: need(day),
  weekdays: opt(list(whole(0, 6))),
  monthDay: opt(num),
  nthWeekday: opt(obj<{ weekday: number; nth: number }>({ weekday: need(num), nth: need(num) })),
  month: opt(num),
  afterCompletion: opt(bool),
  text: opt(str),
};
const step: Shape<QuestStep> = { id: need(id), text: need(str, ''), done: need(bool, false) };
const outcome = oneOf(['on_time', 'late', 'missed']);
const quest: Shape<Quest> = {
  id: need(id),
  kind: need(oneOf(['main', 'side', 'regular']), 'side'),
  title: need(str, 'Untitled Quest'),
  priority: need(whole(1, 5), 3),
  progress: need(num, 0),
  xpReward: need(num, 0),
  dueTime: opt(str),
  dueTimeByWeekday: opt(dict(str)),
  daysOfWeek: opt(list(whole(0, 6))),
  gcalKeyword: opt(str),
  dateOverrides: opt(dict((v, strict) => (v === 'skip' ? v : day(v, strict)))),
  completedDates: need(list(day), []),
  completionStatus: opt(dict(outcome)),
  notifyReminder: opt(bool),
  nextStep: opt(str),
  doneWhen: opt(str),
  whyItMatters: opt(str),
  why: opt(str),
  steps: opt(rows('step', step)),
  pinned: opt(bool),
  sensitive: opt(bool),
  todoistId: opt(str),
  recurrence: opt(obj(recurrence)),
  nextDue: opt(day),
  lateTick: opt(obj<{ on: string; due: string }>({ on: need(day), due: need(day) })),
  dueDate: opt(day),
  notes: opt(str),
  labels: opt(list(str)),
  parentId: opt(str),
  tracked: opt(bool),
  leadMinutes: opt(num),
  importBatch: opt(str),
  owner: opt(oneOf(HARNESSES)),
  links: opt(links),
};
const playerText: Shape<PlayerText> = { name: opt(str), description: opt(str) };
// Accept the optional placement flag from newer exports before the local roster supports it.
const skill: Shape<SkillMastery & { unplaced?: true }> = {
  id: need(id),
  name: need(str, ''),
  className: need(str, ''),
  classArtKey: need(str, ''),
  role: need(oneOf(['Lead', 'DPS', 'Tank', 'Support'], normalizeRole), 'Lead'),
  mastery: need(num, 0),
  importance: need(num, 50),
  momentumDelta: need(num, 0),
  description: need(str, ''),
  motto: need(str, ''),
  benefits: need(list(str), []),
  dangers: need(list(str), []),
  counterEnemyIds: need(list(str), []),
  pinned: opt(bool),
  sensitive: opt(bool),
  playerText: opt(obj(playerText)),
  unplaced: opt(oneOf([true])),
};
const minion: Shape<Minion> = { id: need(id), name: need(str, ''), sensitive: opt(bool) };
const enemy: Shape<Enemy & { unplaced?: true }> = {
  id: need(id),
  name: need(str, ''),
  creatureKey: need(str, ''),
  element: need(oneOf(['air', 'fire', 'earth', 'water'], normalizeElement), 'earth'),
  rank: need(whole(1, 5), 1),
  hp: need(num, 100),
  priority: need(num, 3),
  desc: need(str, ''),
  counter: need(str, ''),
  counterSkillIds: need(list(str), []),
  minions: opt(rows('minion', minion)),
  artKey: opt(str),
  pinned: opt(bool),
  sensitive: opt(bool),
  playerText: opt(obj(playerText)),
  unplaced: opt(oneOf([true])),
};
const inboxEntry: Shape<InboxEntry> = {
  id: need(id),
  at: need(str, ''),
  text: need(str, ''),
  parentId: opt(str),
  status: need(oneOf(['pending', 'triaged', 'chatted']), 'pending'),
  resolutionNote: opt(str),
};
const achievement: Shape<Achievement> = {
  id: need(id),
  title: need(str, ''),
  date: opt(looseDate),
  description: opt(str),
  importance: opt(num),
  featured: opt(bool),
};
const ally: Shape<AllyEntry> = {
  id: need(id),
  name: need(str, ''),
  kind: need(oneOf(['familiar', 'scene', 'ally']), 'ally'),
  artKey: need(str, 'FoxRed'),
  description: need(str, ''),
  meaningfulDate: opt(looseDate),
  pinnedToHeader: opt(bool),
  equippedScene: opt(bool),
  claimedAt: opt(str),
};
const inventoryItem: Shape<InventoryItem> = {
  gearArt: opt(str),
  id: need(id),
  kind: need(oneOf(['loot', 'essential']), 'essential'),
  name: need(str, ''),
  description: need(str, ''),
  priority: need(num, 1),
  alignment: opt(num),
  personalContext: opt(str),
  linkedIds: opt(list(str)),
};
const journalEntry: Shape<JournalEntry> = {
  id: need(id),
  date: need(looseDate, ''),
  text: need(str, ''),
  kind: need(oneOf(['experience', 'combat-log', 'reflection']), 'experience'),
  chapter: opt(str),
  activity: opt(obj<NonNullable<JournalEntry['activity']>>({ title: need(str), startedAt: need(str), durationMins: opt(num) })),
};
const category = oneOf(['air', 'work', 'foundation', 'pursuits'], normalizeTimelineCategory);
const timelineEvent: Shape<TimelineEvent> = {
  id: need(id),
  date: need(looseDate, ''),
  endDate: opt(looseDate),
  title: need(str, ''),
  category: need(category, 'pursuits'),
  lane: opt(str),
  description: opt(str),
  importance: opt(num),
};
const lifePeriod: Shape<LifePeriod> = {
  id: need(id),
  name: need(str, ''),
  startDate: need(looseDate, ''),
  endDate: opt(looseDate),
  category: need(category, 'pursuits'),
  lane: opt(str),
  description: opt(str),
  importance: opt(num),
};
const activityMenu: Shape<ActivityMenuWindow> = {
  id: need(id),
  title: need(str, ''),
  subtitle: opt(str),
  startTime: need(str, '00:00'),
  endTime: need(str, '00:00'),
  daysOfWeek: opt(list(whole(0, 6))),
  enabled: need(bool, false),
  autoPopup: need(bool, false),
  activities: need(rows<ActivityMenuItem>('activity', { id: need(id), title: need(str, ''), note: opt(str), durationMins: opt(num) }), []),
};
const earnedTitle: Shape<EarnedTitle> = {
  id: need(id),
  name: need(str, ''),
  why: need(str, ''),
  source: need(str, ''),
  earnedAt: need(str, ''),
};
const mainQuest: Shape<MainQuestSummary> = {
  title: need(str, 'Set your Main Quest'),
  description: opt(str),
  whyItMatters: opt(str),
  doneWhen: opt(str),
  nextStep: opt(str),
  progress: need(num, 0),
  xpReward: need(num, 0),
  deadline: opt(str),
};
const headerConfig: Shape<HeaderConfig> = {
  sliderMode: need(oneOf([8, 4, 0])),
  showTimer: need(bool),
  showClass: need(bool),
  showAlly: need(bool),
  showEnemy: need(bool),
  showTitle: need(bool),
  checkInCadenceHours: opt(num),
  backdropTheme: opt(oneOf(['forest', 'tavern', 'library', 'castle'])),
  avatarSkillId: opt(str),
  headerEnemyId: opt(str),
  headerItemId: opt(str),
  workdayEnd: opt(str),
  navMode: opt(oneOf(['scroll', 'pages'])),
};
const workoutPart: Shape<WorkoutPart> = {
  id: need(id),
  day: need(oneOf(WORKOUT_DAYS)),
  workoutId: opt(id),
  workoutName: opt(str),
  date: need(day),
  startedAt: need(str, ''),
  finishedAt: opt(str),
  entries: need(
    list(
      obj<WorkoutEntry>({
        key: need(id),
        name: need(str, ''),
        section: need(oneOf(STORED_SECTIONS), 'main'),
        finisher: opt(bool),
        done: need(bool, false),
        weightEdited: opt(bool),
        weight: opt(str),
        reps: opt(str),
        note: opt(str),
      }),
    ),
    [],
  ),
  note: opt(str),
  keptApart: opt(bool),
};
const workoutSession: Shape<WorkoutSession> = {
  ...workoutPart,
  parts: opt(list(obj(workoutPart))),
};
const routineExercise = obj<RoutineExercise>({
  key: need(id),
  name: need(str, ''),
  weight: opt(str),
  cue: opt(str),
  dose: opt(str),
  nextWeight: opt(str),
  nextReps: opt(str),
  nextNote: opt(str),
});
const routine = need(list(routineExercise), []);
/** An id this version does not know is left out rather than refusing the whole plan. */
const equipment: Parse = (v) => (Array.isArray(v) ? EQUIPMENT_IDS.filter((e) => v.includes(e)) : BAD);
const savedWorkout: Shape<SavedWorkout> = {
  id: need(id),
  name: need(str, 'Workout'),
  warmup: routine,
  main: routine,
  cooldown: routine,
  equipment: opt(equipment),
  updatedAt: need(str, ''),
  removedAt: opt(str),
};
const workoutPlan: Shape<WorkoutPlan> = {
  routines: opt(obj<WorkoutRoutines>({ warmup: routine, pull: routine, push: routine, cooldown: routine })),
  cues: opt(dict(str)),
  targets: opt(dict(str)),
  reviewNote: opt(str),
  reviewedAt: opt(str),
  liftsPerWeek: opt(num),
  sportPerWeek: opt(num),
  dayNames: opt(dict(str)),
  removedDays: opt(list(oneOf(WORKOUT_DAYS))),
  order: opt(list(str)),
  workouts: opt(list(obj(savedWorkout))),
  finishers: opt(list(routineExercise)),
  equipment: opt(equipment),
};
/** Older rest logs and ops may still name meditation, yin or nap. */
export const restKind = oneOf([...REST_KINDS, ...LEGACY_REST_KINDS]);

/** Row and payload shapes shared with the synced-op parser. */
export const SHAPES = {
  measures, outcome, quest, skill, enemy, minion, playerText, achievement, ally, inventoryItem, journalEntry,
  timelineEvent, lifePeriod, activityMenu, earnedTitle, mainQuest, headerConfig, workoutSession, workoutPlan,
};

const SHEET: Shape<SheetV2> = {
  version: need(oneOf([2])),
  name: need(str, 'Adventurer'),
  title: need(str, ''),
  level: need(num, 1),
  xpTotal: need(num, 0),
  xpToNext: need(num, 500),
  earnedTitles: opt(rows('title', earnedTitle)),
  wornTitleId: opt(str),
  levelResets: opt(
    list(obj<{ date: string; xpTotalBefore: number; levelBefore: number }>({ date: need(day), xpTotalBefore: need(num, 0), levelBefore: need(num, 1) })),
  ),
  mainQuest: need(obj(mainQuest), { title: 'Set your Main Quest', progress: 0, xpReward: 0 }),
  headerConfig: need(obj(partial(headerConfig)), {}),
  lastCheckInAt: opt(str),
  measureUpdatedAt: opt(dict(str)),
  checkIn: need(obj(measures), createDefaultCheckIn()),
  checkInHistory: need(list(obj<CheckInReading>({ date: need(day), measures: need(obj(measures), {}), note: opt(str) })), []),
  skills: need(rows('skill', skill), []),
  retiredSkills: opt(rows('retired-skill', skill)),
  enemies: need(rows('enemy', enemy), []),
  quests: need(rows('quest', quest), []),
  questBin: opt(rows<BinnedQuest>('bin', { id: need(id), removedAt: need(str, ''), quest: need(obj(quest)), children: need(list(obj(quest)), []) })),
  calendarEvents: need(
    rows<CalendarEvent>('event', { id: need(id), title: need(str, ''), startIso: need(str, ''), endIso: need(str, ''), location: opt(str) }),
    [],
  ),
  inbox: need(rows('inbox', inboxEntry), []),
  rawLog: need(rows('raw', inboxEntry), []),
  xpLog: need(
    rows<XpLogEntry>('xp', {
      id: need(id),
      date: need(str, ''),
      amount: need(num, 0),
      reason: need(str, ''),
      sourceType: need(oneOf(['checkin', 'quest', 'skill', 'enemy', 'manual', 'import', 'mode', 'growth'], mapXpSourceType), 'import'),
      sourceId: need(str, ''),
    }),
    [],
  ),
  achievements: need(rows('achievement', achievement), []),
  titles: need(list(str)),
  allies: need(rows('ally', ally), []),
  inventory: need(rows('item', inventoryItem), []),
  story: need(
    obj<StoryData>({
      journal: need(rows('journal', journalEntry), []),
      timelineEvents: need(rows('timeline', timelineEvent), []),
      lifePeriods: need(rows('period', lifePeriod), []),
    }),
    { journal: [], timelineEvents: [], lifePeriods: [] },
  ),
  activityMenus: need(rows('menu', activityMenu)),
  modeLog: opt(
    list(
      obj<ModeEntry>({
        mode: need(id),
        startedAt: need(instant),
        source: need(oneOf(['auto', 'manual']), 'auto'),
        holdMins: opt(num),
        gap: opt(oneOf([true])),
        sub: opt(str),
      }),
    ),
  ),
  restLog: opt(
    list(obj<RestSession>({ kind: need(restKind, 'rest'), startedAt: need(instant), endedAt: opt(instant), minutes: opt(num), backfilled: opt(oneOf([true])) })),
  ),
  workoutLog: opt(rows('workout', workoutSession)),
  workoutPlan: opt(obj(workoutPlan)),
};
const parseSheet = obj(partial(SHEET));

/** One whole sheet field, cleaned like an imported sheet; BAD if it is the wrong kind of value. */
export function parseSheetField(key: string, value: unknown): unknown {
  if (!Object.hasOwn(SHEET, key)) return value;
  const field = SHEET[key as keyof SheetV2];
  if (value === null) return field.required ? BAD : null;
  return field.parse(value, false);
}

/** Why a v2 sheet cannot replace a real one, or null. Repairing these would quietly empty the sheet. */
export function missingSheetPart(doc: AnyRec): string | null {
  for (const key of ['quests', 'skills', 'enemies']) if (!Array.isArray(doc[key])) return `${key} must be a list`;
  for (const key of ['mainQuest', 'checkIn']) if (!asRecord(doc[key])) return `${key} must be an object`;
  return null;
}

/** A plan saved under the sport's own target name keeps that number as sportPerWeek. The name comes
 * from the private settings, so the shared code never holds it. */
export function carrySportTarget(plan: AnyRec, key: string): AnyRec {
  if (key === 'sportPerWeek' || plan.sportPerWeek !== undefined || typeof plan[key] !== 'number') return plan;
  return { ...plan, sportPerWeek: plan[key] };
}

/** Parse an untrusted v2 doc and fill fields added after it was saved, so older saves keep loading. */
export function normalizeV2(raw: AnyRec): SheetV2 {
  const withText = (v: unknown) =>
    Array.isArray(v) ? v.map((row) => (asRecord(row) ? withValidPlayerText(row as { playerText?: PlayerText }) : row)) : v;
  const sheet = parseSheet(
    structuredClone({
      ...raw,
      ...('skills' in raw ? { skills: withText(raw.skills) } : {}),
      ...('enemies' in raw ? { enemies: withText(raw.enemies) } : {}),
      ...('retiredSkills' in raw ? { retiredSkills: withText(raw.retiredSkills) } : {}),
      ...(asRecord(raw.workoutPlan) ? { workoutPlan: carrySportTarget(raw.workoutPlan as AnyRec, targetKey) } : {}),
    }),
    false,
  ) as SheetV2;
  const level = sheet.level ?? 1;
  // An older app keeps an emptied field as null, which is not the same as never having one.
  const withoutNulls = (q: Quest) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== null)) as unknown as Quest;
  return {
    ...sheet,
    // Left missing, the next XP gained would be added to nothing and saved as "not a number".
    name: sheet.name ?? 'Adventurer',
    title: sheet.title ?? '',
    level,
    xpTotal: sheet.xpTotal ?? cumulativeXpForLevel(level),
    xpToNext: sheet.xpToNext ?? 500,
    // Missing stays missing: an empty list here would hide that the sheet is broken (missingSheetPart).
    ...(sheet.quests ? { quests: sheet.quests.map(withoutNulls) } : {}),
    ...(sheet.questBin ? { questBin: sheet.questBin.map((b) => ({ ...b, quest: withoutNulls(b.quest) })) } : {}),
    headerConfig: { ...DEFAULT_HEADER_CONFIG, ...(sheet.headerConfig ?? {}) },
    checkInHistory: sheet.checkInHistory ?? [],
    calendarEvents: sheet.calendarEvents ?? [],
    inbox: sheet.inbox ?? [],
    rawLog: sheet.rawLog ?? [],
    xpLog: sheet.xpLog ?? [],
    achievements: sheet.achievements ?? [],
    titles: sheet.titles ?? (sheet.title ? [sheet.title] : []),
    allies: sheet.allies ?? [],
    inventory: sheet.inventory ?? [],
    story: sheet.story ?? { journal: [], timelineEvents: [], lifePeriods: [] },
    activityMenus: sheet.activityMenus ? withoutRetiredMenu(sheet.activityMenus) : [],
  };
}

const ALLY_ART_LOWER_MAP = new Map<string, string>(
  Object.keys(ALLY_ART).map((k) => [k.toLowerCase().replace(/[^a-z0-9]/g, ''), k]),
);

const SCENE_ART_KEYS = new Set(
  Object.entries(ALLY_ART)
    .filter(([, entry]) => Boolean(entry.thumbnail) && !entry.portrait)
    .map(([key]) => key),
);

function findAllyArtKey(candidates: readonly (string | undefined)[]): string | undefined {
  for (const raw of candidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (ALLY_ART[trimmed]) return trimmed;
    const norm = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
    const match = ALLY_ART_LOWER_MAP.get(norm);
    if (match) return match;
  }
  return undefined;
}

function resolveAllyArtKey(rec: AnyRec, kind: AllyKind): string {
  const direct = findAllyArtKey([asStr(rec.artKey), asStr(rec.artId)]);
  if (direct) return direct;

  const stockId = asStr(rec.stockId).trim();
  const variantId = asStr(rec.variantId).trim();
  if (stockId) {
    if (variantId) {
      const exact = Object.entries(ALLY_ART).find(
        ([, entry]) => entry.stockId === stockId && entry.variantId === variantId,
      );
      if (exact) return exact[0];
    }
    const byStock = Object.entries(ALLY_ART).find(([, entry]) => entry.stockId === stockId);
    if (byStock) return byStock[0];
  }

  const bySlug = findAllyArtKey([asStr(rec.id), asStr(rec.name), asStr(rec.creatureKey)]);
  if (bySlug) return bySlug;

  return kind === 'scene' ? 'moonlit-observatory' : 'FoxRed';
}

function collectRecords(val: unknown): { keyHint?: string; rec: AnyRec }[] {
  if (Array.isArray(val)) {
    const out: { keyHint?: string; rec: AnyRec }[] = [];
    for (const item of val) {
      const rec = asRecord(item);
      if (rec) out.push({ rec });
    }
    return out;
  }
  const obj = asRecord(val);
  if (!obj) return [];
  const out: { keyHint?: string; rec: AnyRec }[] = [];
  for (const [keyHint, item] of Object.entries(obj)) {
    const rec = asRecord(item);
    if (rec) out.push({ keyHint, rec });
  }
  return out;
}

function normalizeTimelineCategory(raw: unknown): TimelineCategory {
  const s = asStr(raw, 'pursuits').trim().toLowerCase();
  if (s === 'air' || s === 'health' || s === 'wellbeing') return 'air';
  if (s === 'work' || s === 'career' || s === 'craft') return 'work';
  if (s === 'foundation' || s === 'home' || s === 'relationships') return 'foundation';
  return 'pursuits';
}

export function importInventoryGroup(
  rawGroup: unknown,
  kind: InventoryKind,
  prefix: string,
): InventoryItem[] {
  return collectRecords(rawGroup).map(({ keyHint, rec }, idx): InventoryItem => {
    const id = asStr(rec.id) || keyHint || `${prefix}-${idx + 1}`;
    const name = asStr(rec.name ?? rec.title, `${kind === 'loot' ? 'Value' : 'Essential'} ${idx + 1}`);
    const description = asStr(rec.description ?? rec.desc);
    const priority = Math.max(1, Math.round(asNum(rec.priority, idx + 1)));
    const rawAlign = Number(rec.alignment);
    const alignment =
      rec.alignment !== undefined && Number.isFinite(rawAlign) ? clamp(rawAlign, 0, 100) : undefined;
    const pcRec = asRecord(rec.personalContext);
    const personalContext =
      typeof rec.personalContext === 'string'
        ? rec.personalContext.trim() || undefined
        : asStr(pcRec?.text).trim() || undefined;
    const linkedIds = asArray(rec.linkedIds).map((x) => asStr(x)).filter(Boolean);

    return {
      id,
      kind,
      name,
      description,
      priority,
      ...(alignment !== undefined ? { alignment } : {}),
      ...(personalContext ? { personalContext } : {}),
      ...(linkedIds.length > 0 ? { linkedIds } : {}),
    };
  });
}

function mapXpSourceType(raw: unknown): XpSourceType {
  const s = asStr(raw).toLowerCase();
  if (s === 'checkin' || s === 'check-in' || s === 'vitals') return 'checkin';
  if (s === 'quest' || s === 'activity') return 'quest';
  if (s === 'skill' || s === 'class') return 'skill';
  if (s === 'enemy' || s === 'boss') return 'enemy';
  if (s === 'manual') return 'manual';
  return 'import';
}

function withLinks(rec: AnyRec): Pick<Quest, 'links'> {
  const safe = sanitizeQuestLinks(rec.links);
  return safe ? { links: safe } : {};
}

/** Parts only a sheet from the first version has. */
const V1_PARTS = ['coreSkills', 'statusSliders', 'harmonyHistory', 'sideQuests', 'activities', 'dailyLog', 'values', 'needs', 'classes'];

export function importV1ToV2(raw: unknown): SheetV2 {
  const doc = asRecord(raw);
  if (!doc) {
    throw new Error('Invalid character sheet JSON: expected an object');
  }

  if (doc.version === 2) {
    const missing = missingSheetPart(doc);
    if (missing) throw new Error(`Invalid character sheet JSON: ${missing}`);
    return normalizeV2(doc);
  }

  // Canonical Drive file wraps the v1 state under storage-key names.
  const wrappedState = asRecord(doc['cs-state-v1']);
  if (wrappedState) {
    return importV1ToV2({
      ...wrappedState,
      _xpLog: wrappedState._xpLog ?? doc['cs-xplog-v1'],
      _featuredClassIds: doc['cs-featured-cls-v1'],
      _featuredAchievementIds: doc['cs-featured-ach-v1'],
    });
  }

  // Anything else would come out as a blank sheet and replace the real one.
  if (doc.version !== undefined && doc.version !== 1) {
    throw new PlainError('This sheet was made by a newer version of the app. Your sheet has not changed. Update the app, then try again.');
  }
  // A quickstart reply may hold little more than Skills. A current sheet that lost its version has a list of Quests too.
  const partial = Array.isArray(doc.skills) && !('quests' in doc);
  if (!partial && !V1_PARTS.some((key) => doc[key] !== null && typeof doc[key] === 'object')) {
    throw new PlainError('That file is not a character sheet or a backup. Your sheet has not changed.');
  }

  const level = Math.max(1, Math.round(asNum(doc.level, 1)));
  const xpIntoLevel = Math.max(0, Math.round(asNum(doc.xp, 0)));
  const xpToNext = Math.max(1, Math.round(asNum(doc.xpToNext, 500)));
  const xpTotal = cumulativeXpForLevel(level) + xpIntoLevel;

  const coreSkills = asRecord(doc.coreSkills);
  const statusSliders = asRecord(doc.statusSliders);
  const airObj = asRecord(doc.air);
  const fireObj = asRecord(doc.fire);
  const earthObj = asRecord(doc.earth);
  const waterObj = asRecord(doc.water);

  const checkIn: Record<MeasureId, number> = {
    ...createDefaultCheckIn(),
    rest: clamp(asNum(asRecord(coreSkills?.rest)?.score ?? airObj?.score, 50), 0, 100),
    move: clamp(asNum(asRecord(coreSkills?.movement)?.score ?? fireObj?.score, 50), 0, 100),
    nourish: clamp(asNum(asRecord(coreSkills?.nutrition)?.score ?? earthObj?.score, 50), 0, 100),
    care: clamp(asNum(statusSliders?.interest ?? statusSliders?.aliveness ?? waterObj?.score, 50), 0, 100),
    clarity: clamp(asNum(statusSliders?.focus ?? airObj?.score, 50), 0, 100),
    energy: clamp(asNum(statusSliders?.energy ?? fireObj?.score, 50), 0, 100),
    health: clamp(asNum(statusSliders?.purpose ?? statusSliders?.agency ?? earthObj?.score, 50), 0, 100),
    connection: clamp(asNum(asRecord(coreSkills?.connection)?.score ?? waterObj?.score, 50), 0, 100),
  };

  const dailyLog = asRecord(doc.dailyLog) ?? {};
  const checkInHistory: CheckInReading[] = asArray(doc.harmonyHistory)
    .map((item): CheckInReading | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const date = normalizeIsoDate(rec.date);
      const air = clamp(asNum(rec.air, 50), 0, 100);
      const fire = clamp(asNum(rec.fire, 50), 0, 100);
      const earth = clamp(asNum(rec.earth, 50), 0, 100);
      const water = clamp(asNum(rec.water, 50), 0, 100);
      const note = asStr(dailyLog[date]).trim() || undefined;
      return {
        date,
        measures: {
          rest: air,
          clarity: air,
          move: fire,
          energy: fire,
          nourish: earth,
          health: earth,
          care: water,
          connection: water,
        },
        ...(note ? { note } : {}),
      };
    })
    .filter((entry): entry is CheckInReading => entry !== null);

  const classesById = new Map<string, AnyRec>();
  const classesBySkillId = new Map<string, AnyRec>();
  for (const rawCls of asArray(doc.classes)) {
    const cls = asRecord(rawCls);
    if (!cls) continue;
    const cid = asStr(cls.id);
    const sid = asStr(cls.skillId);
    if (cid) classesById.set(cid, cls);
    if (sid) classesBySkillId.set(sid, cls);
  }

  const rawXpLog = asArray(doc._xpLog ?? doc.xpLog);
  const xpLog: XpLogEntry[] = rawXpLog
    .map((item, idx): XpLogEntry | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      return {
        id: asStr(rec.id) || `xp-imp-${idx + 1}`,
        date: normalizeIsoDate(rec.sourceDate ?? rec.date),
        amount: Math.round(asNum(rec.amount, 0)),
        reason: asStr(rec.reason, 'Imported XP'),
        sourceType: mapXpSourceType(rec.type ?? rec.sourceType),
        sourceId: asStr(rec.sourceId, 'import'),
      };
    })
    .filter((e): e is XpLogEntry => e !== null);

  const completedByQuestId = new Map<string, Set<string>>();
  for (const entry of xpLog) {
    if (entry.sourceType === 'quest' && entry.sourceId) {
      let set = completedByQuestId.get(entry.sourceId);
      if (!set) {
        set = new Set<string>();
        completedByQuestId.set(entry.sourceId, set);
      }
      set.add(entry.date);
    }
  }

  const skills: SkillMastery[] = asArray(doc.skills)
    .map((rawSkill, idx): SkillMastery | null => {
      const sk = asRecord(rawSkill);
      if (!sk) return null;
      const id = asStr(sk.id) || `skill-${idx + 1}`;
      const classIds = asArray(sk.classIds).map((c) => asStr(c));
      const matchedCls =
        classesBySkillId.get(id) ??
        (classIds[0] ? classesById.get(classIds[0]) : undefined);

      const className = asStr(matchedCls?.name) || asStr(sk.className) || asStr(sk.name, 'Adventurer');
      const artCandidate = slugifyKey(asStr(matchedCls?.id) || className);
      const benefits = [
        ...asArray(sk.benefits).map((b) => asStr(b)).filter(Boolean),
        ...(asStr(sk.whyItMatters) ? [asStr(sk.whyItMatters)] : []),
      ];
      const dangers = [
        ...asArray(sk.dangers).map((d) => asStr(d)).filter(Boolean),
        ...(asStr(sk.hardestWhen) ? [asStr(sk.hardestWhen)] : []),
      ];

      return {
        id,
        name: asStr(sk.name, className),
        className,
        classArtKey: artCandidate || 'knight',
        role: normalizeRole(sk.role ?? matchedCls?.role),
        mastery: clamp(asNum(sk.mastery, 0), 0, 100),
        importance: clamp(asNum(sk.importance, 50), 0, 100),
        momentumDelta: 0,
        description: asStr(sk.description) || asStr(matchedCls?.description),
        motto: asStr(matchedCls?.motto),
        benefits: [...new Set(benefits)],
        dangers: [...new Set(dangers)],
        counterEnemyIds: asArray(sk.counterEnemyIds).map((e) => asStr(e)).filter(Boolean),
      };
    })
    .filter((s): s is SkillMastery => s !== null);

  const skillByName = new Map(skills.map((s) => [s.name.toLowerCase(), s.id]));
  const enemiesObj = asRecord(doc.enemies);
  const rawBosses = asArray(enemiesObj?.bosses ?? enemiesObj?.current);
  const enemies: Enemy[] = rawBosses
    .map((rawBoss, idx): Enemy | null => {
      const boss = asRecord(rawBoss);
      if (!boss) return null;
      const creature = asRecord(boss.creature);
      const creatureKey = slugifyKey(asStr(creature?.name) || asStr(boss.creatureKey) || 'zombie');
      const counterSkillName = asStr(boss.counterSkill).toLowerCase();
      const counterSkillId = counterSkillName ? skillByName.get(counterSkillName) : undefined;
      const counterSkillIds = [
        ...asArray(boss.counterSkillIds).map((id) => asStr(id)).filter(Boolean),
        ...(counterSkillId ? [counterSkillId] : []),
      ];

      return {
        id: asStr(boss.id) || `enemy-${idx + 1}`,
        name: asStr(boss.name, `Enemy ${idx + 1}`),
        creatureKey,
        element: normalizeElement(boss.element),
        rank: clamp(asNum(boss.threatRank ?? boss.rank, 2), 1, 5) as EnemyRank,
        hp: clamp(asNum(boss.hp, 50), 0, 100),
        priority: Math.max(1, Math.round(asNum(boss.priority, 3))),
        desc: asStr(boss.desc) || asStr(boss.whyBoss),
        counter: asStr(boss.counter),
        counterSkillIds: [...new Set(counterSkillIds)],
      };
    })
    .filter((e): e is Enemy => e !== null);

  // Backfill counterEnemyIds on skills when enemy references a skill.
  const skillCounterMap = new Map<string, Set<string>>();
  for (const enemy of enemies) {
    for (const sid of enemy.counterSkillIds) {
      let set = skillCounterMap.get(sid);
      if (!set) {
        set = new Set<string>();
        skillCounterMap.set(sid, set);
      }
      set.add(enemy.id);
    }
  }
  for (const skill of skills) {
    const linked = skillCounterMap.get(skill.id);
    if (linked) {
      skill.counterEnemyIds = [...new Set([...skill.counterEnemyIds, ...linked])];
    }
  }

  const rawMain = asRecord(doc.mainQuest);
  const firstNextStep = asRecord(asArray(rawMain?.nextSteps)[0]);
  const mainQuest: MainQuestSummary = {
    title: asStr(rawMain?.title, 'Set your Main Quest'),
    description: asStr(rawMain?.description) || undefined,
    whyItMatters: asStr(rawMain?.whyItMatters) || undefined,
    doneWhen: asStr(rawMain?.doneWhen) || undefined,
    nextStep: asStr(rawMain?.nextStep) || asStr(firstNextStep?.text) || undefined,
    progress: clamp(asNum(rawMain?.progress, 0), 0, 100),
    xpReward: Math.max(0, Math.round(asNum(rawMain?.xpReward, 200))),
    deadline: rawMain?.deadline ? normalizeIsoDate(rawMain.deadline) : undefined,
  };

  const quests: Quest[] = [];
  if (rawMain && mainQuest.title) {
    quests.push({
      id: 'main-quest',
      kind: 'main',
      title: mainQuest.title,
      priority: 1,
      progress: mainQuest.progress,
      xpReward: mainQuest.xpReward,
      completedDates: [],
      nextStep: mainQuest.nextStep,
      doneWhen: mainQuest.doneWhen,
      whyItMatters: mainQuest.whyItMatters,
      ...withLinks(rawMain),
    });
  }

  for (const [idx, rawSq] of asArray(doc.sideQuests).entries()) {
    const sq = asRecord(rawSq);
    if (!sq) continue;
    const id = asStr(sq.id) || `side-${idx + 1}`;
    const completed = completedByQuestId.get(id);
    quests.push({
      id,
      kind: 'side',
      title: asStr(sq.title, `Side Quest ${idx + 1}`),
      priority: normalizePriority(sq.priority),
      progress: clamp(asNum(sq.progress, 0), 0, 100),
      xpReward: Math.max(0, Math.round(asNum(sq.xpReward, 50))),
      dueTime: asStr(sq.dueTime) || undefined,
      gcalKeyword: asStr(sq.gcalKeyword) || undefined,
      completedDates: completed ? [...completed].sort() : [],
      nextStep: asStr(sq.nextStep) || undefined,
      doneWhen: asStr(sq.doneWhen) || undefined,
      whyItMatters: asStr(sq.whyItMatters) || undefined,
      ...withLinks(sq),
    });
  }

  for (const [idx, rawAct] of asArray(doc.activities).entries()) {
    const act = asRecord(rawAct);
    if (!act) continue;
    const id = asStr(act.id) || `regular-${idx + 1}`;
    const dates = new Set<string>(completedByQuestId.get(id) ?? []);
    for (const d of asArray(act.completedDates)) {
      dates.add(normalizeIsoDate(d));
    }
    const histObj = asRecord(act.history);
    if (histObj) {
      for (const [k, v] of Object.entries(histObj)) {
        if (v) dates.add(normalizeIsoDate(k));
      }
    }

    quests.push({
      id,
      kind: 'regular',
      title: asStr(act.name ?? act.title, `Habit ${idx + 1}`),
      priority: normalizePriority(act.priority),
      progress: 0,
      xpReward: Math.max(0, Math.round(asNum(act.xpPerUnit ?? act.xpReward, 20))),
      dueTime: asStr(act.dueTime) || undefined,
      daysOfWeek: Array.isArray(act.daysOfWeek)
        ? act.daysOfWeek.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6)
        : undefined,
      gcalKeyword: asStr(act.gcalKeyword) || undefined,
      completedDates: [...dates].sort(),
      whyItMatters: asStr(act.whyItMatters) || undefined,
      ...withLinks(act),
    });
  }

  const inbox: InboxEntry[] = asArray(doc.inbox)
    .map((item, idx): InboxEntry | null => {
      if (typeof item === 'string') {
        return {
          id: `inbox-imp-${idx + 1}`,
          at: new Date().toISOString(),
          text: item,
          status: 'pending',
        };
      }
      const rec = asRecord(item);
      if (!rec) return null;
      return {
        id: asStr(rec.id) || `inbox-imp-${idx + 1}`,
        at: asStr(rec.at) || new Date().toISOString(),
        text: asStr(rec.text),
        ...(asStr(rec.parentId) ? { parentId: asStr(rec.parentId) } : {}),
        status: rec.status === 'triaged' || rec.status === 'chatted' ? rec.status : 'pending',
        ...(asStr(rec.resolutionNote) ? { resolutionNote: asStr(rec.resolutionNote) } : {}),
      };
    })
    .filter((e): e is InboxEntry => e !== null && e.text.length > 0);

  const profile = asRecord(doc.profile);
  const lastSessionRaw = asStr(doc.lastCheckInAt || doc.lastSession).trim();
  const lastCheckInAt = lastSessionRaw
    ? (/^\d{4}-\d{2}-\d{2}$/.test(lastSessionRaw) ? `${lastSessionRaw}T12:00:00.000Z` : lastSessionRaw)
    : undefined;

  const featuredAch = new Set(asArray(doc._featuredAchievementIds).map((x) => asStr(x)));
  const achievements: Achievement[] = asArray(doc.achievements)
    .map((item, idx): Achievement | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const title = asStr(rec.title ?? rec.name).trim();
      if (!title) return null;
      const id = asStr(rec.id) || `ach-${idx + 1}`;
      const dateRaw = asStr(rec.dateUnlocked ?? rec.date);
      const importance = asNum(rec.importance, NaN);
      return {
        id,
        title,
        ...(dateRaw ? { date: pastDate(dateRaw) } : {}),
        ...(asStr(rec.description) ? { description: asStr(rec.description) } : {}),
        ...(Number.isFinite(importance) ? { importance } : {}),
        ...(featuredAch.has(id) ? { featured: true } : {}),
      };
    })
    .filter((a): a is Achievement => a !== null);

  const featuredClassIds = asArray(doc._featuredClassIds).map((x) => asStr(x));
  const featuredClassName = featuredClassIds
    .map((cid) => asStr(classesById.get(cid)?.name))
    .find(Boolean);
  const titles = [...new Set(skills.map((s) => s.className).filter(Boolean))];
  const activeTitle = featuredClassName || asStr(doc.subtitle) || asStr(profile?.title);

  // Allies & Familiars (gratitude.entries + allies + gratitude.legacyAllies)
  const gratitudeRec = asRecord(doc.gratitude);
  const equippedRec = asRecord(gratitudeRec?.equipped);
  const headerAlliesSet = new Set(
    asArray(equippedRec?.headerAllies).map((x) => asStr(x)).filter(Boolean),
  );
  const equippedSceneId = asStr(equippedRec?.scene).trim();
  const alliesContainer = asRecord(doc.allies);

  const rawAllies = [
    ...collectRecords(gratitudeRec?.entries),
    ...collectRecords(Array.isArray(doc.allies) ? doc.allies : alliesContainer?.entries ?? doc.allies),
    ...collectRecords(gratitudeRec?.legacyAllies),
  ];

  const alliesMap = new Map<string, AllyEntry>();
  rawAllies.forEach(({ keyHint, rec }, idx) => {
    const id = asStr(rec.id) || keyHint || `ally-${idx + 1}`;
    const rawKind = asStr(rec.kind).trim().toLowerCase();
    const initialKind: AllyKind =
      rawKind === 'scene' || (equippedSceneId !== '' && id === equippedSceneId)
        ? 'scene'
        : rawKind === 'ally' || rawKind === 'person' || rawKind === 'mentor'
          ? 'ally'
          : 'familiar';
    const artKey = resolveAllyArtKey(rec, initialKind);
    const kind: AllyKind =
      rawKind === 'scene' || SCENE_ART_KEYS.has(artKey) || (equippedSceneId !== '' && id === equippedSceneId)
        ? 'scene'
        : initialKind;
    const meaningfulRaw = rec.meaningfulDate ?? rec.date;
    const entry: AllyEntry = {
      id,
      name: asStr(rec.name ?? rec.title ?? rec.label, `Companion ${idx + 1}`),
      kind,
      artKey,
      description: asStr(rec.description ?? rec.note ?? rec.reason ?? rec.story),
      ...(meaningfulRaw ? { meaningfulDate: pastDate(meaningfulRaw) } : {}),
      ...(Boolean(rec.pinnedToHeader) || headerAlliesSet.has(id) ? { pinnedToHeader: true } : {}),
      ...(Boolean(rec.equippedScene) || (equippedSceneId !== '' && id === equippedSceneId)
        ? { equippedScene: true }
        : {}),
      ...(asStr(rec.claimedAt) ? { claimedAt: asStr(rec.claimedAt) } : {}),
    };
    if (!alliesMap.has(id)) {
      alliesMap.set(id, entry);
    }
  });
  const allies = [...alliesMap.values()];

  // Inventory (values -> loot, needs -> essential)
  const inventory: InventoryItem[] = [
    ...importInventoryGroup(doc.values, 'loot', 'loot'),
    ...importInventoryGroup(doc.needs, 'essential', 'essential'),
  ];

  // Story (dailyLog + experienceLedger -> journal; lifeKeyEvents -> timelineEvents; journalPeriods -> lifePeriods)
  const journal: JournalEntry[] = [];
  for (const [dateKey, textVal] of Object.entries(dailyLog)) {
    const text = asStr(textVal).trim();
    if (!text) continue;
    const date = normalizeIsoDate(dateKey);
    journal.push({
      id: `journal-daily-${date}`,
      date,
      text,
      kind: 'reflection',
    });
  }
  const ledgerRec = asRecord(doc.experienceLedger);
  const rawLedger = asArray(ledgerRec?.records ?? doc.experienceLedger);
  rawLedger.forEach((item, idx) => {
    const rec = asRecord(item);
    if (!rec) return;
    const text = asStr(rec.text ?? rec.summary ?? rec.title ?? rec.description).trim();
    if (!text) return;
    const rawKind = asStr(rec.kind).trim().toLowerCase();
    const kind: JournalEntry['kind'] =
      rawKind === 'combat' || rawKind === 'combat-log'
        ? 'combat-log'
        : rawKind === 'reflection'
          ? 'reflection'
          : 'experience';
    const chapter = asStr(rec.chapter).trim() || undefined;
    journal.push({
      id: asStr(rec.id) || `journal-exp-${idx + 1}`,
      date: normalizeIsoDate(rec.date ?? rec.at),
      text,
      kind,
      ...(chapter ? { chapter } : {}),
    });
  });
  journal.sort((a, b) => b.date.localeCompare(a.date));

  const rawTimelineEvents = asArray(doc.lifeKeyEvents ?? doc.journalKeyEvents);
  const timelineEvents: TimelineEvent[] = rawTimelineEvents
    .map((item, idx): TimelineEvent | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const title = asStr(rec.title ?? rec.name).trim();
      if (!title) return null;
      const imp = Number(rec.importance);
      return {
        id: asStr(rec.id) || `tl-${idx + 1}`,
        date: pastDate(rec.date ?? rec.startDate),
        ...(rec.endDate ? { endDate: pastDate(rec.endDate) } : {}),
        title,
        category: normalizeTimelineCategory(rec.category),
        ...(asStr(rec.description ?? rec.desc) ? { description: asStr(rec.description ?? rec.desc) } : {}),
        ...(rec.importance !== undefined && Number.isFinite(imp) ? { importance: imp } : {}),
      };
    })
    .filter((ev): ev is TimelineEvent => ev !== null);

  const rawLifePeriods = asArray(doc.journalPeriods ?? doc.lifePeriods);
  const lifePeriods: LifePeriod[] = rawLifePeriods
    .map((item, idx): LifePeriod | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const name = asStr(rec.name ?? rec.title).trim();
      if (!name) return null;
      return {
        id: asStr(rec.id) || `period-${idx + 1}`,
        name,
        startDate: pastDate(rec.startDate ?? rec.date),
        ...(rec.endDate ? { endDate: pastDate(rec.endDate) } : {}),
        category: normalizeTimelineCategory(rec.category),
        ...(asStr(rec.description ?? rec.desc) ? { description: asStr(rec.description ?? rec.desc) } : {}),
      };
    })
    .filter((p): p is LifePeriod => p !== null);

  return {
    version: 2,
    name: asStr(doc.name, 'Adventurer'),
    title: activeTitle,
    level,
    xpTotal,
    xpToNext,
    mainQuest,
    headerConfig: { ...DEFAULT_HEADER_CONFIG },
    ...(lastCheckInAt ? { lastCheckInAt } : {}),
    checkIn,
    checkInHistory,
    skills,
    enemies,
    quests,
    calendarEvents: [],
    inbox,
    rawLog: inbox.map((e) => ({ ...e })),
    xpLog,
    achievements,
    titles,
    allies,
    inventory,
    story: {
      journal,
      timelineEvents,
      lifePeriods,
    },
    activityMenus: structuredClone(DEFAULT_ACTIVITY_MENUS),
  };
}
