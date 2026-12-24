import { targetKey } from './sportSettings.ts';
/**
 * Quick backfill from any chat: `scripts/cs-log.ts` queues allowlisted operations in the
 * gitignored `local-data/pending-ops.json`; the open app applies them (one Undo step) and
 * acknowledges them so they apply once. Only day-level logging ops and allowlisted
 * quest imports (Todoist migration, removable by batch) are accepted.
 */
import { ROUTINE_IDS, STORED_SECTIONS, type RoutineExercise, type WorkoutEntry, type WorkoutPlan, type WorkoutRoutines, type WorkoutSession } from './workout.ts';
import { parseHHMM } from './activityMenu.ts';
import { LEGACY_REST_KINDS, REST_KINDS, type RestKind } from './restTimers.ts';
import type { Recurrence } from './recurrence';
import { validModeLabel, type ModeId } from './modeInference.ts';
import type { ActivityMenuWindow, EnemyInfoPatch, EnemyRank, EnemyScore, NewEnemyInput, NewQuestInput, NewSkillInput, SheetOperation, SkillInfoPatch, SkillScore } from './types';
import { CORE_CLASSES } from './catalogue';
import { coreEnemyFor } from './bestiary';
import { isHarness, sanitizeQuestLinks } from './types';

export interface PendingOp {
  id: string;
  queuedAt: string;
  op: Extract<
    SheetOperation,
    | { type: 'logRest' }
    | { type: 'resetLevel' }
    | { type: 'logActivity' }
    | { type: 'importQuests' }
    | { type: 'removeImportBatch' }
    | { type: 'mergeQuests' }
    | { type: 'updateQuest' }
    | { type: 'setWorkoutPlan' }
  >;
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
const isBatch = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{3,60}$/.test(v);
const FREQS = ['daily', 'weekly', 'monthly', 'yearly'];

function sanitizeRecurrence(raw: unknown): Recurrence | undefined {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!FREQS.includes(r.freq as string) || !isDay(r.anchor)) return undefined;
  const ints = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : undefined);
  const nth = (r.nthWeekday ?? null) as Record<string, unknown> | null;
  return {
    freq: r.freq as Recurrence['freq'],
    interval: Number.isInteger(r.interval) && (r.interval as number) > 0 ? (r.interval as number) : 1,
    anchor: r.anchor,
    ...(ints(r.weekdays)?.length ? { weekdays: ints(r.weekdays) } : {}),
    ...(Number.isInteger(r.monthDay) ? { monthDay: r.monthDay as number } : {}),
    ...(Number.isInteger(r.month) ? { month: r.month as number } : {}),
    ...(nth && Number.isInteger(nth.weekday) && Number.isInteger(nth.nth)
      ? { nthWeekday: { weekday: nth.weekday as number, nth: nth.nth as number } }
      : {}),
    ...(r.afterCompletion === true ? { afterCompletion: true } : {}),
    ...(str(r.text, 80) ? { text: str(r.text, 80) } : {}),
  };
}

const isTime = (v: unknown): v is string => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v);

function sanitizeDueTimeByWeekday(raw: unknown): Partial<Record<number, string>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Partial<Record<number, string>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = Number(k);
    if (Number.isInteger(d) && d >= 0 && d <= 6 && isTime(v)) out[d] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Allowlisted quest fields only, for the Todoist import queue. */
function sanitizeQuestInput(raw: unknown): NewQuestInput | null {
  const q = (raw ?? {}) as Record<string, unknown>;
  const title = str(q.title, 160);
  if (!title || !['main', 'side', 'regular'].includes(q.kind as string)) return null;
  // CS-99: a misspelt owner drops the quest, so cs-queue.py's kept-count check fails loudly.
  if (q.owner !== undefined && !isHarness(q.owner)) return null;
  const prio = Number(q.priority);
  const steps = Array.isArray(q.steps)
    ? q.steps.flatMap((s, i) => {
        const text = str((s as Record<string, unknown>)?.text, 160);
        return text ? [{ id: `step-${i + 1}`, text, done: false }] : [];
      })
    : [];
  const labels = Array.isArray(q.labels) ? q.labels.map((l) => str(l, 40)).filter((l): l is string => !!l) : [];
  const recurrence = sanitizeRecurrence(q.recurrence);
  const links = sanitizeQuestLinks(q.links);
  return {
    kind: q.kind as NewQuestInput['kind'],
    title,
    priority: ([1, 2, 3, 4, 5].includes(prio) ? prio : 3) as NewQuestInput['priority'],
    ...(str(q.id, 80) ? { id: str(q.id, 80) } : {}),
    ...(str(q.todoistId, 40) ? { todoistId: str(q.todoistId, 40) } : {}),
    ...(Number.isFinite(q.xpReward) ? { xpReward: q.xpReward as number } : {}),
    ...(isTime(q.dueTime) ? { dueTime: q.dueTime } : {}),
    ...(sanitizeDueTimeByWeekday(q.dueTimeByWeekday) ? { dueTimeByWeekday: sanitizeDueTimeByWeekday(q.dueTimeByWeekday) } : {}),
    ...(isDay(q.dueDate) ? { dueDate: q.dueDate } : {}),
    ...(recurrence ? { recurrence } : {}),
    ...(recurrence && isDay(q.nextDue) ? { nextDue: q.nextDue } : {}),
    ...(str(q.why, 200) ? { why: str(q.why, 200) } : {}),
    ...(str(q.notes, 4000) ? { notes: str(q.notes, 4000) } : {}),
    ...(labels.length ? { labels } : {}),
    ...(str(q.parentId, 80) ? { parentId: str(q.parentId, 80) } : {}),
    ...(q.tracked === true ? { tracked: true } : {}),
    ...(Number.isInteger(q.leadMinutes) ? { leadMinutes: q.leadMinutes as number } : {}),
    ...(steps.length ? { steps } : {}),
    ...(isHarness(q.owner) ? { owner: q.owner } : {}),
    ...(str(q.nextStep, 300) ? { nextStep: str(q.nextStep, 300) } : {}),
    ...(str(q.doneWhen, 300) ? { doneWhen: str(q.doneWhen, 300) } : {}),
    ...(links ? { links } : {}),
  };
}

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isMins = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 600;

