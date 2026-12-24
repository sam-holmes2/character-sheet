import { questDueField } from './questDue';
import { advanceAfterCompletion, rollForwardMissedQuests, withTimeMoved } from './questSchedule';
import { patchWorkoutPlan, upsertSession } from './workout';
import { nextOccurrence, type Recurrence } from './recurrence';
import { REST_LABELS, backfillRest, startRest, stopRest } from './restTimers';
import { appendModeEntry, MODE_ENTRY_KEYS, setModeSpan } from './modeInference';
import { computeLevelState } from './belts';
import { applyRevert } from './revert';
import { CORE_CLASSES } from './catalogue';
import { coreEnemyFor } from './bestiary';
import type {
  DetailsKind,
  RemovableKind,
  DetailsPatch,
  Minion,
  Achievement,
  ActivityMenuWindow,
  AllyEntry,
  AllyKind,
  CheckInReading,
  Enemy,
  EnemyRank,
  InboxEntry,
  InventoryItem,
  JournalEntry,
  MeasureId,
  NewEnemyInput,
  NewQuestInput,
  NewSkillInput,
  OutlineNode,
  Quest,
  QuestOutcome,
  SheetOperation,
  SheetV2,
  PlayerText,
  SkillMastery,
  TimelineEvent,
  XpLogEntry,
  XpSourceType,
} from './types';

export interface ActionResult {
  sheet: SheetV2;
  undoSnapshot: SheetV2;
  xpGained: number;
  leveledUp: boolean;
  notice: string;
}

const CHECKIN_DAILY_XP = 5;

let fallbackSeq = 0;

/**
 * Op-log replay context (CS-12 sync). While set, ids and "now" are derived from the op
 * record, so every device that replays the same op builds the identical sheet.
 */
let opContext: { seed: string; nowIso: string; n: number } | null = null;

export function withOpContext<T>(seed: string, nowIso: string, run: () => T): T {
  const previous = opContext;
  opContext = { seed, nowIso, n: 0 };
  try {
    return run();
  } finally {
    opContext = previous;
  }
}

/** Current time, or the op's own time while replaying. */
export function nowIso(): string {
  return opContext ? opContext.nowIso : new Date().toISOString();
}

function fnv8(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function makeId(prefix: string): string {
  if (opContext) {
    opContext.n += 1;
    return `${prefix}-${fnv8(`${opContext.seed}:${opContext.n}`)}`;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  fallbackSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${fallbackSeq}`;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function awardXp(
  sheet: SheetV2,
  amount: number,
  dateIso: string,
  reason: string,
  sourceType: XpSourceType,
  sourceId: string,
): { sheet: SheetV2; xpGained: number; leveledUp: boolean } {
  if (amount <= 0) {
    return { sheet, xpGained: 0, leveledUp: false };
  }

  const nextTotal = sheet.xpTotal + amount;
  const levelState = computeLevelState(nextTotal);
  const leveledUp = levelState.level > sheet.level;
  const entry: XpLogEntry = {
    id: makeId('xp'),
    date: dateIso,
    amount,
    reason,
    sourceType,
    sourceId,
  };

  return {
    sheet: {
      ...sheet,
      level: levelState.level,
      xpTotal: nextTotal,
      xpToNext: levelState.xpToNext,
      xpLog: [...sheet.xpLog, entry],
    },
    xpGained: amount,
    leveledUp,
  };
}

function hasXpEvent(
  xpLog: readonly XpLogEntry[],
  sourceType: XpSourceType,
  sourceId: string,
  dateIso: string,
): boolean {
  return xpLog.some(
    (entry) =>
      entry.sourceType === sourceType &&
      entry.sourceId === sourceId &&
      entry.date === dateIso,
  );
}

export function recordCheckIn(
  sheet: SheetV2,
  patch: Partial<Record<MeasureId, number>>,
  dateIso: string,
  note?: string,
  atIso?: string,
  only = false,
): ActionResult {
  const nextMeasures: Record<MeasureId, number> = { ...sheet.checkIn };
  const patchMeasures: Partial<Record<MeasureId, number>> = {};
  for (const [key, val] of Object.entries(patch) as [MeasureId, number | undefined][]) {
    if (typeof val === 'number' && !Number.isNaN(val)) {
      nextMeasures[key] = clamp(val, 0, 100);
      patchMeasures[key] = nextMeasures[key];
    }
  }

  // CS-5: a back-dated reading only fills that day's history; the current bars follow the latest reading.
  const latestDate = sheet.checkInHistory.reduce((max, r) => (r.date > max ? r.date : max), '');
  const backdated = dateIso < latestDate;
  const existingIdx = sheet.checkInHistory.findIndex((r) => r.date === dateIso);
  const reading: CheckInReading = {
    date: dateIso,
    measures: backdated || only
      ? { ...(existingIdx >= 0 ? sheet.checkInHistory[existingIdx].measures : {}), ...patchMeasures }
      : { ...nextMeasures },
    ...(note !== undefined ? { note } : existingIdx >= 0 && sheet.checkInHistory[existingIdx].note ? { note: sheet.checkInHistory[existingIdx].note } : {}),
  };

  const nextHistory =
    existingIdx >= 0
      ? sheet.checkInHistory.map((r, i) => (i === existingIdx ? reading : r))
      : [...sheet.checkInHistory, reading].sort((a, b) => a.date.localeCompare(b.date));

  const timestamp = atIso ?? nowIso();
  const nextMeasureUpdatedAt: Partial<Record<MeasureId, string>> = {
    ...(sheet.measureUpdatedAt ?? {}),
  };
  if (sheet.lastCheckInAt && !(only && sheet.measureUpdatedAt)) {
    for (const id of Object.keys(sheet.checkIn) as MeasureId[]) {
      if (nextMeasureUpdatedAt[id] === undefined) {
        nextMeasureUpdatedAt[id] = sheet.lastCheckInAt;
      }
    }
  }
  for (const key of Object.keys(patch) as MeasureId[]) {
    if (typeof patch[key] === 'number' && !Number.isNaN(patch[key])) {
      nextMeasureUpdatedAt[key] = timestamp;
    }
  }

  let nextSheet: SheetV2 =
    backdated
      ? { ...sheet, checkInHistory: nextHistory }
      : {
          ...sheet,
          lastCheckInAt: timestamp,
          measureUpdatedAt: nextMeasureUpdatedAt,
          checkIn: nextMeasures,
          checkInHistory: nextHistory,
        };

  const alreadyAwarded = hasXpEvent(sheet.xpLog, 'checkin', dateIso, dateIso);
  const award = alreadyAwarded
    ? { sheet: nextSheet, xpGained: 0, leveledUp: false }
    : awardXp(nextSheet, CHECKIN_DAILY_XP, dateIso, 'Daily check-in', 'checkin', dateIso);

  return {
    sheet: award.sheet,
    undoSnapshot: sheet,
    xpGained: award.xpGained,
    leveledUp: award.leveledUp,
    notice:
      award.xpGained > 0
        ? `Check-in saved (+${award.xpGained} XP)`
        : 'Check-in updated',
  };
}

export function setQuestOutcome(
  sheet: SheetV2,
  questId: string,
  dateIso: string,
  outcome: QuestOutcome | 'clear',
  todayIso: string = dateIso,
): ActionResult {
  const target = sheet.quests.find((q) => q.id === questId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Quest not found',
    };
  }

  const isComplete = outcome === 'on_time' || outcome === 'late';
  const nextQuests = sheet.quests.map((q) => {
    if (q.id !== questId) return q;
    const nextStatus = { ...(q.completionStatus ?? {}) };
    if (outcome === 'clear') {
      delete nextStatus[dateIso];
    } else {
      nextStatus[dateIso] = outcome;
    }
    const nextDates = isComplete
      ? [...new Set([...q.completedDates, dateIso])].sort()
      : q.completedDates.filter((d) => d !== dateIso);

    const { lateTick, ...rest } = q;
    const updated: Quest = {
      ...rest,
      ...(isComplete && q.recurrence && q.nextDue && q.nextDue < dateIso ? { lateTick: { on: dateIso, due: q.nextDue } } : lateTick && (isComplete || lateTick.on !== dateIso) ? { lateTick } : {}),
      completedDates: nextDates,
      completionStatus: Object.keys(nextStatus).length > 0 ? nextStatus : undefined,
      progress: isComplete && q.kind !== 'regular' ? 100 : q.progress,
    };
    if (isComplete) return advanceAfterCompletion(updated, dateIso);
    // Unticking a recurring occurrence reopens it. An old one with others logged since is history, not something to do again.
    const since = dateIso < todayIso && [...nextDates, ...Object.keys(nextStatus)].some((d) => d > dateIso);
    if (!since && outcome === 'clear' && q.recurrence && q.nextDue && q.completedDates.includes(dateIso) && dateIso < q.nextDue) {
      return { ...updated, nextDue: lateTick?.on === dateIso ? lateTick.due : dateIso };
    }
    return updated;
  });

  const baseSheet: SheetV2 = { ...sheet, quests: nextQuests };

  if (!isComplete) {
    const label =
      outcome === 'missed'
        ? `Logged "${target.title}" as didn't do`
        : `Cleared "${target.title}"`;
    return {
      sheet: baseSheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: label,
    };
  }

  const alreadyAwarded = hasXpEvent(sheet.xpLog, 'quest', questId, dateIso);
  const award = alreadyAwarded
    ? { sheet: baseSheet, xpGained: 0, leveledUp: false }
    : awardXp(baseSheet, target.xpReward, dateIso, target.title, 'quest', questId);

  const verb = outcome === 'late' ? 'Completed late' : 'Completed';
  return {
    sheet: award.sheet,
    undoSnapshot: sheet,
    xpGained: award.xpGained,
    leveledUp: award.leveledUp,
    notice:
      award.xpGained > 0
        ? `${verb} "${target.title}" (+${award.xpGained} XP)`
        : `${verb} "${target.title}"`,
  };
}

/**
 * Idempotent historical backfill for quests/habits: merges dates into `completedDates`
 * (or `completionStatus` as `missed`) without awarding XP, touching `nextDue`, or
 * overwriting existing manual outcomes.
 */
export function backfillQuestHistory(
  sheet: SheetV2,
  questId: string,
  dates: readonly string[],
  outcome: QuestOutcome = 'on_time',
): ActionResult {
  const target = sheet.quests.find((q) => q.id === questId);
  if (!target || dates.length === 0) {
    return { sheet, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: '' };
  }

  const nextQuests = sheet.quests.map((q) => {
    if (q.id !== questId) return q;
    const status = { ...(q.completionStatus ?? {}) };
    const existingDone = new Set(q.completedDates);
    let changed = false;

    if (outcome === 'missed') {
      for (const d of dates) {
        if (!existingDone.has(d) && !status[d]) {
          status[d] = 'missed';
          changed = true;
        }
      }
      if (!changed) return q;
      return { ...q, completionStatus: status };
    }

    for (const d of dates) {
      if (!existingDone.has(d)) {
        existingDone.add(d);
        changed = true;
      }
      if (!status[d]) {
        if (outcome !== 'on_time') {
          status[d] = outcome;
          changed = true;
        }
      }
    }
    if (!changed) return q;
    return {
      ...q,
      completedDates: [...existingDone].sort(),
      ...(Object.keys(status).length > 0 ? { completionStatus: status } : {}),
    };
  });

  const changedAny = nextQuests.some((q, i) => q !== sheet.quests[i]);
  return {
    sheet: changedAny ? { ...sheet, quests: nextQuests } : sheet,
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: changedAny ? `Backfilled "${target.title}"` : '',
  };
}

export function toggleQuestDoneToday(
  sheet: SheetV2,
  questId: string,
  dateIso: string,
): ActionResult {
  const target = sheet.quests.find((q) => q.id === questId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Quest not found',
    };
  }
  const wasDone = target.completedDates.includes(dateIso);
  const res = setQuestOutcome(sheet, questId, dateIso, wasDone ? 'clear' : 'on_time');
  return wasDone ? { ...res, notice: `Unchecked "${target.title}"` } : res;
}

