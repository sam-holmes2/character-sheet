import {
  OP_EGRESS,
  applyRecord,
  makeRecord,
  materialise,
  toCheckpoint,
  type Checkpoint,
  type OpRecord,
  type OpType,
} from '../domain/opLog';
import { applySheetOperations, type ActionResult } from '../domain/actions';
import { SYNC_KEYS, toSyncPayload } from '../domain/egress';
import {
  BAD,
  SHAPES,
  bool,
  day,
  dict,
  id,
  instant,
  list,
  looseDate,
  missingSheetPart,
  need,
  num,
  obj,
  oneOf,
  opt,
  parseSheetField,
  partial,
  restKind,
  str,
  whole,
  type Parse,
  type Shape,
} from '../domain/importV1';
import {
  sanitizeQuestLinks,
  type DetailsPatch,
  type EnemyInfoPatch,
  type EnemyScore,
  type NewEnemyInput,
  type NewQuestInput,
  type NewSkillInput,
  type OutlineNode,
  type Quest,
  type SheetOperation,
  type SheetV2,
  type SkillInfoPatch,
  type SkillScore,
} from '../domain/types';

/**
 * CS-12 op-log sync, I/O half. Drive layout (drive.file scope, app folder "Character Sheet"):
 *   ops/<deviceId>/<yyyy-mm>.jsonl   one enveloped OpRecord per line, written only by that device
 *   character-sheet-v2.json          enveloped Checkpoint (sync payload + per-device ops cursor)
 * Shards have one writer each, so pushes never conflict; the checkpoint is written only with
 * an etag precondition, so a lost race just skips compaction until the next sync.
 */

// ---------------------------------------------------------------- envelope

/** Every new Drive file is wrapped, so encryption can be switched on later without a migration. */
export interface Envelope<T> {
  v: 1;
  enc: 'none';
  payload: T;
}

export function wrap<T>(payload: T): Envelope<T> {
  return { v: 1, enc: 'none', payload };
}

/** Parses an envelope at the boundary; anything else is refused rather than guessed at. */
export function unwrap(text: string): unknown {
  const parsed = JSON.parse(text) as Partial<Envelope<unknown>>;
  if (parsed?.v !== 1 || parsed.enc !== 'none' || !('payload' in parsed)) {
    throw new Error('Unsupported Drive envelope');
  }
  return parsed.payload;
}

// ---------------------------------------------------------------- op schema (CS-134)

type Op<K extends OpType> = Extract<SheetOperation, { type: K }>;
type SyncOpType = Exclude<OpType, 'logMode' | 'setModeSpan'>;

const orNull = (p: Parse): Parse => (v, strict) => (v === null ? null : p(v, strict));
const { id: _questId, ...questFields } = SHAPES.quest;
const questPatch = obj(partial<Omit<Quest, 'id'>>(questFields));
const newQuest = obj<NewQuestInput>({
  ...partial<Omit<Quest, 'id'>>(questFields),
  id: opt(str),
  kind: need(SHAPES.quest.kind.parse),
  title: need(str),
});
const { description, motto, benefits, dangers } = SHAPES.skill;
const { desc, counter } = SHAPES.enemy;
const { featured: _featured, ...achievementFields } = SHAPES.achievement;
const rosterKind = oneOf(['skill', 'enemy']);
const pinKind = oneOf(['quest', 'skill', 'enemy']);

type RowsWithId = { [K in keyof SheetV2]-?: NonNullable<SheetV2[K]> extends { id: string }[] ? K : never }[keyof SheetV2];
/** Sheet lists a revert may patch row by row. */
const ID_LISTS: Readonly<Record<RowsWithId, true>> = {
  earnedTitles: true,
  skills: true,
  enemies: true,
  quests: true,
  calendarEvents: true,
  inbox: true,
  rawLog: true,
  xpLog: true,
  achievements: true,
  allies: true,
  inventory: true,
  activityMenus: true,
  workoutLog: true,
};