const EX_KEY = /^[a-z]+:[a-z0-9-]{1,60}$/;

function sanitizeRoutineList(v: unknown): RoutineExercise[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: RoutineExercise[] = [];
  for (const raw of v.slice(0, 60)) {
    const e = (raw ?? {}) as Record<string, unknown>;
    const key = typeof e.key === 'string' && EX_KEY.test(e.key) ? e.key : undefined;
    const name = str(e.name, 120);
    if (!key || !name || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name, ...(str(e.weight, 40) ? { weight: str(e.weight, 40) } : {}), ...(str(e.cue, 160) ? { cue: str(e.cue, 160) } : {}), ...(str(e.dose, 80) ? { dose: str(e.dose, 80) } : {}) });
  }
  return out;
}

/** CS-51: targets, cues, routines, a review note and weekly targets. Nothing else. */
export function sanitizeWorkoutPlanPatch(raw: unknown): Partial<WorkoutPlan> | null {
  const p = (raw ?? {}) as Record<string, unknown>;
  const strMap = (v: unknown): Record<string, string> | undefined => {
    if (!v || typeof v !== 'object') return undefined;
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([k]) => EX_KEY.test(k))
      .map(([k, x]) => [k, str(x, 160)] as const)
      .filter((e): e is readonly [string, string] => !!e[1])
      .slice(0, 80);
    return entries.length ? Object.fromEntries(entries) : undefined;
  };
  const perWeek = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 14 ? (v as number) : undefined);
  let routines: WorkoutRoutines | undefined;
  if (p.routines && typeof p.routines === 'object') {
    const r = p.routines as Record<string, unknown>;
    routines = { warmup: sanitizeRoutineList(r.warmup), pull: sanitizeRoutineList(r.pull), push: sanitizeRoutineList(r.push), cooldown: sanitizeRoutineList(r.cooldown) };
    if (!ROUTINE_IDS.some((id) => routines![id].length)) routines = undefined;
  }
  const patch: Partial<WorkoutPlan> = {
    ...(routines ? { routines } : {}),
    ...(Array.isArray(p.finishers) ? { finishers: sanitizeRoutineList(p.finishers) } : {}),
    ...(strMap(p.targets) ? { targets: strMap(p.targets) } : {}),
    ...(strMap(p.cues) ? { cues: strMap(p.cues) } : {}),
    ...(str(p.reviewNote, 600) ? { reviewNote: str(p.reviewNote, 600) } : {}),
    ...(isDay(p.reviewedAt) ? { reviewedAt: p.reviewedAt as string } : {}),
    ...(perWeek(p.liftsPerWeek) !== undefined ? { liftsPerWeek: perWeek(p.liftsPerWeek) } : {}),
    ...(perWeek(p.sportPerWeek ?? p[targetKey]) !== undefined ? { sportPerWeek: perWeek(p.sportPerWeek ?? p[targetKey]) } : {}),
  };
  return Object.keys(patch).length ? patch : null;
}