const CS28_KEYS = [
  'why', 'steps', 'recurrence', 'nextDue', 'dueDate', 'dueTimeByWeekday', 'notes', 'labels',
  'parentId', 'tracked', 'leadMinutes', 'importBatch', 'owner', 'links', 'sensitive',
] as const;

function cs28Fields(input: NewQuestInput): Partial<Quest> {
  const out: Partial<Quest> = {};
  for (const key of CS28_KEYS) {
    if (input[key] !== undefined) (out as Record<string, unknown>)[key] = structuredClone(input[key]);
  }
  return out;
}

/** Bulk import (e.g. Todoist): skips ids already present, so re-running is safe. */
export function importQuests(sheet: SheetV2, batch: string, inputs: NewQuestInput[]): ActionResult {
  let current = sheet;
  let added = 0;
  for (const input of inputs) {
    if (input.id && current.quests.some((q) => q.id === input.id)) continue;
    current = addQuest(current, { ...input, importBatch: batch }).sheet;
    added += 1;
  }
  return { sheet: current, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: `Imported ${added} quests` };
}

/** Undo a bulk import later, even after other edits. */
export function removeImportBatch(sheet: SheetV2, batch: string): ActionResult {
  const quests = sheet.quests.filter((q) => q.importBatch !== batch);
  const removed = sheet.quests.length - quests.length;
  return { sheet: { ...sheet, quests }, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: `Removed ${removed} imported quests` };
}

function mergeRecurrence(rules: Recurrence[]): Recurrence | undefined {
  if (!rules.length) return undefined;
  const anchor = rules.map((r) => r.anchor).sort()[0];
  if (rules.some((r) => r.freq === 'daily' && r.interval === 1)) return { freq: 'daily', interval: 1, anchor };
  if (rules.every((r) => r.freq === 'weekly' && r.interval === 1)) {
    const weekdays = [...new Set(rules.flatMap((r) => r.weekdays ?? [new Date(`${r.anchor}T12:00:00Z`).getUTCDay()]))].sort();
    return { freq: 'weekly', interval: 1, anchor, weekdays };
  }
  return { ...rules[0], anchor };
}

/**
 * Fold duplicate quests into an existing one (keeping its history): steps are
 * appended under each source's title, schedules unioned, notes kept, sources removed.
 */