/**
 * A revert writes straight into the sheet, so its values must fit the field they restore. Rows are
 * repaired like an import: an undo of an old, slightly odd row must not hold up its device.
 */
const revertPatch: Parse = (v, strict) => {
  const patch = obj<{ key: string }>({ key: need(id) })(v, strict);
  if (patch === BAD) return BAD;
  const p = patch as { key: string; set?: unknown; upsert?: unknown; remove?: unknown };
  if (!(SYNC_KEYS as string[]).includes(p.key)) return p; // applyRevert ignores it
  if ('set' in p) {
    const set = parseSheetField(p.key, p.set);
    return set === BAD ? BAD : { ...p, set };
  }
  if (!Object.hasOwn(ID_LISTS, p.key)) return BAD;
  const row: Parse = (value) => {
    if (obj<{ id: string }>({ id: need(id) })(value, true) === BAD) return BAD;
    const cleaned = parseSheetField(p.key, [value]);
    return Array.isArray(cleaned) && cleaned.length === 1 ? cleaned[0] : BAD;
  };
  return obj<{ upsert: unknown[]; remove: string[] }>({
    upsert: need(list(obj<{ index: number; value: object }>({ index: need(whole(0, Number.MAX_SAFE_INTEGER)), value: need(row) }))),
    remove: need(list(str)),
  })(p, strict);
};