/** A player's own activity menu from a replay: known fields only, and real times. */
export function sanitizeActivityMenu(raw: unknown): ActivityMenuWindow | null {
  const m = (raw ?? {}) as Record<string, unknown>;
  const id = (v: unknown) => (typeof v === 'string' && /^[a-z0-9-]{1,60}$/.test(v) ? v : undefined);
  const time = (v: unknown) => (typeof v === 'string' && parseHHMM(v) !== null ? v : undefined);
  const [menuId, title, startTime, endTime] = [id(m.id), str(m.title, 80), time(m.startTime), time(m.endTime)];
  if (!menuId || !title || !startTime || !endTime) return null;
  const activities = (Array.isArray(m.activities) ? m.activities : []).slice(0, 40).flatMap((x) => {
    const a = (x ?? {}) as Record<string, unknown>;
    const [aId, aTitle, note] = [id(a.id), str(a.title, 80), str(a.note, 160)];
    if (!aId || !aTitle) return [];
    const mins = Number.isInteger(a.durationMins) && (a.durationMins as number) > 0 && (a.durationMins as number) <= 600 ? (a.durationMins as number) : undefined;
    return [{ id: aId, title: aTitle, ...(note ? { note } : {}), ...(mins ? { durationMins: mins } : {}) }];
  });
  if (!activities.length) return null;
  const subtitle = str(m.subtitle, 160);
  return { id: menuId, title, ...(subtitle ? { subtitle } : {}), startTime, endTime, enabled: m.enabled === true, autoPopup: m.autoPopup === true, activities };
}

/** A logged session from a replay: allowlisted fields only. */
export function sanitizeWorkoutSession(raw: unknown): WorkoutSession | null {
  const x = (raw ?? {}) as Record<string, unknown>;
  const id = typeof x.id === 'string' && /^workout-[a-z0-9-]{4,40}$/.test(x.id) ? x.id : undefined;
  if (!id || (x.day !== 'pull' && x.day !== 'push') || !isDay(x.date) || typeof x.startedAt !== 'string') return null;
  const entries = (Array.isArray(x.entries) ? x.entries : []).slice(0, 80).flatMap((raw2): WorkoutEntry[] => {
    const e = (raw2 ?? {}) as Record<string, unknown>;
    const section = STORED_SECTIONS.find((s) => s === e.section);
    if (typeof e.key !== 'string' || !EX_KEY.test(e.key) || !str(e.name, 120) || !section) return [];
    return [{
      key: e.key, name: str(e.name, 120)!, section, ...(e.finisher === true ? { finisher: true } : {}), done: e.done === true,
      ...(str(e.weight, 40) ? { weight: str(e.weight, 40) } : {}),
      ...(str(e.reps, 60) ? { reps: str(e.reps, 60) } : {}),
      ...(str(e.note, 1000) ? { note: str(e.note, 1000) } : {}),
    }];
  });
  return {
    id, day: x.day,
    ...(typeof x.workoutId === 'string' && /^saved-[a-z0-9-]{1,60}$/.test(x.workoutId) ? { workoutId: x.workoutId } : {}),
    ...(str(x.workoutName, 120) ? { workoutName: str(x.workoutName, 120) } : {}),
    date: x.date, startedAt: x.startedAt.slice(0, 40), entries,
    ...(typeof x.finishedAt === 'string' ? { finishedAt: x.finishedAt.slice(0, 40) } : {}),
    ...(str(x.note, 2000) ? { note: str(x.note, 2000) } : {}),
    ...(x.keptApart === true ? { keptApart: true } : {}),
    ...(Array.isArray(x.parts) ? { parts: x.parts.slice(0, 8).flatMap((p) => sanitizeWorkoutSession({ ...(p as object), parts: undefined }) ?? []) } : {}),
  };
}