export function mergeQuests(
  sheet: SheetV2,
  targetId: string,
  sourceIds: readonly string[],
  todayIso: string,
): ActionResult {
  const target = sheet.quests.find((q) => q.id === targetId);
  const sources = sheet.quests.filter((q) => sourceIds.includes(q.id) && q.id !== targetId);
  if (!target || !sources.length) {
    return { sheet, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: 'Nothing to merge' };
  }
  const steps = [...(target.steps ?? [])];
  for (const src of sources) {
    for (const st of src.steps ?? []) {
      const text = sources.length > 1 ? `${src.title.replace(/^Do the |^Go to /, '')}: ${st.text}` : st.text;
      if (!steps.some((x) => x.text === text)) steps.push({ id: makeId('step'), text, done: false });
    }
  }
  const rules = [target.recurrence, ...sources.map((s) => s.recurrence)].filter((r): r is Recurrence => !!r);
  const recurrence = mergeRecurrence(rules);
  const times = [...new Set(sources.map((s) => s.dueTime).filter(Boolean))];
  const notes = [target.notes, ...sources.map((s) => `${s.title}${s.dueTime ? ` (${s.dueTime})` : ''}`)]
    .filter(Boolean)
    .join('\n');
  const labels = [...new Set([...(target.labels ?? []), ...sources.flatMap((s) => s.labels ?? [])])];
  const merged: Quest = {
    ...target,
    steps: steps.length ? steps : target.steps,
    notes,
    ...(labels.length ? { labels } : {}),
    tracked: target.tracked || sources.some((s) => s.tracked) || undefined,
    ...(recurrence ? { recurrence, nextDue: nextOccurrence(recurrence, todayIso) } : {}),
    ...(!target.dueTime && times.length === 1 ? { dueTime: times[0] } : {}),
  };
  const quests = sheet.quests
    .filter((q) => !sources.includes(q))
    .map((q) => (q.id === targetId ? merged : q));
  return {
    sheet: { ...sheet, quests },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Merged ${sources.length} into "${target.title}"`,
  };
}

export function addQuest(sheet: SheetV2, input: NewQuestInput): ActionResult {
  const quest: Quest = {
    id: input.id?.trim() || makeId('quest'),
    kind: input.kind,
    title: input.title.trim(),
    priority: input.priority ?? 3,
    progress: clamp(input.progress ?? 0, 0, 100),
    xpReward: Math.max(0, Math.round(input.xpReward ?? 20)),
    dueTime: input.dueTime,
    daysOfWeek: input.daysOfWeek ? [...input.daysOfWeek] : undefined,
    gcalKeyword: input.gcalKeyword,
    completedDates: [],
    notifyReminder: input.notifyReminder,
    nextStep: input.nextStep,
    doneWhen: input.doneWhen,
    whyItMatters: input.whyItMatters,
    ...(input.todoistId ? { todoistId: input.todoistId } : {}),
    ...cs28Fields(input),
  };

  return {
    sheet: {
      ...sheet,
      quests: [...sheet.quests, quest],
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Added quest "${quest.title}"`,
  };
}

/** `Thu 24 Dec`, for a message or a card. */
export function dayName(iso: string): string {
  const day = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  return Number.isNaN(day.getTime()) ? 'another day' : day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
}

/** Moves a Quest from one day to another, or skips that day. A one-off gets a new date; a repeat moves this time only. */
export function shiftQuestOccurrence(
  sheet: SheetV2,
  questId: string,
  fromDateIso: string,
  toDateIso: string | 'skip',
  todayIso = fromDateIso,
): ActionResult {
  const target = sheet.quests.find((q) => q.id === questId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Quest not found',
    };
  }

  const nextQuests = sheet.quests.map((q) => {
    if (q.id !== questId) return q;
    if (toDateIso !== 'skip' && !q.recurrence) {
      if (!q.daysOfWeek?.length && (q.dueDate || questDueField(q) === 'dueDate')) return { ...q, dueDate: toDateIso, dateOverrides: undefined };
      // Now goes by the date when there is one, so moving that day moves the date. Its other weekdays move on their own.
      if (q.dueDate && (fromDateIso === q.dueDate || (q.dueDate < todayIso && fromDateIso <= todayIso))) return { ...q, dueDate: toDateIso };
    }
    return withTimeMoved(q, fromDateIso, toDateIso, todayIso);
  });

  const actionLabel = toDateIso === 'skip' ? `Skipped "${target.title}" on ${dayName(fromDateIso)}` : `Moved "${target.title}" to ${dayName(toDateIso)}`;

  return {
    sheet: { ...sheet, quests: nextQuests },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: actionLabel,
  };
}

function unchanged(sheet: SheetV2): ActionResult {
  return { sheet, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: '' };
}

/** Only the fields that differ from the glossary, trimmed; blanks mean "use the glossary". */
function ownText(text: PlayerText, glossary?: { name: string; description: string }): PlayerText | undefined {
  const out: PlayerText = {};
  const name = text.name?.trim();
  const description = text.description?.trim();
  if (name && name !== glossary?.name) out.name = name;
  if (description && description !== glossary?.description) out.description = description;
  return out.name || out.description ? out : undefined;
}

/**
 * CS-230: a new Skill, from scratch or a stock class. Stock rows start from the glossary only,
 * never from another row's notes. Replaying the same op adds nothing.
 */
export function addSkill(sheet: SheetV2, input: NewSkillInput): ActionResult {
  const id = input.id?.trim() || makeId('skill');
  if (!input.name.trim() || sheet.skills.some((s) => s.id === id)) return unchanged(sheet);
  const core = input.classArtKey ? CORE_CLASSES.find((c) => c.classArtKey === input.classArtKey) : undefined;
  const base = core
    ? { classArtKey: core.classArtKey, className: core.className, role: core.role, name: core.name, description: core.description, motto: core.motto }
    : { classArtKey: '', className: input.name.trim(), role: 'Support' as const, name: input.name.trim(), description: input.description?.trim() ?? '', motto: '' };
  const playerText = ownText(input, core);
  const skill: SkillMastery = {
    id, ...base, mastery: 0, importance: 50, momentumDelta: 0,
    benefits: [], dangers: [], counterEnemyIds: [], ...(playerText ? { playerText } : {}),
    ...(input.unplaced ? { unplaced: true as const } : {}),
  };
  return { sheet: { ...sheet, skills: [...sheet.skills, skill] }, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: `Added Skill "${input.name.trim()}"` };
}

/** CS-230: a new Enemy, from scratch or a chosen stock creature, at rank 1. Replay adds nothing. */
export function addEnemy(sheet: SheetV2, input: NewEnemyInput): ActionResult {
  const id = input.id?.trim() || makeId('enemy');
  if (!input.name.trim() || sheet.enemies.some((e) => e.id === id)) return unchanged(sheet);
  const core = input.creatureKey ? coreEnemyFor(input.creatureKey) : undefined;
  const look = core || !input.artKey ? undefined : coreEnemyFor(input.artKey);
  const base = core
    ? { creatureKey: core.creatureKey, name: core.name, desc: core.desc, counter: core.counter, element: core.element }
    : { creatureKey: '', name: input.name.trim(), desc: input.description?.trim() ?? '', counter: '', element: look?.element ?? ('earth' as const), ...(look ? { artKey: look.creatureKey } : {}) };
  const playerText = ownText(input, core && { name: core.name, description: core.desc });
  const enemy: Enemy = {
    id, ...base, rank: 1, hp: 50, priority: 3, counterSkillIds: [], ...(playerText ? { playerText } : {}),
    ...(input.unplaced ? { unplaced: true as const } : {}),
  };
  return { sheet: { ...sheet, enemies: [...sheet.enemies, enemy] }, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: `Added Enemy "${input.name.trim()}"` };
}

/**
 * CS-169: the one way the UI proposes a new Enemy (Enemies picker, Inbox triage, CS-186 custom).
 * The id is fixed before confirmation, so the confirmed op and its replay build the same row.
 */
export function newEnemyOperation(input: Omit<NewEnemyInput, 'id'>): Extract<SheetOperation, { type: 'addEnemy' }> {
  const core = input.creatureKey ? coreEnemyFor(input.creatureKey) : undefined;
  const description = input.description?.trim();
  return {
    type: 'addEnemy',
    enemy: {
      id: makeId('enemy'),
      ...(core ? { creatureKey: core.creatureKey } : {}),
      name: input.name.trim() || core?.name || '',
      ...(description ? { description } : {}),
    },
  };
}