/** What each synced op must carry. A new op, or a new field on one, fails typecheck until it is listed. */
const OP_SHAPES: { readonly [K in SyncOpType]: Shape<Omit<Op<K>, 'type'>> } = {
  checkIn: { patch: need(obj(SHAPES.measures)), note: opt(str), dateIso: opt(day) },
  toggleQuestDone: { questId: need(id), dateIso: opt(day) },
  setQuestDone: { questId: need(id), dateIso: opt(day), done: need(bool) },
  appendInboxEntry: { text: need(str), parentId: opt(str) },
  revert: { patches: need(list(revertPatch)) },
  submitInboxOutline: {
    nodes: need(list(obj<OutlineNode>({ id: need(id), text: need(str), depth: need(num) }))),
    atIso: opt(instant),
  },
  setQuestOutcome: {
    questId: need(id),
    dateIso: opt(day),
    outcome: need((v, strict) => (v === 'clear' ? v : SHAPES.outcome(v, strict))),
  },
  backfillQuestHistory: { questId: need(id), dates: need(list(day)), outcome: opt(SHAPES.outcome) },
  addQuest: { quest: need(newQuest) },
  importQuests: { batch: need(str), quests: need(list(newQuest)) },
  removeImportBatch: { batch: need(str) },
  mergeQuests: { targetId: need(id), sourceIds: need(list(id)) },
  removeQuest: { questId: need(id) },
  updateQuest: { questId: need(id), patch: need(questPatch) },
  shiftQuestOccurrence: {
    questId: need(id),
    fromDateIso: need(day),
    toDateIso: need((v, strict) => (v === 'skip' ? v : day(v, strict))),
  },
  toggleQuestReminder: { questId: need(id), enabled: need(bool) },
  adjustSkillMastery: { skillId: need(id), mastery: need(num) },
  updateSkillInfo: { skillId: need(id), patch: need(obj<SkillInfoPatch>(partial({ description, motto, benefits, dangers }))) },
  updateEnemyInfo: { enemyId: need(id), patch: need(obj<EnemyInfoPatch>(partial({ desc, counter }))) },
  addSkill: {
    skill: need(obj<NewSkillInput & { unplaced?: true }>({ id: opt(str), classArtKey: opt(str), name: need(str), description: opt(str), unplaced: opt(oneOf([true])) })),
  },
  addEnemy: {
    enemy: need(obj<NewEnemyInput & { unplaced?: true }>({ id: opt(str), creatureKey: opt(str), artKey: opt(str), name: need(str), description: opt(str), unplaced: opt(oneOf([true])) })),
  },
  upsertMinion: { enemyId: need(id), minion: need(obj(SHAPES.minion)) },
  removeMinion: { enemyId: need(id), minionId: need(id) },
  removeRow: { targetKind: need(oneOf(['skill', 'enemy', 'achievement'])), id: need(id) },
  editDetails: {
    targetKind: need(oneOf(['ally', 'item', 'achievement', 'event', 'period'])),
    id: need(id),
    patch: need(obj<DetailsPatch>({ name: opt(str), description: opt(str), date: opt(looseDate) })),
  },
  editRosterText: { targetKind: need(rosterKind), id: need(id), text: need(obj(SHAPES.playerText)) },
  setScores: {
    skills: need(list(obj<SkillScore>({ skillId: need(id), mastery: opt(num), importance: opt(num) }))),
    enemies: need(list(obj<EnemyScore>({ enemyId: need(id), rank: need(whole(1, 5)) }))),
  },
  hitEnemy: { enemyId: need(id), deltaHp: need(num) },
  updateMainQuest: { patch: need(obj(partial(SHAPES.mainQuest))) },
  updateHeaderConfig: { patch: need(obj(partial(SHAPES.headerConfig))) },
  resetLevel: { date: need(day) },
  setTitle: { title: need(str) },
  upsertTitle: { title: need(obj(SHAPES.earnedTitle)) },
  wearTitle: { titleId: need(orNull(str)) },
  togglePin: { targetKind: need(pinKind), id: need(id) },
  toggleSensitive: { targetKind: need(pinKind), id: need(id) },
  markInboxStatus: { entryId: need(id), status: need(oneOf(['pending', 'triaged', 'chatted'])), resolutionNote: opt(str) },
  removeInboxEntry: { entryId: need(id) },
  setFeaturedAchievement: { achievementId: need(id) },
  upsertAchievement: { achievement: need(obj<Op<'upsertAchievement'>['achievement']>(achievementFields)) },
  upsertAlly: { ally: need(obj<Op<'upsertAlly'>['ally']>({ ...SHAPES.ally, id: opt(str) })) },
  removeAlly: { allyId: need(id) },
  togglePinAlly: { allyId: need(id) },
  pinHeaderAlly: {
    name: need(str),
    fallback: opt(
      obj<NonNullable<Op<'pinHeaderAlly'>['fallback']>>({
        id: need(id),
        kind: need(oneOf(['familiar', 'ally'])),
        artKey: need(str),
        description: need(str),
      }),
    ),
  },
  equipHeaderScene: { allyId: need(orNull(id)) },
  upsertInventoryItem: { item: need(obj<Op<'upsertInventoryItem'>['item']>({ ...SHAPES.inventoryItem, id: opt(str) })) },
  removeInventoryItem: { itemId: need(id) },
  reorderInventoryItem: { itemId: need(id), direction: need(oneOf(['up', 'down'])) },
  addJournalEntry: { entry: need(obj<Op<'addJournalEntry'>['entry']>({ ...SHAPES.journalEntry, id: opt(str) })) },
  upsertJournalEntry: { entry: need(obj(SHAPES.journalEntry)) },
  removeJournalEntry: { entryId: need(id) },
  addTimelineEvent: { event: need(obj<Op<'addTimelineEvent'>['event']>({ ...SHAPES.timelineEvent, id: opt(str) })) },
  upsertActivityMenu: { menu: need(obj(SHAPES.activityMenu)) },
  removeActivityMenu: { menuId: need(id) },
  logActivityChoice: { windowId: need(id), activityTitle: need(str), dateIso: opt(day) },
  setModeXp: { dateIso: need(day), total: need(num) },
  grantXp: { awardId: need(id), date: need(day), amount: need(num), reason: need(str) },
  rollForwardQuests: { todayIso: need(day) },
  saveWorkout: { session: need(obj(SHAPES.workoutSession)) },
  discardWorkout: { sessionId: need(id) },
  setWorkoutPlan: { patch: need(obj(SHAPES.workoutPlan)) },
  startRest: { kind: need(restKind), at: need(instant) },
  stopRest: { at: need(instant) },
  logRest: { kind: need(restKind), date: need(day), minutes: need(num) },
  logActivity: { title: need(str), date: need(day), minutes: opt(num) },
  upsertTimelineEvent: { event: need(obj(SHAPES.timelineEvent)) },
  removeTimelineEvent: { eventId: need(id) },
  upsertLifePeriod: { period: need(obj(SHAPES.lifePeriod)) },
  removeLifePeriod: { periodId: need(id) },
};