export function sanitizePendingOps(raw: unknown): PendingOp[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: PendingOp[] = [];
  for (const item of list) {
    const r = (item ?? {}) as Record<string, unknown>;
    const op = (r.op ?? {}) as Record<string, unknown>;
    if (typeof r.id !== 'string' || !/^po_[a-z0-9]{6,30}$/.test(r.id)) continue;
    const queuedAt = typeof r.queuedAt === 'string' ? r.queuedAt : new Date(0).toISOString();
    if (op.type === 'resetLevel' && isDay(op.date)) {
      out.push({ id: r.id, queuedAt, op: { type: 'resetLevel', date: op.date } });
    } else if (op.type === 'logRest' && isDay(op.date) && isMins(op.minutes)) {
      out.push({ id: r.id, queuedAt, op: { type: 'logRest', kind: 'rest', date: op.date, minutes: op.minutes } });
    } else if (op.type === 'importQuests' && isBatch(op.batch) && Array.isArray(op.quests)) {
      const quests = op.quests.map(sanitizeQuestInput).filter((q): q is NewQuestInput => q !== null).slice(0, 500);
      if (quests.length) out.push({ id: r.id, queuedAt, op: { type: 'importQuests', batch: op.batch, quests } });
    } else if (op.type === 'mergeQuests' && str(op.targetId, 80) && Array.isArray(op.sourceIds)) {
      const sourceIds = op.sourceIds.map((x) => str(x, 80)).filter((x): x is string => !!x).slice(0, 20);
      if (sourceIds.length) out.push({ id: r.id, queuedAt, op: { type: 'mergeQuests', targetId: str(op.targetId, 80)!, sourceIds } });
    } else if (op.type === 'updateQuest' && str(op.questId, 80)) {
      // Wording and priority only; schedules and history stay with the app.
      const p = (op.patch ?? {}) as Record<string, unknown>;
      const prio = Number(p.priority);
      const patch = {
        ...(str(p.title, 160) ? { title: str(p.title, 160) } : {}),
        ...(str(p.why, 200) ? { why: str(p.why, 200) } : {}),
        ...(str(p.notes, 4000) ? { notes: str(p.notes, 4000) } : {}),
        ...([1, 2, 3, 4, 5].includes(prio) ? { priority: prio as 1 | 2 | 3 | 4 | 5 } : {}),
      };
      if (Object.keys(patch).length) out.push({ id: r.id, queuedAt, op: { type: 'updateQuest', questId: str(op.questId, 80)!, patch } });
    } else if (op.type === 'setWorkoutPlan') {
      const patch = sanitizeWorkoutPlanPatch(op.patch);
      if (patch) out.push({ id: r.id, queuedAt, op: { type: 'setWorkoutPlan', patch } });
    } else if (op.type === 'removeImportBatch' && isBatch(op.batch)) {
      out.push({ id: r.id, queuedAt, op: { type: 'removeImportBatch', batch: op.batch } });
    } else if (op.type === 'logActivity' && typeof op.title === 'string' && op.title.trim() && isDay(op.date)) {
      out.push({
        id: r.id,
        queuedAt,
        op: {
          type: 'logActivity',
          title: op.title.trim().slice(0, 120),
          date: op.date,
          minutes: isMins(op.minutes) ? op.minutes : undefined,
        },
      });
    }
  }
  return out;
}

/** Parses `rest 45`, `rest 30 --date 2026-12-12`, `activity "Walk" 30`. */
export function parseLogArgs(argv: readonly string[], todayIso: string): PendingOp['op'] | null {
  const args = [...argv];
  let date = todayIso;
  const at = args.indexOf('--date');
  if (at !== -1) {
    date = args[at + 1] ?? '';
    args.splice(at, 2);
  }
  if (!isDay(date)) return null;
  const [kind, a, b] = args;
  if (kind === 'rest') {
    // `rest 45`, or older `rest nap 25`: every kind counts as one Rest.
    const named = [...REST_KINDS, ...LEGACY_REST_KINDS].includes(a as RestKind);
    const minutes = Number(named ? b : a);
    return isMins(minutes) ? { type: 'logRest', kind: 'rest', date, minutes } : null;
  }
  if (kind === 'activity' && a?.trim()) {
    const minutes = b === undefined ? undefined : Number(b);
    if (minutes !== undefined && !isMins(minutes)) return null;
    return { type: 'logActivity', title: a.trim().slice(0, 120), date, minutes };
  }
  return null;
}

/**
 * One-time data replays (e.g. imports done in another browser profile). Unlike chat
 * backfills these are never acknowledged away: every browser applies each batch once,
 * tracked by id in its own storage. Only upserts of these shapes are accepted.
 */
export interface ReplayBatch {
  id: string;
  label: string;
  ops: Extract<
    SheetOperation,
    | { type: 'upsertInventoryItem' }
    | { type: 'upsertLifePeriod' }
    | { type: 'upsertTitle' }
    | { type: 'wearTitle' }
    | { type: 'upsertTimelineEvent' }
    | { type: 'upsertJournalEntry' }
    | { type: 'removeJournalEntry' }
    | { type: 'updateSkillInfo' }
    | { type: 'updateEnemyInfo' }
    | { type: 'editRosterText' }
    | { type: 'setScores' }
    | { type: 'updateQuest' }
    | { type: 'setWorkoutPlan' }
    | { type: 'upsertActivityMenu' }
    | { type: 'saveWorkout' }
    | { type: 'setQuestOutcome' }
    | { type: 'backfillQuestHistory' }
    | { type: 'setModeSpan' }
    | { type: 'importQuests' }
    | { type: 'mergeQuests' }
    | { type: 'removeQuest' }
    | { type: 'removeTimelineEvent' }
    | { type: 'removeLifePeriod' }
    | { type: 'grantXp' }
    | { type: 'pinHeaderAlly' }
    | { type: 'upsertAlly' }
    | { type: 'upsertAchievement' }
    | { type: 'addSkill' }
    | { type: 'addEnemy' }
    | { type: 'upsertMinion' }
  >[];
}

/** Replays may remove only importer-made ids (`imp:` / `imp-` prefix), never the user's own Story items. */
const IMPORT_ORPHAN_ID = /^imp[:-][A-Za-z0-9:_-]+$/;

const s = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;

const line = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
const lines = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= 12 && v.every((x) => line(x, 600));