/**
 * CS-230: the player's own name or description for one row. Absolute, so replay is idempotent.
 * Leaves scores, links and the sensitive flag alone. A blank field falls back to the glossary.
 */
export function editRosterText(sheet: SheetV2, targetKind: 'skill' | 'enemy', id: string, text: PlayerText): ActionResult {
  const edit = <T extends { id: string; playerText?: PlayerText }>(row: T): T => {
    if (row.id !== id) return row;
    const { playerText: prior, ...rest } = row;
    const merged: PlayerText = { ...prior };
    if (text.name !== undefined) merged.name = text.name;
    if (text.description !== undefined) merged.description = text.description;
    const playerText = ownText(merged);
    return (playerText ? { ...rest, playerText } : rest) as T;
  };
  const found = targetKind === 'skill' ? sheet.skills.some((s) => s.id === id) : sheet.enemies.some((e) => e.id === id);
  if (!found) return unchanged(sheet);
  const next = targetKind === 'skill' ? { ...sheet, skills: sheet.skills.map(edit) } : { ...sheet, enemies: sheet.enemies.map(edit) };
  return { sheet: next, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: targetKind === 'skill' ? 'Skill saved' : 'Enemy saved' };
}

/** Adds, rewords or removes one minion. Only that boss's list changes, and nothing happens if the boss has gone. */
function changeMinion(sheet: SheetV2, op: Extract<SheetOperation, { type: 'upsertMinion' | 'removeMinion' }>): ActionResult {
  const enemy = sheet.enemies.find((e) => e.id === op.enemyId);
  const before = enemy?.minions ?? [];
  const minionId = op.type === 'upsertMinion' ? op.minion.id : op.minionId;
  const known = before.some((m) => m.id === minionId);
  if (!enemy || (op.type === 'removeMinion' ? !known : !op.minion.name.trim())) return unchanged(sheet);
  let minions: Minion[];
  if (op.type === 'removeMinion') minions = before.filter((m) => m.id !== minionId);
  else {
    const minion = { ...op.minion, name: op.minion.name.trim() };
    minions = known ? before.map((m) => (m.id === minionId ? minion : m)) : [...before, minion];
  }
  return {
    sheet: { ...sheet, enemies: sheet.enemies.map((e) => (e === enemy ? { ...e, minions } : e)) },
    undoSnapshot: sheet, xpGained: 0, leveledUp: false,
    notice: op.type === 'removeMinion' ? 'Minion removed' : known ? 'Minion updated' : 'Minion added',
  };
}

/** Changes only the words given, so an edit made elsewhere in the meantime survives. A blank name is ignored. */
export function editDetails(sheet: SheetV2, kind: DetailsKind, id: string, patch: DetailsPatch): ActionResult {
  const name = patch.name?.trim();
  const rest = { ...(patch.description !== undefined ? { description: patch.description.trim() } : {}) };
  const edit = <T extends { id: string }>(rows: T[], words: Partial<T>): T[] => rows.map((r) => (r.id === id ? { ...r, ...words } : r));
  const titled = { ...(name ? { title: name } : {}), ...rest, ...(patch.date ? { date: patch.date } : {}) };
  const named = { ...(name ? { name } : {}), ...rest };
  const { story } = sheet;
  const next: Record<DetailsKind, () => SheetV2> = {
    ally: () => ({ ...sheet, allies: edit(sheet.allies, named) }),
    item: () => ({ ...sheet, inventory: edit(sheet.inventory, named) }),
    achievement: () => ({ ...sheet, achievements: edit(sheet.achievements, titled) }),
    event: () => ({ ...sheet, story: { ...story, timelineEvents: edit(story.timelineEvents, titled) } }),
    period: () => ({ ...sheet, story: { ...story, lifePeriods: edit(story.lifePeriods, { ...named, ...(patch.date ? { startDate: patch.date } : {}) }) } }),
  };
  return { sheet: next[kind](), undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: 'Saved' };
}

/** CS-231: drop the unplaced marker once the player chooses the level. */
function placed<T extends { unplaced?: true }>(row: T): T {
  if (!row.unplaced) return row;
  const { unplaced: _placed, ...rest } = row;
  return rest as T;
}

export function adjustSkillMastery(
  sheet: SheetV2,
  skillId: string,
  nextMastery: number,
): ActionResult {
  const target = sheet.skills.find((s) => s.id === skillId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Skill not found',
    };
  }

  const clamped = clamp(nextMastery, 0, 100);
  const delta = clamped - target.mastery;
  // CS-231: the player setting mastery places an unplaced Skill.
  const nextSkills = sheet.skills.map((s) =>
    s.id === skillId ? { ...placed(s), mastery: clamped, momentumDelta: delta } : s,
  );

  return {
    sheet: { ...sheet, skills: nextSkills },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `${target.className} mastery ${clamped}%`,
  };
}

export function hitEnemy(
  sheet: SheetV2,
  enemyId: string,
  deltaHp: number,
): ActionResult {
  const target = sheet.enemies.find((e) => e.id === enemyId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Enemy not found',
    };
  }

  let nextRank: EnemyRank = target.rank;
  let nextHp = Math.round(target.hp + deltaHp);
  let droppedRank = false;

  if (nextHp <= 0) {
    if (target.rank > 1) {
      nextRank = (target.rank - 1) as EnemyRank;
      nextHp = 100;
      droppedRank = true;
    } else {
      nextRank = 1;
      nextHp = 0;
    }
  } else if (nextHp > 100) {
    nextHp = 100;
  }

  const nextEnemies = sheet.enemies.map((e) =>
    e.id === enemyId ? { ...e, rank: nextRank, hp: nextHp } : e,
  );

  const notice = droppedRank
    ? `${target.name} dropped to Rank ${nextRank} (100 HP)`
    : `${target.name} HP ${nextHp}%`;

  return {
    sheet: { ...sheet, enemies: nextEnemies },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice,
  };
}

export function appendInboxEntry(
  sheet: SheetV2,
  text: string,
  parentId?: string,
): ActionResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Empty inbox entry ignored',
    };
  }

  const entry: InboxEntry = {
    id: makeId('inbox'),
    at: nowIso(),
    text: trimmed,
    ...(parentId ? { parentId } : {}),
    status: 'pending',
  };

  // Preserve immutable rawLog copy alongside active inbox queue.
  const rawCopy: InboxEntry = { ...entry };

  return {
    sheet: {
      ...sheet,
      inbox: [...sheet.inbox, entry],
      rawLog: [...sheet.rawLog, rawCopy],
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: 'Added to Inbox',
  };
}

export function removeInboxEntry(sheet: SheetV2, entryId: string): ActionResult {
  const target = sheet.inbox.find((item) => item.id === entryId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Inbox item not found',
    };
  }

  // Keep rawLog immutable; only remove from the active inbox queue.
  return {
    sheet: {
      ...sheet,
      inbox: sheet.inbox.filter((item) => item.id !== entryId),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: 'Removed from Inbox',
  };
}

export interface SubmittedOutline {
  result: ActionResult;
  /** Newly created entries in outline order (children follow their parent). */
  entries: InboxEntry[];
}

/**
 * Submit the whole Inbox outline at once: every non-empty bullet becomes a
 * pending Inbox entry (nesting preserved via parentId) and an immutable,
 * timestamped rawLog snapshot shares one submission time.
 */