const parseOp: Parse = (raw) => {
  const type = (raw as { type?: unknown } | null)?.type;
  if (typeof type !== 'string' || !Object.hasOwn(OP_SHAPES, type)) return BAD;
  const op = obj(OP_SHAPES[type as SyncOpType] as Shape<object>)(raw, true);
  if (op !== BAD && type === 'updateQuest') delete (op as { patch: { id?: unknown } }).patch.id; // a patch never renames
  return op;
};

/** It keys the per-device cursor and names a Drive folder, so it is never `__proto__` or a path. */
const deviceKey: Parse = (v) => (typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !(v in {}) ? v : BAD);

const parseOpRecord = obj<OpRecord>({
  id: need(id),
  deviceId: need(deviceKey),
  seq: need(whole(1, Number.MAX_SAFE_INTEGER)),
  at: need((v, strict) => (/^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? instant(v, strict) : BAD)),
  day: need(day),
  op: need(parseOp),
});

/** A record another device wrote, or null. Nothing half-valid reaches replay, where it could throw or corrupt the sheet. */
function parseRecord(raw: unknown): OpRecord | null {
  const parsed = parseOpRecord(raw, true);
  if (parsed === BAD) return null;
  const rec = parsed as OpRecord;
  return rec.id === `${rec.deviceId}:${rec.seq}` ? rec : null;
}

/** Drive's shared checkpoint. A bad one throws, so sync reports it and this device keeps its sheet. */
function parseCheckpoint(raw: unknown): Checkpoint {
  const cp = raw as Partial<Checkpoint> | null;
  const sheet = cp?.sheet;
  if (!sheet || typeof sheet !== 'object') throw new Error('Drive checkpoint refused: it has no sheet');
  const missing = missingSheetPart(sheet as Record<string, unknown>);
  if (missing) throw new Error(`Drive checkpoint refused: ${missing}`);
  const cursor = dict(whole(0, Number.MAX_SAFE_INTEGER))(cp.opsCursor ?? {}, true);
  if (cursor === BAD) throw new Error('Drive checkpoint refused: its ops cursor is malformed');
  return { sheet, opsCursor: cursor as Checkpoint['opsCursor'] };
}

function withSafeLinks<T>(quest: T): T {
  const raw = (quest as { links?: unknown } | null)?.links;
  if (raw === undefined || (Array.isArray(raw) && raw.length === 0)) return quest;
  const { links: _links, ...rest } = quest as T & { links?: unknown };
  const safe = sanitizeQuestLinks(raw);
  return (safe ? { ...rest, links: safe } : rest) as T;
}

/** This device's own ops are never refused, but unsafe links go before one is applied or logged. */
function withSafeOpLinks(op: SheetOperation): SheetOperation {
  switch (op.type) {
    case 'addQuest':
      return { ...op, quest: withSafeLinks(op.quest) };
    case 'importQuests':
      return { ...op, quests: op.quests.map(withSafeLinks) };
    case 'updateQuest':
      return { ...op, patch: withSafeLinks(op.patch) };
    case 'revert':
      return {
        ...op,
        patches: op.patches.map((p) => {
          if (p.key !== 'quests') return p;
          if ('set' in p) return Array.isArray(p.set) ? { ...p, set: p.set.map(withSafeLinks) } : p;
          return { ...p, upsert: p.upsert.map((u) => ({ ...u, value: withSafeLinks(u.value) })) };
        }),
      };
    default:
      return op;
  }
}