/** Wording only. A field that is not clean words is dropped; scores can never travel this way. */
function sanitizeSkillInfo(p: Record<string, unknown>): SkillInfoPatch | null {
  const patch: SkillInfoPatch = {
    ...(line(p.description, 2000) ? { description: p.description } : {}),
    ...(line(p.motto, 200) ? { motto: p.motto } : {}),
    ...(lines(p.benefits) ? { benefits: p.benefits } : {}),
    ...(lines(p.dangers) ? { dangers: p.dangers } : {}),
  };
  return Object.keys(patch).length ? patch : null;
}

function sanitizeEnemyInfo(p: Record<string, unknown>): EnemyInfoPatch | null {
  const patch: EnemyInfoPatch = {
    ...(line(p.desc, 2000) ? { desc: p.desc } : {}),
    ...(line(p.counter, 2000) ? { counter: p.counter } : {}),
  };
  return Object.keys(patch).length ? patch : null;
}

const pct = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100;

/** CS-86: the one replay that moves scores, and only to user-approved whole-number absolutes. */
function sanitizeScores(o: Record<string, unknown>): Extract<SheetOperation, { type: 'setScores' }> | null {
  const skills: SkillScore[] = [];
  for (const raw of Array.isArray(o.skills) ? o.skills.slice(0, 100) : []) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (!line(r.skillId, 80)) continue;
    const score: SkillScore = { skillId: r.skillId };
    if (pct(r.mastery)) score.mastery = r.mastery;
    if (pct(r.importance)) score.importance = r.importance;
    if (score.mastery !== undefined || score.importance !== undefined) skills.push(score);
  }
  const enemies: EnemyScore[] = [];
  for (const raw of Array.isArray(o.enemies) ? o.enemies.slice(0, 100) : []) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (line(r.enemyId, 80) && Number.isInteger(r.rank) && (r.rank as number) >= 1 && (r.rank as number) <= 5) {
      enemies.push({ enemyId: r.enemyId, rank: r.rank as EnemyRank });
    }
  }
  return skills.length || enemies.length ? { type: 'setScores', skills, enemies } : null;
}

const onlyKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));

/**
 * CS-231: an approved custom Skill or Enemy, words only. Any score or other extra field rejects
 * the whole op, the id must be stable so every browser builds the same row, and the row lands
 * unplaced: its mastery or rank waits for the player.
 */