export function submitInboxOutline(
  sheet: SheetV2,
  nodes: readonly OutlineNode[],
  atIso: string = nowIso(),
): SubmittedOutline {
  const entries: InboxEntry[] = [];
  const stack: { depth: number; id: string }[] = [];
  for (const node of nodes) {
    const text = node.text.trim();
    if (!text) continue;
    const depth = Math.max(0, Math.floor(node.depth));
    while (stack.length > 0 && stack[stack.length - 1].depth >= depth) stack.pop();
    const parentId = stack.length > 0 ? stack[stack.length - 1].id : undefined;
    const entry: InboxEntry = {
      id: makeId('inbox'),
      at: atIso,
      text,
      ...(parentId ? { parentId } : {}),
      status: 'pending',
    };
    entries.push(entry);
    stack.push({ depth, id: entry.id });
  }

  if (entries.length === 0) {
    return {
      entries,
      result: { sheet, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: 'Inbox is empty' },
    };
  }

  return {
    entries,
    result: {
      sheet: {
        ...sheet,
        inbox: [...sheet.inbox, ...entries],
        rawLog: [...sheet.rawLog, ...entries.map((e) => ({ ...e }))],
      },
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: `Submitted ${entries.length} Inbox bullet${entries.length === 1 ? '' : 's'}`,
    },
  };
}

/** Idempotent by id; keeps the existing `featured` flag so a replay never moves the worn title. */
export function upsertAchievement(sheet: SheetV2, input: Omit<Achievement, 'featured'>): ActionResult {
  const existing = sheet.achievements.find((a) => a.id === input.id);
  const entry: Achievement = { ...input, ...(existing?.featured ? { featured: true } : {}) };
  return {
    sheet: {
      ...sheet,
      achievements: existing
        ? sheet.achievements.map((a) => (a.id === input.id ? entry : a))
        : [...sheet.achievements, entry],
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: existing ? `Updated "${entry.title}"` : `Added "${entry.title}"`,
  };
}

export function upsertAlly(
  sheet: SheetV2,
  input: Omit<AllyEntry, 'id'> & { id?: string },
): ActionResult {
  const id = input.id?.trim() || makeId('ally');
  const existing = sheet.allies.find((a) => a.id === id);
  const entry: AllyEntry = {
    ...input,
    id,
    name: input.name.trim(),
    description: input.description.trim(),
  };
  const nextAllies = existing
    ? sheet.allies.map((a) => (a.id === id ? entry : a))
    : [...sheet.allies, entry];

  return {
    sheet: { ...sheet, allies: nextAllies },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: existing ? `Updated "${entry.name}"` : `Added "${entry.name}"`,
  };
}

/** Links to it from elsewhere are left alone: they are skipped while it is gone, and work again after Undo. */
function removeRow(sheet: SheetV2, targetKind: RemovableKind, id: string): ActionResult {
  const key = ({ skill: 'skills', enemy: 'enemies', achievement: 'achievements', title: 'earnedTitles' } as const)[targetKind];
  const rows: readonly { id: string; name?: string; title?: string; playerText?: { name?: string } }[] = sheet[key] ?? [];
  const gone = rows.find((r) => r.id === id);
  if (!gone) return unchanged(sheet);
  return { sheet: { ...sheet, [key]: rows.filter((r) => r.id !== id) }, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: `Removed "${gone.playerText?.name ?? gone.name ?? gone.title}"` };
}

export function removeAlly(sheet: SheetV2, allyId: string): ActionResult {
  const target = sheet.allies.find((a) => a.id === allyId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Ally not found',
    };
  }
  return {
    sheet: {
      ...sheet,
      allies: sheet.allies.filter((a) => a.id !== allyId),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Removed "${target.name}"`,
  };
}

/** Idempotent header-ally swap: matches by name so replays work whatever id each browser gave the ally. */
export function pinHeaderAlly(
  sheet: SheetV2,
  name: string,
  fallback?: { id: string; kind: Exclude<AllyKind, 'scene'>; artKey: string; description: string },
): ActionResult {
  const key = name.trim().toLowerCase();
  const found = sheet.allies.find((a) => a.kind !== 'scene' && a.name.trim().toLowerCase() === key);
  const allies = found || !fallback ? sheet.allies : [...sheet.allies, { ...fallback, name: name.trim() }];
  const targetId = found?.id ?? (fallback ? fallback.id : undefined);
  if (!targetId) {
    return { sheet, undoSnapshot: sheet, xpGained: 0, leveledUp: false, notice: `Ally "${name}" not found` };
  }
  return {
    sheet: {
      ...sheet,
      allies: allies.map((a) =>
        a.kind === 'scene' ? a : { ...a, pinnedToHeader: a.id === targetId },
      ),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Pinned "${name.trim()}" to the header`,
  };
}

export function togglePinAlly(sheet: SheetV2, allyId: string, on?: boolean): ActionResult {
  const target = sheet.allies.find((a) => a.id === allyId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Ally not found',
    };
  }
  const nowPinned = on ?? !target.pinnedToHeader;
  return {
    sheet: {
      ...sheet,
      allies: sheet.allies.map((a) =>
        a.kind === 'scene' || (!nowPinned && a.id !== allyId) ? a : { ...a, pinnedToHeader: nowPinned && a.id === allyId },
      ),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: nowPinned ? `Pinned "${target.name}"` : `Unpinned "${target.name}"`,
  };
}

export function equipHeaderScene(sheet: SheetV2, allyId: string | null): ActionResult {
  if (allyId === null) {
    return {
      sheet: {
        ...sheet,
        allies: sheet.allies.map((a) => (a.equippedScene ? { ...a, equippedScene: false } : a)),
      },
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Cleared header scene',
    };
  }

  const target = sheet.allies.find((a) => a.id === allyId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Scene not found',
    };
  }

  return {
    sheet: {
      ...sheet,
      allies: sheet.allies.map((a) => ({
        ...a,
        equippedScene: a.id === allyId,
      })),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Equipped "${target.name}"`,
  };
}

export function upsertInventoryItem(
  sheet: SheetV2,
  input: Omit<InventoryItem, 'id'> & { id?: string },
): ActionResult {
  const id = input.id?.trim() || makeId('inv');
  const existing = sheet.inventory.find((i) => i.id === id);
  const entry: InventoryItem = {
    ...input,
    id,
    name: input.name.trim(),
    description: input.description.trim(),
    priority: Math.max(1, Math.round(input.priority)),
    ...(input.alignment !== undefined ? { alignment: clamp(input.alignment, 0, 100) } : {}),
  };
  const nextInventory = existing
    ? sheet.inventory.map((i) => (i.id === id ? entry : i))
    : [...sheet.inventory, entry];

  return {
    sheet: { ...sheet, inventory: nextInventory },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: existing ? `Updated "${entry.name}"` : `Added "${entry.name}"`,
  };
}

export function removeInventoryItem(sheet: SheetV2, itemId: string): ActionResult {
  const target = sheet.inventory.find((i) => i.id === itemId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Inventory item not found',
    };
  }
  return {
    sheet: {
      ...sheet,
      inventory: sheet.inventory.filter((i) => i.id !== itemId),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Removed "${target.name}"`,
  };
}

export function reorderInventoryItem(
  sheet: SheetV2,
  itemId: string,
  direction: 'up' | 'down',
): ActionResult {
  const target = sheet.inventory.find((i) => i.id === itemId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Inventory item not found',
    };
  }

  const sameKind = sheet.inventory
    .filter((i) => i.kind === target.kind)
    .sort((a, b) => a.priority - b.priority);
  const idx = sameKind.findIndex((i) => i.id === itemId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= sameKind.length) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: `"${target.name}" already at ${direction === 'up' ? 'top' : 'bottom'}`,
    };
  }

  const reordered = [...sameKind];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);
  const priorityById = new Map<string, number>(
    reordered.map((item, position) => [item.id, position + 1]),
  );

  return {
    sheet: {
      ...sheet,
      inventory: sheet.inventory.map((item) => {
        const nextPriority = priorityById.get(item.id);
        return nextPriority !== undefined ? { ...item, priority: nextPriority } : item;
      }),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Moved "${target.name}" ${direction}`,
  };
}

export function addJournalEntry(
  sheet: SheetV2,
  input: Omit<JournalEntry, 'id'> & { id?: string },
): ActionResult {
  const text = input.text.trim();
  if (!text) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Empty journal entry ignored',
    };
  }
  const entry: JournalEntry = {
    id: input.id?.trim() || makeId('journal'),
    date: input.date,
    text,
    kind: input.kind,
    ...(input.chapter ? { chapter: input.chapter } : {}),
  };

  return {
    sheet: {
      ...sheet,
      story: {
        ...sheet.story,
        journal: [...sheet.story.journal, entry],
      },
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: 'Added journal entry',
  };
}

export function addTimelineEvent(
  sheet: SheetV2,
  input: Omit<TimelineEvent, 'id'> & { id?: string },
): ActionResult {
  const event: TimelineEvent = {
    ...input,
    id: input.id?.trim() || makeId('tl'),
    title: input.title.trim(),
  };

  return {
    sheet: {
      ...sheet,
      story: {
        ...sheet.story,
        timelineEvents: [...sheet.story.timelineEvents, event],
      },
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Added timeline event "${event.title}"`,
  };
}