/** State saved by an older build may hold records pulled before they were checked. */
function cleanStored(state: OpSyncState): OpSyncState {
  const own = (rec: OpRecord): OpRecord => ({ ...rec, op: withSafeOpLinks(rec.op) });
  return {
    ...state,
    outbox: state.outbox.map(own),
    known: state.known.flatMap((rec) => (rec.deviceId === state.deviceId ? own(rec) : (parseRecord(rec) ?? []))),
  };
}

/** Shard text -> records; bad or local-only lines are dropped, never applied. */
export function parseShard(text: string): OpRecord[] {
  const out: OpRecord[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = parseRecord(unwrap(line));
      if (rec) out.push(rec);
    } catch {
      // skip a torn or foreign line
    }
  }
  return out;
}

export function shardName(rec: OpRecord): string {
  return `ops/${rec.deviceId}/${rec.at.slice(0, 7)}.jsonl`;
}

/** The last line of defence before a record leaves the device. */
export function serialiseForShard(rec: OpRecord): string {
  if (OP_EGRESS[rec.op.type] !== 'sync') throw new Error(`Refusing to push local-only op ${rec.op.type}`);
  return JSON.stringify(wrap(rec));
}

// ---------------------------------------------------------------- transport

export interface ShardInfo {
  name: string;
  /** Opaque, increasing per change (Drive: modifiedTime). */
  modified: string;
}

export interface DriveOpTransport {
  listShards(changedAfter: string | null): Promise<ShardInfo[]>;
  readShard(name: string): Promise<string | null>;
  appendShard(name: string, lines: string[]): Promise<void>;
  readCheckpoint(): Promise<{ text: string; etag: string } | null>;
  /** Writes only if the stored etag still matches (null = file must not exist yet). */
  writeCheckpoint(text: string, ifMatch: string | null): Promise<boolean>;
}

/** In-memory Drive for tests and offline dev. Never touches the network. */
export class MemoryDriveOpTransport implements DriveOpTransport {
  readonly files = new Map<string, { text: string; modified: string }>();
  private clock = 0;
  private checkpoint: { text: string; etag: string } | null = null;

  private tick(): string {
    this.clock += 1;
    return String(this.clock).padStart(12, '0');
  }

  async listShards(changedAfter: string | null): Promise<ShardInfo[]> {
    return [...this.files.entries()]
      .filter(([, f]) => changedAfter === null || f.modified > changedAfter)
      .map(([name, f]) => ({ name, modified: f.modified }));
  }

  async readShard(name: string): Promise<string | null> {
    return this.files.get(name)?.text ?? null;
  }

  async appendShard(name: string, lines: string[]): Promise<void> {
    const prev = this.files.get(name)?.text ?? '';
    this.files.set(name, { text: prev + lines.map((l) => `${l}\n`).join(''), modified: this.tick() });
  }

  async readCheckpoint(): Promise<{ text: string; etag: string } | null> {
    return this.checkpoint ? { ...this.checkpoint } : null;
  }

  async writeCheckpoint(text: string, ifMatch: string | null): Promise<boolean> {
    if ((this.checkpoint?.etag ?? null) !== ifMatch) return false;
    this.checkpoint = { text, etag: this.tick() };
    return true;
  }

  /** Everything this "Drive" holds, for egress assertions in tests. */
  dump(): string {
    return [...this.files.values()].map((f) => f.text).join('') + (this.checkpoint?.text ?? '');
  }
}

// ---------------------------------------------------------------- local store

export interface OpSyncState {
  deviceId: string;
  /** Last seq this device issued. */
  seq: number;
  /** Made here, not yet confirmed in Drive. */
  outbox: OpRecord[];
  /** Every record known here that the cached checkpoint does not yet include. */
  known: OpRecord[];
  checkpoint: Checkpoint;
  checkpointEtag: string | null;
  /** Shard listing cursor. */
  pulledAfter: string | null;
  /** Set by rebase (Import / Reset): the next sync overwrites Drive's checkpoint with ours. */
  forceCheckpoint?: boolean;
}