function sanitizeUnscoredAdd(o: Record<string, unknown>): Extract<SheetOperation, { type: 'addSkill' | 'addEnemy' }> | null {
  const isSkill = o.type === 'addSkill';
  const raw = (isSkill ? o.skill : o.enemy) as Record<string, unknown> | undefined;
  if (!onlyKeys(o, ['type', isSkill ? 'skill' : 'enemy']) || !raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const keyField = isSkill ? 'classArtKey' : 'creatureKey';
  // The plugin reads back its own sanitized queue. Only its exact marker can round-trip.
  if (!onlyKeys(raw, ['id', 'name', 'description', keyField, 'unplaced'])) return null;
  if ('unplaced' in raw && raw.unplaced !== true) return null;
  const id = raw.id;
  if (typeof id !== 'string' || !(isSkill ? /^skill-[a-z0-9-]{3,60}$/ : /^enemy-[a-z0-9-]{3,60}$/).test(id)) return null;
  if (!line(raw.name, 80) || (raw.description !== undefined && !line(raw.description, 2000))) return null;
  const key = raw[keyField];
  if (key !== undefined && !(typeof key === 'string' && (isSkill ? CORE_CLASSES.some((c) => c.classArtKey === key) : coreEnemyFor(key)))) return null;
  const input = {
    id,
    name: (raw.name as string).trim(),
    ...(raw.description !== undefined ? { description: (raw.description as string).trim() } : {}),
    ...(key !== undefined ? { [keyField]: key as string } : {}),
    unplaced: true as const,
  };
  return isSkill ? { type: 'addSkill', skill: input as NewSkillInput } : { type: 'addEnemy', enemy: input as NewEnemyInput };
}

/** CS-231: a batch that adds a row may not also score it; placement is a separate approval. */
function withoutScoresFor(ops: ReplayBatch['ops']): ReplayBatch['ops'] {
  const added = new Set(ops.flatMap((op) => (op.type === 'addSkill' ? [op.skill.id] : op.type === 'addEnemy' ? [op.enemy.id] : [])));
  if (!added.size) return ops;
  return ops.flatMap((op): ReplayBatch['ops'] => {
    if (op.type !== 'setScores') return [op];
    const skills = op.skills.filter((x) => !added.has(x.skillId));
    const enemies = op.enemies.filter((x) => !added.has(x.enemyId));
    return skills.length || enemies.length ? [{ type: 'setScores', skills, enemies }] : [];
  });
}

/** Replayed allies need a stable `ally-` id so every browser lands on the same entry; pins and scenes stay the user's. */
function sanitizeReplayAlly(raw: unknown): Extract<SheetOperation, { type: 'upsertAlly' }>['ally'] | null {
  const a = (raw ?? {}) as Record<string, unknown>;
  if (!s(a.id, 80) || !/^ally-[a-z0-9-]+$/.test(a.id as string)) return null;
  if (a.kind !== 'familiar' && a.kind !== 'ally' && a.kind !== 'scene') return null;
  if (!line(a.name, 80) || !s(a.description, 1000) || !s(a.artKey, 60) || !/^[A-Za-z0-9_-]+$/.test(a.artKey as string)) return null;
  return {
    id: a.id as string,
    kind: a.kind,
    name: (a.name as string).trim(),
    artKey: a.artKey as string,
    description: a.description as string,
    ...(isDay(a.meaningfulDate) ? { meaningfulDate: a.meaningfulDate } : {}),
    ...(isDay(String(a.claimedAt ?? '').slice(0, 10)) && s(a.claimedAt, 40) ? { claimedAt: a.claimedAt as string } : {}),
  };
}

/** Dates may be a day, a month or a year (legacy achievements often only knew the month). */
const ACH_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

function sanitizeReplayAchievement(raw: unknown): Extract<SheetOperation, { type: 'upsertAchievement' }>['achievement'] | null {
  const a = (raw ?? {}) as Record<string, unknown>;
  if (!s(a.id, 80) || !/^[A-Za-z0-9_-]+$/.test(a.id as string) || !line(a.title, 200)) return null;
  return {
    id: a.id as string,
    title: (a.title as string).trim(),
    ...(typeof a.date === 'string' && ACH_DATE.test(a.date) ? { date: a.date } : {}),
    ...(line(a.description, 1000) ? { description: (a.description as string).trim() } : {}),
    ...(Number.isInteger(a.importance) && (a.importance as number) >= 0 && (a.importance as number) <= 100 ? { importance: a.importance as number } : {}),
  };
}

export function sanitizeReplays(raw: unknown): ReplayBatch[] {
  const out: ReplayBatch[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const r = (item ?? {}) as Record<string, unknown>;
    if (typeof r.id !== 'string' || !/^rp_[a-z0-9-]{4,40}$/.test(r.id) || !Array.isArray(r.ops)) continue;
    const ops: ReplayBatch['ops'] = [];
    for (const o of r.ops as Record<string, unknown>[]) {
      const p = (o?.item ?? o?.period ?? o?.event ?? o?.patch ?? {}) as Record<string, unknown>;
      if (o?.type === 'upsertInventoryItem' && s(p.id, 80) && s(p.name, 200) && (p.kind === 'essential' || p.kind === 'loot')) {
        ops.push(o as ReplayBatch['ops'][number]);
      } else if (o?.type === 'upsertLifePeriod' && s(p.id, 80) && s(p.name, 200) && isDay(p.startDate)) {
        ops.push(o as ReplayBatch['ops'][number]);
      } else if (o?.type === 'upsertTitle') {
        const t = (o.title ?? {}) as Record<string, unknown>;
        if (s(t.id, 80) && /^[a-z0-9_-]+$/i.test(t.id as string) && s(t.name, 80) && (t.name as string).trim() && s(t.why, 300) && s(t.source, 120) && isDay(String(t.earnedAt ?? '').slice(0, 10))) {
          ops.push({ type: 'upsertTitle', title: { id: t.id as string, name: (t.name as string).trim(), why: t.why as string, source: t.source as string, earnedAt: t.earnedAt as string } });
        }
      } else if (o?.type === 'wearTitle' && (o.titleId === null || (s(o.titleId, 80) && /^[a-z0-9_-]+$/i.test(o.titleId as string)))) {
        ops.push({ type: 'wearTitle', titleId: o.titleId as string | null });
      } else if (o?.type === 'upsertTimelineEvent' && s(p.id, 80) && s(p.title, 200) && isDay(p.date)) {
        ops.push(o as ReplayBatch['ops'][number]);
      } else if (o?.type === 'editRosterText' && (o.targetKind === 'skill' || o.targetKind === 'enemy') && line(o.id, 80)) {
        // The player's own words for a row, approved on a card: name and description only, never scores.
        const text = (o.text ?? {}) as Record<string, unknown>;
        const own = {
          ...(line(text.name, 120) ? { name: text.name.trim() } : {}),
          ...(line(text.description, 2000) ? { description: text.description.trim() } : {}),
        };
        if (Object.keys(own).length) ops.push({ type: 'editRosterText', targetKind: o.targetKind, id: o.id, text: own });
      } else if (o?.type === 'updateSkillInfo' && line(o.skillId, 80)) {
        const patch = sanitizeSkillInfo(p);
        if (patch) ops.push({ type: 'updateSkillInfo', skillId: o.skillId, patch });
      } else if (o?.type === 'updateEnemyInfo' && line(o.enemyId, 80)) {
        const patch = sanitizeEnemyInfo(p);
        if (patch) ops.push({ type: 'updateEnemyInfo', enemyId: o.enemyId, patch });
      } else if (o?.type === 'setScores') {
        const scores = sanitizeScores(o);
        if (scores) ops.push(scores);
      } else if (o?.type === 'updateQuest' && s(o.questId, 80)) {
        const patch: Partial<Omit<import('./types').Quest, 'id'>> = {};
        // XP size per quest tier (CS-67): small for admin, larger for health and progress.
        if (Number.isInteger(p.xpReward) && (p.xpReward as number) >= 0 && (p.xpReward as number) <= 500) patch.xpReward = p.xpReward as number;
        if (s(p.title, 200)) patch.title = p.title as string;
        if (s(p.why, 300)) patch.why = p.why as string;
        if (s(p.nextStep, 300)) patch.nextStep = p.nextStep as string;
        if (s(p.doneWhen, 300)) patch.doneWhen = p.doneWhen as string;
        if (isHarness(p.owner)) patch.owner = p.owner;
        const links = sanitizeQuestLinks(p.links);
        if (links) patch.links = links;
        if (isDay(p.dueDate)) patch.dueDate = p.dueDate;
        if (s(p.notes, 4000) && (p.notes as string).trim()) patch.notes = p.notes as string;
        if (isTime(p.dueTime)) patch.dueTime = p.dueTime;
        const byWeekday = sanitizeDueTimeByWeekday(p.dueTimeByWeekday);
        if (byWeekday) patch.dueTimeByWeekday = byWeekday;
        // Re-schedule a recurring quest (absolute rule + next due date, so replays are idempotent).
        const recurrence = sanitizeRecurrence(p.recurrence);
        if (recurrence) patch.recurrence = recurrence;
        if (recurrence && isDay(p.nextDue)) patch.nextDue = p.nextDue;
        if (Object.keys(patch).length) ops.push({ type: 'updateQuest', questId: o.questId as string, patch });
      }
      else if (o?.type === 'importQuests' && isBatch(o.batch) && Array.isArray(o.quests)) {
        const quests = o.quests.map(sanitizeQuestInput).filter((q): q is NewQuestInput => q !== null).slice(0, 500);
        if (quests.length) ops.push({ type: 'importQuests', batch: o.batch, quests });
      } else if (o?.type === 'mergeQuests' && s(o.targetId, 80) && Array.isArray(o.sourceIds)) {
        const sourceIds = o.sourceIds.filter((x): x is string => !!s(x, 80)).slice(0, 20);
        if (sourceIds.length) ops.push({ type: 'mergeQuests', targetId: o.targetId as string, sourceIds });
      } else if (o?.type === 'removeQuest' && s(o.questId, 80)) {
        ops.push({ type: 'removeQuest', questId: o.questId as string });
      } else if (o?.type === 'removeTimelineEvent' && s(o.eventId, 120) && IMPORT_ORPHAN_ID.test(o.eventId as string)) {
        ops.push({ type: 'removeTimelineEvent', eventId: o.eventId as string });
      } else if (o?.type === 'removeLifePeriod' && s(o.periodId, 120) && IMPORT_ORPHAN_ID.test(o.periodId as string)) {
        ops.push({ type: 'removeLifePeriod', periodId: o.periodId as string });
      } else if (o?.type === 'removeJournalEntry' && s(o.entryId, 120) && IMPORT_ORPHAN_ID.test(o.entryId as string)) {
        ops.push({ type: 'removeJournalEntry', entryId: o.entryId as string });
      } else if (
        o?.type === 'grantXp' && line(o.awardId, 80) && /^[a-z0-9_-]+$/i.test(o.awardId as string) && isDay(o.date) &&
        Number.isInteger(o.amount) && (o.amount as number) > 0 && (o.amount as number) <= 500 && line(o.reason, 200)
      ) {
        ops.push({ type: 'grantXp', awardId: o.awardId as string, date: o.date as string, amount: o.amount as number, reason: (o.reason as string).trim() });
      } else if (o?.type === 'upsertAlly') {
        const ally = sanitizeReplayAlly(o.ally);
        if (ally) ops.push({ type: 'upsertAlly', ally });
      } else if (o?.type === 'addSkill' || o?.type === 'addEnemy') {
        const add = sanitizeUnscoredAdd(o);
        if (add) ops.push(add);
      } else if (o?.type === 'upsertMinion') {
        // CS-564: a minion under an existing enemy, words only. Replays by id, so it lands once.
        const m = (o.minion ?? {}) as Record<string, unknown>;
        if (line(o.enemyId, 80) && s(m.id, 80) && /^minion-[a-z0-9-]+$/.test(m.id as string) && line(m.name, 120)) {
          ops.push({ type: 'upsertMinion', enemyId: o.enemyId, minion: { id: m.id as string, name: (m.name as string).trim(), ...(m.sensitive === true ? { sensitive: true } : {}) } });
        }
      } else if (o?.type === 'upsertAchievement') {
        const achievement = sanitizeReplayAchievement(o.achievement);
        if (achievement) ops.push({ type: 'upsertAchievement', achievement });
      } else if (o?.type === 'pinHeaderAlly' && line(o.name, 80)) {
        const f = (o.fallback ?? null) as Record<string, unknown> | null;
        const fallback =
          f && s(f.id, 80) && /^ally-[a-z0-9-]+$/.test(f.id as string) && (f.kind === 'familiar' || f.kind === 'ally') &&
          s(f.artKey, 60) && /^[A-Za-z0-9_-]+$/.test(f.artKey as string) && s(f.description, 300)
            ? { id: f.id as string, kind: f.kind as 'familiar' | 'ally', artKey: f.artKey as string, description: f.description as string }
            : undefined;
        ops.push({ type: 'pinHeaderAlly', name: (o.name as string).trim(), ...(fallback ? { fallback } : {}) });
      } else if (o?.type === 'setWorkoutPlan') {
        const patch = sanitizeWorkoutPlanPatch(o.patch);
        if (patch) ops.push({ type: 'setWorkoutPlan', patch });
      } else if (o?.type === 'upsertActivityMenu') {
        const menu = sanitizeActivityMenu(o.menu);
        if (menu) ops.push({ type: 'upsertActivityMenu', menu });
      } else if (o?.type === 'saveWorkout') {
        const session = sanitizeWorkoutSession(o.session);
        if (session) ops.push({ type: 'saveWorkout', session });
      } else if (
        o?.type === 'setModeSpan' &&
        Number.isFinite(o.fromMs) && Number.isFinite(o.toMs) &&
        (o.toMs as number) > (o.fromMs as number) && (o.toMs as number) - (o.fromMs as number) <= 86_400_000 &&
        validModeLabel(o.mode)
      ) {
        // Idempotent: the span simply reads as this mode, however often it is applied.
        ops.push({ type: 'setModeSpan', fromMs: o.fromMs as number, toMs: o.toMs as number, mode: o.mode as ModeId });
      } else if (o?.type === 'setQuestOutcome' && s(o.questId, 80) && isDay(o.dateIso) && (o.outcome === 'on_time' || o.outcome === 'late')) {
        ops.push({ type: 'setQuestOutcome', questId: o.questId as string, dateIso: o.dateIso as string, outcome: o.outcome });
      } else if (o?.type === 'backfillQuestHistory' && s(o.questId, 80) && Array.isArray(o.dates)) {
        const dates = [...new Set(o.dates.filter(isDay))].sort().slice(0, 5000);
        const outcome = o.outcome === 'late' || o.outcome === 'missed' ? o.outcome : 'on_time';
        if (dates.length) ops.push({ type: 'backfillQuestHistory', questId: o.questId as string, dates, outcome });
      } else if (o?.type === 'upsertJournalEntry' && o.entry && typeof o.entry === 'object') {
        const e = o.entry as Record<string, unknown>;
        const kind = e.kind === 'experience' || e.kind === 'combat-log' || e.kind === 'reflection' ? e.kind : undefined;
        if (
          line(e.id, 80) && /^[a-z0-9_-]+$/i.test(e.id) &&
          isDay(e.date) && kind && line(e.text, 12000)
        ) {
          ops.push({
            type: 'upsertJournalEntry',
            entry: {
              id: e.id,
              date: e.date,
              kind,
              text: e.text.trim(),
              ...(line(e.chapter, 120) ? { chapter: e.chapter.trim() } : {}),
            },
          });
        }
      }
    }
    const kept = withoutScoresFor(ops);
    if (kept.length) out.push({ id: r.id, label: typeof r.label === 'string' ? r.label.slice(0, 80) : r.id, ops: kept });
  }
  return out;
}

/**
 * Everything this browser has not applied yet, as ONE op list. Applying batches one at a time
 * in the same tick lets each start from the same stale sheet, so the last silently wins.
 */
export function collectUnapplied(
  replays: readonly ReplayBatch[],
  ops: readonly PendingOp[],
  doneReplays: ReadonlySet<string>,
  doneOps: ReadonlySet<string>,
): { ops: SheetOperation[]; replayIds: string[]; opIds: string[] } {
  const newBatches = replays.filter((b) => !doneReplays.has(b.id));
  const fresh = ops.filter((p) => !doneOps.has(p.id));
  return {
    ops: [...newBatches.flatMap((b) => b.ops as SheetOperation[]), ...fresh.map((p) => p.op as SheetOperation)],
    replayIds: newBatches.map((b) => b.id),
    opIds: fresh.map((p) => p.id),
  };
}