export function upsertActivityMenu(
  sheet: SheetV2,
  menu: ActivityMenuWindow,
): ActionResult {
  const exists = sheet.activityMenus.some((m) => m.id === menu.id);
  const nextMenus = exists
    ? sheet.activityMenus.map((m) => (m.id === menu.id ? menu : m))
    : [...sheet.activityMenus, menu];

  return {
    sheet: {
      ...sheet,
      activityMenus: nextMenus,
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: exists ? `Updated "${menu.title}"` : `Added "${menu.title}"`,
  };
}

export function removeActivityMenu(sheet: SheetV2, menuId: string): ActionResult {
  const target = sheet.activityMenus.find((m) => m.id === menuId);
  if (!target) {
    return {
      sheet,
      undoSnapshot: sheet,
      xpGained: 0,
      leveledUp: false,
      notice: 'Activity menu not found',
    };
  }

  return {
    sheet: {
      ...sheet,
      activityMenus: sheet.activityMenus.filter((m) => m.id !== menuId),
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Removed "${target.title}"`,
  };
}

export function logActivityChoice(
  sheet: SheetV2,
  windowId: string,
  activityTitle: string,
  dateIso: string,
  now?: Date,
): ActionResult {
  const window = sheet.activityMenus.find((m) => m.id === windowId);
  const title = activityTitle.trim();
  const durationMins = window?.activities.find((a) => a.title === title)?.durationMins;
  const entry: JournalEntry = {
    id: makeId('journal'),
    date: dateIso,
    text: window ? `${window.title}: ${title}` : title,
    kind: 'experience',
    activity: {
      title,
      startedAt: now ? now.toISOString() : nowIso(),
      ...(durationMins !== undefined ? { durationMins } : {}),
    },
  };

  return {
    sheet: {
      ...sheet,
      story: {
        ...sheet.story,
        journal: [...sheet.story.journal, entry],
      },
    },
    undoSnapshot: sheet,
    xpGained: 0,
    leveledUp: false,
    notice: `Logged "${title}"`,
  };
}

export function applySheetOperations(
  sheet: SheetV2,
  ops: readonly SheetOperation[],
  dateIso: string,
): ActionResult {
  let current = sheet;
  let totalXpGained = 0;
  let anyLevelUp = false;
  const notices: string[] = [];

  for (const op of ops) {
    let step: ActionResult;
    switch (op.type) {
      case 'checkIn':
        step = recordCheckIn(current, op.patch, op.dateIso ?? dateIso, op.note, undefined, op.only);
        break;
      case 'toggleQuestDone':
        step = toggleQuestDoneToday(current, op.questId, op.dateIso ?? dateIso);
        break;
      case 'setQuestDone': {
        // Absolute form of toggleQuestDone for the op log: replaying it twice, or two devices
        // ticking the same occurrence offline, can never undo the tick or double the XP.
        const day = op.dateIso ?? dateIso;
        const quest = current.quests.find((q) => q.id === op.questId);
        const isDone = quest?.completedDates.includes(day) ?? false;
        step =
          !quest || isDone === op.done
            ? { sheet: current, undoSnapshot: current, xpGained: 0, leveledUp: false, notice: '' }
            : op.done
              ? setQuestOutcome(current, op.questId, day, 'on_time')
              : { ...setQuestOutcome(current, op.questId, day, 'clear'), notice: `Unchecked "${quest.title}"` };
        break;
      }
      case 'revert':
        step = { sheet: applyRevert(current, op.patches), undoSnapshot: current, xpGained: 0, leveledUp: false, notice: 'Undid last change' };
        break;
      case 'appendInboxEntry':
        step = appendInboxEntry(current, op.text, op.parentId);
        break;
      case 'submitInboxOutline':
        step = submitInboxOutline(current, op.nodes, op.atIso).result;
        break;
      case 'setQuestOutcome':
        step = setQuestOutcome(current, op.questId, op.dateIso ?? dateIso, op.outcome, dateIso);
        break;
      case 'backfillQuestHistory':
        step = backfillQuestHistory(current, op.questId, op.dates, op.outcome);
        break;
      case 'addQuest':
        step = addQuest(current, op.quest);
        break;
      case 'importQuests':
        step = importQuests(current, op.batch, op.quests);
        break;
      case 'removeImportBatch':
        step = removeImportBatch(current, op.batch);
        break;
      case 'mergeQuests':
        step = mergeQuests(current, op.targetId, op.sourceIds, dateIso);
        break;
      case 'updateQuest':
        step = {
          sheet: {
            ...current,
            quests: current.quests.map((q) =>
              q.id === op.questId ? { ...q, ...op.patch } : q,
            ),
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Updated quest',
        };
        break;
      case 'removeQuest': {
        // Idempotent: removing a quest that is already gone changes nothing. Its sub-quests go too.
        // CS-66: both go to the bin, so the removal can be restored.
        const gone = current.quests.find((q) => q.id === op.questId);
        const children = current.quests.filter((q) => q.parentId === op.questId);
        step = {
          sheet: gone
            ? {
                ...current,
                quests: current.quests.filter((q) => q.id !== op.questId && q.parentId !== op.questId),
                questBin: [
                  ...(current.questBin ?? []).filter((b) => b.id !== gone.id),
                  { id: gone.id, removedAt: dateIso, quest: gone, children },
                ],
              }
            : current,
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: gone ? `Moved "${gone.title}" to the bin` : '',
        };
        break;
      }
      case 'restoreQuest': {
        // Idempotent: restores nothing if the entry is gone; never duplicates a Quest id already live.
        const binned = current.questBin?.find((b) => b.id === op.questId);
        const live = new Set(current.quests.map((q) => q.id));
        const back = binned ? [binned.quest, ...binned.children].filter((q) => !live.has(q.id)) : [];
        step = {
          // If every id is live again, keep the entry in the bin rather than lose it.
          sheet: binned && back.length > 0
            ? {
                ...current,
                quests: [...current.quests, ...back],
                questBin: current.questBin!.filter((b) => b.id !== op.questId),
              }
            : current,
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: binned && back.length > 0 ? `Restored "${binned.quest.title}"` : '',
        };
        break;
      }
      case 'shiftQuestOccurrence':
        step = shiftQuestOccurrence(current, op.questId, op.fromDateIso, op.toDateIso, dateIso);
        break;
      case 'toggleQuestReminder':
        step = {
          sheet: {
            ...current,
            quests: current.quests.map((q) =>
              q.id === op.questId ? { ...q, notifyReminder: op.enabled } : q,
            ),
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: op.enabled ? 'Reminder enabled' : 'Reminder silenced',
        };
        break;
      case 'adjustSkillMastery':
        step = adjustSkillMastery(current, op.skillId, op.mastery);
        break;
      case 'updateSkillInfo':
      case 'updateEnemyInfo': {
        const isSkill = op.type === 'updateSkillInfo';
        step = {
          sheet: isSkill
            ? { ...current, skills: current.skills.map((s) => (s.id === op.skillId ? { ...s, ...op.patch } : s)) }
            : { ...current, enemies: current.enemies.map((e) => (e.id === op.enemyId ? { ...e, ...op.patch } : e)) },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: isSkill ? 'Skill updated from your answer' : 'Enemy updated from your answer',
        };
        break;
      }
      case 'addSkill':
        step = addSkill(current, op.skill);
        break;
      case 'addEnemy':
        step = addEnemy(current, op.enemy);
        break;
      case 'upsertMinion':
      case 'removeMinion':
        step = changeMinion(current, op);
        break;
      case 'removeRow':
        step = removeRow(current, op.targetKind, op.id);
        break;
      case 'editDetails':
        step = editDetails(current, op.targetKind, op.id, op.patch);
        break;
      case 'editRosterText':
        step = editRosterText(current, op.targetKind, op.id, op.text);
        break;
      case 'setScores': {
        const skillById = new Map(op.skills.map((s) => [s.skillId, s]));
        const rankById = new Map(op.enemies.map((e) => [e.enemyId, e.rank]));
        step = {
          sheet: {
            ...current,
            skills: current.skills.map((s) => {
              const next = skillById.get(s.id);
              if (!next) return s;
              const mastery = next.mastery ?? s.mastery;
              return {
                ...(next.mastery === undefined ? s : placed(s)),
                mastery,
                importance: next.importance ?? s.importance,
                momentumDelta: mastery === s.mastery ? s.momentumDelta : mastery - s.mastery,
              };
            }),
            enemies: current.enemies.map((e) => (rankById.has(e.id) ? { ...placed(e), rank: rankById.get(e.id)! } : e)),
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Scores recalibrated',
        };
        break;
      }
      case 'hitEnemy':
        step = hitEnemy(current, op.enemyId, op.deltaHp);
        break;
      case 'updateMainQuest':
        step = {
          sheet: {
            ...current,
            mainQuest: { ...current.mainQuest, ...op.patch },
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Updated Main Quest',
        };
        break;
      case 'resetLevel':
        step = {
          sheet: {
            ...current,
            level: 1,
            xpTotal: 0,
            xpToNext: computeLevelState(0).xpToNext,
            levelResets: [
              ...(current.levelResets ?? []),
              { date: op.date, xpTotalBefore: current.xpTotal, levelBefore: current.level },
            ],
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Back to Level 1 (XP history kept)',
        };
        break;
      case 'updateHeaderConfig':
        step = {
          sheet: {
            ...current,
            headerConfig: { ...current.headerConfig, ...op.patch },
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Updated header layout',
        };
        break;
      case 'upsertTitle': {
        const list = current.earnedTitles ?? [];
        const titles = list.some((t) => t.id === op.title.id)
          ? list.map((t) => (t.id === op.title.id ? op.title : t))
          : [...list, op.title];
        step = { sheet: { ...current, earnedTitles: titles }, undoSnapshot: current, xpGained: 0, leveledUp: false, notice: list.some((t) => t.id === op.title.id) ? `Updated "${op.title.name}"` : `Title earned: ${op.title.name}` };
        break;
      }
      case 'wearTitle': {
        const worn = op.titleId ? (current.earnedTitles ?? []).find((t) => t.id === op.titleId) : undefined;
        step = {
          sheet: { ...current, wornTitleId: worn?.id },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: worn ? `Now wearing "${worn.name}"` : 'Showing featured achievement',
        };
        break;
      }
      case 'setTitle':
        step = {
          sheet: { ...current, title: op.title },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: op.title ? `Now wearing "${op.title}"` : 'Title hidden',
        };
        break;
      case 'toggleSensitive': {
        let label = 'item';
        let now = false;
        const flip = <T extends { id: string; sensitive?: boolean }>(x: T, name: string): T => {
          if (x.id !== op.id) return x;
          now = op.on ?? !x.sensitive;
          label = name;
          const { sensitive: _drop, ...rest } = x;
          return (now ? { ...rest, sensitive: true } : rest) as T;
        };
        const nextSheet = { ...current };
        if (op.targetKind === 'quest') nextSheet.quests = current.quests.map((q) => flip(q, q.title));
        else if (op.targetKind === 'skill') nextSheet.skills = current.skills.map((s) => flip(s, s.className));
        else nextSheet.enemies = current.enemies.map((e) => flip(e, e.name));
        step = {
          sheet: nextSheet,
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: now ? `"${label}" marked sensitive` : `"${label}" no longer sensitive`,
        };
        break;
      }
      case 'togglePin': {
        let label = 'item';
        let nowPinned = false;
        const nextSheet = { ...current };
        if (op.targetKind === 'quest') {
          nextSheet.quests = current.quests.map((q) => {
            if (q.id !== op.id) return q;
            nowPinned = op.on ?? !q.pinned;
            label = q.title;
            return { ...q, pinned: nowPinned };
          });
        } else if (op.targetKind === 'skill') {
          nextSheet.skills = current.skills.map((s) => {
            if (s.id !== op.id) return s;
            nowPinned = op.on ?? !s.pinned;
            label = s.className;
            return { ...s, pinned: nowPinned };
          });
        } else {
          nextSheet.enemies = current.enemies.map((e) => {
            if (e.id !== op.id) return e;
            nowPinned = op.on ?? !e.pinned;
            label = e.name;
            return { ...e, pinned: nowPinned };
          });
        }
        step = {
          sheet: nextSheet,
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: nowPinned ? `Pinned "${label}"` : `Unpinned "${label}"`,
        };
        break;
      }
      case 'markInboxStatus':
        step = {
          sheet: {
            ...current,
            inbox: current.inbox.map((item) =>
              item.id === op.entryId
                ? {
                    ...item,
                    status: op.status,
                    ...(op.resolutionNote !== undefined ? { resolutionNote: op.resolutionNote } : {}),
                  }
                : item,
            ),
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: `Inbox item ${op.status}`,
        };
        break;
      case 'removeInboxEntry':
        step = removeInboxEntry(current, op.entryId);
        break;
      case 'setFeaturedAchievement': {
        const picked = current.achievements.find((a) => a.id === op.achievementId);
        if (!picked) {
          step = {
            sheet: current,
            undoSnapshot: current,
            xpGained: 0,
            leveledUp: false,
            notice: 'Achievement not found',
          };
          break;
        }
        step = {
          sheet: {
            ...current,
            title: picked.title,
            achievements: current.achievements.map((a) => ({
              ...a,
              featured: a.id === picked.id,
            })),
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: `Featured "${picked.title}"`,
        };
        break;
      }
      case 'upsertAchievement':
        step = upsertAchievement(current, op.achievement);
        break;
      case 'upsertAlly':
        step = upsertAlly(current, op.ally);
        break;
      case 'removeAlly':
        step = removeAlly(current, op.allyId);
        break;
      case 'togglePinAlly':
        step = togglePinAlly(current, op.allyId, op.on);
        break;
      case 'pinHeaderAlly':
        step = pinHeaderAlly(current, op.name, op.fallback);
        break;
      case 'equipHeaderScene':
        step = equipHeaderScene(current, op.allyId);
        break;
      case 'upsertInventoryItem':
        step = upsertInventoryItem(current, op.item);
        break;
      case 'removeInventoryItem':
        step = removeInventoryItem(current, op.itemId);
        break;
      case 'reorderInventoryItem':
        step = reorderInventoryItem(current, op.itemId, op.direction);
        break;
      case 'addJournalEntry':
        step = addJournalEntry(current, op.entry);
        break;
      case 'upsertJournalEntry': {
        const text = op.entry.text.trim();
        if (!text) {
          step = { sheet: current, undoSnapshot: current, xpGained: 0, leveledUp: false, notice: 'Empty journal entry ignored' };
        } else {
          const nextEntry: JournalEntry = {
            id: op.entry.id,
            date: op.entry.date,
            text,
            kind: op.entry.kind,
            ...(op.entry.chapter?.trim() ? { chapter: op.entry.chapter.trim() } : {}),
            ...(op.entry.activity ? { activity: op.entry.activity } : {}),
          };
          const list = current.story.journal;
          const journal = list.some((j) => j.id === nextEntry.id)
            ? list.map((j) => (j.id === nextEntry.id ? nextEntry : j))
            : [...list, nextEntry];
          step = {
            sheet: { ...current, story: { ...current.story, journal } },
            undoSnapshot: current,
            xpGained: 0,
            leveledUp: false,
            notice: 'Saved journal entry',
          };
        }
        break;
      }
      case 'removeJournalEntry': {
        step = {
          sheet: {
            ...current,
            story: {
              ...current.story,
              journal: current.story.journal.filter((j) => j.id !== op.entryId),
            },
          },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Removed from Story',
        };
        break;
      }
      case 'addTimelineEvent':
        step = addTimelineEvent(current, op.event);
        break;
      case 'upsertActivityMenu':
        step = upsertActivityMenu(current, op.menu);
        break;
      case 'removeActivityMenu':
        step = removeActivityMenu(current, op.menuId);
        break;
      case 'logActivityChoice':
        step = logActivityChoice(current, op.windowId, op.activityTitle, op.dateIso ?? dateIso);
        break;
      case 'startRest':
      case 'stopRest': {
        const at = new Date(op.at);
        const log = current.restLog ?? [];
        const restLog = op.type === 'startRest' ? startRest(log, op.kind, at) : stopRest(log, at);
        step = {
          sheet: { ...current, restLog },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: op.type === 'startRest' ? `Started ${REST_LABELS.rest} timer` : 'Rest timer stopped',
        };
        break;
      }
      case 'logRest': {
        step = {
          sheet: { ...current, restLog: backfillRest(current.restLog ?? [], op.kind, op.date, op.minutes) },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: `Logged ${Math.round(op.minutes)}m ${REST_LABELS[op.kind]}`,
        };
        break;
      }
      case 'logActivity': {
        step = addJournalEntry(current, {
          date: op.date,
          kind: 'experience',
          text: op.minutes ? `${op.title} (${Math.round(op.minutes)} min)` : op.title,
          activity: { title: op.title, startedAt: `${op.date}T12:00:00`, durationMins: op.minutes },
        });
        step = { ...step, notice: `Logged ${op.title}` };
        break;
      }
      case 'upsertTimelineEvent':
      case 'removeTimelineEvent':
      case 'upsertLifePeriod':
      case 'removeLifePeriod': {
        const story = current.story;
        const upsert = <T extends { id: string }>(list: T[], item: T) =>
          list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];
        const nextStory =
          op.type === 'upsertTimelineEvent'
            ? { ...story, timelineEvents: upsert(story.timelineEvents, op.event) }
            : op.type === 'removeTimelineEvent'
              ? { ...story, timelineEvents: story.timelineEvents.filter((e) => e.id !== op.eventId) }
              : op.type === 'upsertLifePeriod'
                ? { ...story, lifePeriods: upsert(story.lifePeriods, op.period) }
                : { ...story, lifePeriods: story.lifePeriods.filter((p) => p.id !== op.periodId) };
        step = {
          sheet: { ...current, story: nextStory },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: op.type.startsWith('remove') ? 'Removed from Story' : 'Story updated',
        };
        break;
      }
      case 'saveWorkout': {
        step = {
          sheet: { ...current, workoutLog: upsertSession(current.workoutLog, op.session) },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: op.session.finishedAt ? 'Workout logged' : '',
        };
        break;
      }
      case 'discardWorkout': {
        step = {
          sheet: { ...current, workoutLog: (current.workoutLog ?? []).filter((w) => w.id !== op.sessionId) },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Workout discarded',
        };
        break;
      }
      case 'setWorkoutPlan': {
        step = {
          sheet: { ...current, workoutPlan: patchWorkoutPlan(current.workoutPlan, op.patch) },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: 'Workout plan updated',
        };
        break;
      }
      case 'setModeXp': {
        const already = current.xpLog
          .filter((e) => e.sourceType === 'mode' && e.sourceId === `mode-${op.dateIso}`)
          .reduce((a, e) => a + e.amount, 0);
        const gain = op.total - already;
        if (gain <= 0) {
          step = { sheet: current, undoSnapshot: current, xpGained: 0, leveledUp: false, notice: '' };
          break;
        }
        const r = awardXp(current, gain, op.dateIso, 'Time with family and friends, resting and moving', 'mode', `mode-${op.dateIso}`);
        step = { sheet: r.sheet, undoSnapshot: current, xpGained: r.xpGained, leveledUp: r.leveledUp, notice: '' };
        break;
      }
      case 'grantXp': {
        if (current.xpLog.some((e) => e.sourceType === 'growth' && e.sourceId === op.awardId)) {
          step = { sheet: current, undoSnapshot: current, xpGained: 0, leveledUp: false, notice: '' };
          break;
        }
        const r = awardXp(current, op.amount, op.date, op.reason, 'growth', op.awardId);
        step = { sheet: r.sheet, undoSnapshot: current, xpGained: r.xpGained, leveledUp: r.leveledUp, notice: `+${op.amount} XP: ${op.reason}` };
        break;
      }
      case 'rollForwardQuests': {
        step = { sheet: rollForwardMissedQuests(current, op.todayIso).sheet, undoSnapshot: current, xpGained: 0, leveledUp: false, notice: '' };
        break;
      }
      case 'setModeSpan': {
        const modeLog = setModeSpan(current.modeLog ?? [], op.fromMs, op.toMs, op.mode);
        step = { sheet: { ...current, modeLog }, undoSnapshot: current, xpGained: 0, leveledUp: false, notice: `Logged as ${op.mode}` };
        break;
      }
      case 'logMode': {
        // CS-404: at the cap a kept row evicts the oldest, so equal length can still be a change.
        const prior = current.modeLog ?? [];
        const modeLog = appendModeEntry(prior, op.entry);
        const unchanged = modeLog.length === prior.length && modeLog.every((row, i) =>
          row === prior[i] || MODE_ENTRY_KEYS.every(key => row[key] === prior[i]?.[key]),
        );
        step = {
          sheet: unchanged ? current : { ...current, modeLog },
          undoSnapshot: current,
          xpGained: 0,
          leveledUp: false,
          notice: op.entry.source === 'manual' ? `Mode set to ${op.entry.mode}` : '',
        };
        break;
      }
    }

    current = step.sheet;
    totalXpGained += step.xpGained;
    anyLevelUp = anyLevelUp || step.leveledUp;
    if (!notices.includes(step.notice)) notices.push(step.notice);
  }

  return {
    sheet: current,
    undoSnapshot: sheet,
    xpGained: totalXpGained,
    leveledUp: anyLevelUp,
    notice: notices.length > 0 ? notices.join(' · ') : 'No changes',
  };
}