export interface OpSyncStore {
  load(): Promise<OpSyncState | null>;
  save(state: OpSyncState): Promise<void>;
}

export function newDeviceId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `d${rand.replace(/-/g, '').slice(0, 12)}`;
}

export function freshState(baseline: SheetV2, deviceId: string = newDeviceId()): OpSyncState {
  return {
    deviceId,
    seq: 0,
    outbox: [],
    known: [],
    checkpoint: { sheet: toSyncPayload(baseline), opsCursor: {} },
    checkpointEtag: null,
    pulledAfter: null,
  };
}

export class MemoryOpSyncStore implements OpSyncStore {
  private state: OpSyncState | null = null;
  async load(): Promise<OpSyncState | null> {
    return this.state ? structuredClone(this.state) : null;
  }
  async save(state: OpSyncState): Promise<void> {
    this.state = structuredClone(state);
  }
}

/** Browser/phone outbox: survives restarts and offline spells. */
export class IndexedDbOpSyncStore implements OpSyncStore {
  private static readonly DB = 'cs-op-sync';
  private static readonly STORE = 'state';

  private open(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IndexedDbOpSyncStore.DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IndexedDbOpSyncStore.STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async load(): Promise<OpSyncState | null> {
    const db = await this.open();
    if (!db) return null;
    return new Promise((resolve, reject) => {
      const req = db.transaction(IndexedDbOpSyncStore.STORE).objectStore(IndexedDbOpSyncStore.STORE).get('v1');
      req.onsuccess = () => resolve((req.result as OpSyncState | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async save(state: OpSyncState): Promise<void> {
    const db = await this.open();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IndexedDbOpSyncStore.STORE, 'readwrite');
      tx.objectStore(IndexedDbOpSyncStore.STORE).put(state, 'v1');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

// ---------------------------------------------------------------- engine

export type SyncStatus = 'synced' | 'saved-locally';

export interface SyncResult {
  sheet: SheetV2;
  status: SyncStatus;
  pushed: number;
  pulled: number;
  compacted: boolean;
  /** Why Drive could not be reached, when status is saved-locally because of an error. */
  error?: string;
}

export class OpSyncEngine {
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private state: OpSyncState,
    private readonly store: OpSyncStore,
    private readonly drive: DriveOpTransport,
  ) {}

  /**
   * `baseline` is this device's sheet before its first logged op. It seeds the checkpoint
   * only if Drive has none yet; otherwise Drive's checkpoint wins on first sync and this
   * device's ops replay on top of it.
   */
  static async open(store: OpSyncStore, drive: DriveOpTransport, baseline: SheetV2): Promise<OpSyncEngine> {
    const existing = await store.load();
    const state = existing ? cleanStored(existing) : freshState(baseline);
    if (!existing) await store.save(state);
    return new OpSyncEngine(state, store, drive);
  }

  get deviceId(): string {
    return this.state.deviceId;
  }

  get pendingPush(): number {
    return this.state.outbox.length;
  }

  /**
   * Applies an op to the device's sheet and, if it may sync, logs it. Synced ops run under
   * the record's deterministic context, so this device builds the same ids every other
   * device will build when it replays the record.
   */
  private applyOne(
    sheet: SheetV2,
    rawOp: SheetOperation,
    seq: number,
    at: string,
    day: string,
  ): { result: ActionResult; rec: OpRecord | null } {
    const op = withSafeOpLinks(rawOp);
    if (OP_EGRESS[op.type] !== 'sync') {
      return { result: applySheetOperations(sheet, [op], day), rec: null };
    }
    const rec = makeRecord(this.state.deviceId, seq, op, sheet, at, day);
    return { result: applyRecord(sheet, rec), rec };
  }

  record(sheet: SheetV2, op: SheetOperation, at: string, day: string): ActionResult {
    const { result, rec } = this.applyOne(sheet, op, this.state.seq + 1, at, day);
    if (rec) {
      this.state = {
        ...this.state,
        seq: rec.seq,
        outbox: [...this.state.outbox, rec],
        known: [...this.state.known, rec],
      };
      this.persist();
    }
    return result;
  }

  /** Several ops as one user action: one result, aggregated like applySheetOperations, persisted once. */
  recordAll(sheet: SheetV2, ops: readonly SheetOperation[], at: string, day: string): ActionResult {
    let current = sheet;
    let xpGained = 0;
    let leveledUp = false;
    const notices: string[] = [];
    let seq = this.state.seq;
    const added: OpRecord[] = [];
    for (const op of ops) {
      const { result: step, rec } = this.applyOne(current, op, seq + 1, at, day);
      if (rec) {
        seq = rec.seq;
        added.push(rec);
      }
      current = step.sheet;
      xpGained += step.xpGained;
      leveledUp = leveledUp || step.leveledUp;
      if (!notices.includes(step.notice)) notices.push(step.notice);
    }
    if (added.length > 0) {
      this.state = {
        ...this.state,
        seq,
        outbox: [...this.state.outbox, ...added],
        known: [...this.state.known, ...added],
      };
      this.persist();
    }
    return {
      sheet: current,
      undoSnapshot: sheet,
      xpGained,
      leveledUp,
      notice: notices.length > 0 ? notices.join(' · ') : 'No changes',
    };
  }

  /**
   * Import / Reset: the given sheet becomes a fresh checkpoint for every device. Records
   * already known are folded into its cursor (their effects are replaced, not replayed), and
   * unpushed local records are dropped. The UI warns before calling this.
   */
  rebase(sheet: SheetV2): void {
    const opsCursor = { ...this.state.checkpoint.opsCursor };
    for (const rec of this.state.known) opsCursor[rec.deviceId] = Math.max(opsCursor[rec.deviceId] ?? 0, rec.seq);
    opsCursor[this.state.deviceId] = Math.max(opsCursor[this.state.deviceId] ?? 0, this.state.seq);
    this.state = {
      ...this.state,
      outbox: [],
      known: [],
      checkpoint: { sheet: toSyncPayload(sheet), opsCursor },
      forceCheckpoint: true,
    };
    this.persist();
  }

  /**
   * This device takes Drive's shared sheet and forgets its own history. A new device id, because
   * dropped records would leave a gap in the old id's sequence and block everything after it.
   */
  joinShared(): void {
    this.state = freshState(this.state.checkpoint.sheet as SheetV2);
    this.persist();
  }

  /** Serialised writes, so a slow save can never land after a newer one. */
  private persist(): Promise<void> {
    const snapshot = this.state;
    this.saving = this.saving.then(() => this.store.save(snapshot)).catch(() => undefined);
    return this.saving;
  }

  /** Resolves once every queued local save has landed. */
  flush(): Promise<void> {
    return this.saving;
  }

  /** Push the outbox, pull other devices' shards, rebuild the sheet, then try to compact. */
  async sync(local: SheetV2): Promise<SyncResult> {
    let pushed = 0;
    let pulled = 0;
    let online = true;
    let error: string | undefined;
    const fail = (err: unknown) => {
      online = false;
      error = err instanceof Error ? err.message : String(err);
    };

    // 1. Push: group by shard, append, clear only what was written.
    try {
      const groups = new Map<string, OpRecord[]>();
      for (const rec of this.state.outbox) {
        const name = shardName(rec);
        groups.set(name, [...(groups.get(name) ?? []), rec]);
      }
      for (const [name, recs] of groups) {
        await this.drive.appendShard(name, recs.map(serialiseForShard));
        const done = new Set(recs.map((r) => r.id));
        this.state = { ...this.state, outbox: this.state.outbox.filter((r) => !done.has(r.id)) };
        pushed += recs.length;
        await this.persist();
      }
    } catch (err) {
      fail(err);
    }

    // 2. Pull: newer checkpoint first, then shards changed since the last pull.
    if (online) {
      try {
        let remote = await this.drive.readCheckpoint();
        if (this.state.forceCheckpoint) {
          // Import / Reset: our checkpoint replaces Drive's, whatever it holds.
          const ok = await this.drive.writeCheckpoint(JSON.stringify(wrap(this.state.checkpoint)), remote?.etag ?? null);
          if (ok) {
            remote = await this.drive.readCheckpoint();
            this.state = { ...this.state, checkpointEtag: remote?.etag ?? null, forceCheckpoint: false };
          }
        }
        if (this.state.forceCheckpoint) {
          // lost the race this time; retry next sync
        } else if (!remote) {
          // First device ever: its pre-op baseline becomes the shared checkpoint.
          if (await this.drive.writeCheckpoint(JSON.stringify(wrap(this.state.checkpoint)), null)) {
            this.state = { ...this.state, checkpointEtag: (await this.drive.readCheckpoint())?.etag ?? null };
          }
        } else if (remote.etag !== this.state.checkpointEtag) {
          this.adoptCheckpoint(parseCheckpoint(unwrap(remote.text)), remote.etag);
        }
        const shards = await this.drive.listShards(this.state.pulledAfter);
        const seen = new Set(this.state.known.map((r) => r.id));
        const fresh: OpRecord[] = [];
        let newest = this.state.pulledAfter;
        for (const shard of shards) {
          const text = await this.drive.readShard(shard.name);
          for (const rec of parseShard(text ?? '')) {
            if (seen.has(rec.id) || rec.seq <= (this.state.checkpoint.opsCursor[rec.deviceId] ?? 0)) continue;
            seen.add(rec.id);
            fresh.push(rec);
          }
          if (newest === null || shard.modified > newest) newest = shard.modified;
        }
        pulled = fresh.length;
        this.state = { ...this.state, known: [...this.state.known, ...fresh], pulledAfter: newest };
        await this.persist();
      } catch (err) {
        fail(err);
      }
    }

    // 3. Rebuild from checkpoint + every known record (works offline too).
    const built = materialise(this.state.checkpoint, this.state.known, local);

    // 4. Compact: only records already in Drive may be folded into the checkpoint.
    let compacted = false;
    if (online && this.state.outbox.length === 0 && built.applied > 0) {
      const next = toCheckpoint(built);
      try {
        const ok = await this.drive.writeCheckpoint(JSON.stringify(wrap(next)), this.state.checkpointEtag);
        if (ok) {
          const remote = await this.drive.readCheckpoint();
          this.adoptCheckpoint(next, remote?.etag ?? null);
          await this.persist();
          compacted = true;
        }
      } catch {
        // keep the records; compaction retries next sync
      }
    }

    return {
      sheet: built.sheet,
      status: online && this.state.outbox.length === 0 ? 'synced' : 'saved-locally',
      pushed,
      pulled,
      compacted,
      ...(error ? { error } : {}),
    };
  }

  /** True until this device has adopted or created Drive's shared checkpoint. */
  get neverSynced(): boolean {
    return this.state.checkpointEtag === null;
  }

  /** The sheet as this device should show it now, including edits made while a sync was running. */
  rebuild(local: SheetV2): SheetV2 {
    return materialise(this.state.checkpoint, this.state.known, local).sheet;
  }

  private adoptCheckpoint(cp: Checkpoint, etag: string | null): void {
    const cursor = cp.opsCursor ?? {};
    this.state = {
      ...this.state,
      checkpoint: { sheet: cp.sheet ?? {}, opsCursor: cursor },
      checkpointEtag: etag,
      known: this.state.known.filter((r) => r.seq > (cursor[r.deviceId] ?? 0)),
    };
  }
}
