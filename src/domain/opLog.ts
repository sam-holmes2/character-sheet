import { applySheetOperations, withOpContext, type ActionResult } from './actions';
import { mergePulledSheet, toSyncPayload } from './egress';
import { normalizeV2 } from './importV1';
import { LATER_KEYS } from './olderSync';
import type { SheetOperation, SheetV2 } from './types';

/**
 * CS-12 op-log sync, pure domain half. Every synced change is an OpRecord; a device's sheet
 * is the last checkpoint plus every known record not yet in it, replayed in one total
 * order. Same checkpoint + same records = same sheet on every device, whatever order the
 * records arrived in, and however many times they arrived.
 */

export type OpType = SheetOperation['type'];

/**
 * Which ops may leave the device. Like SHEET_EGRESS, every op type must be classified or
 * typecheck fails. `local` ops only touch local-only fields (mode history) and are never
 * written to an op shard.
 */
export const OP_EGRESS: { readonly [K in OpType]: 'sync' | 'local' } = {
  checkIn: 'sync',
  toggleQuestDone: 'sync', // normalised to setQuestDone before it is logged
  setQuestDone: 'sync',
  setQuestOutcome: 'sync',
  backfillQuestHistory: 'sync',
  addQuest: 'sync',
  importQuests: 'sync',
  removeImportBatch: 'sync',
  mergeQuests: 'sync',
  removeQuest: 'sync',
  restoreQuest: 'sync',
  updateQuest: 'sync',
  shiftQuestOccurrence: 'sync',
  toggleQuestReminder: 'sync',
  adjustSkillMastery: 'sync',
  updateSkillInfo: 'sync',
  updateEnemyInfo: 'sync',
  addSkill: 'sync',
  addEnemy: 'sync',
  editRosterText: 'sync',
  upsertMinion: 'sync',
  removeMinion: 'sync',
  removeRow: 'sync',
  editDetails: 'sync',
  setScores: 'sync',
  hitEnemy: 'sync',
  updateMainQuest: 'sync',
  updateHeaderConfig: 'sync',
  resetLevel: 'sync',
  setTitle: 'sync',
  upsertTitle: 'sync',
  wearTitle: 'sync',
  togglePin: 'sync',
  toggleSensitive: 'sync',
  markInboxStatus: 'sync',
  appendInboxEntry: 'sync',
  revert: 'sync',
  submitInboxOutline: 'sync',
  removeInboxEntry: 'sync',
  setFeaturedAchievement: 'sync',
  upsertAchievement: 'sync',
  upsertAlly: 'sync',
  removeAlly: 'sync',
  togglePinAlly: 'sync',
  pinHeaderAlly: 'sync',
  equipHeaderScene: 'sync',
  upsertInventoryItem: 'sync',
  removeInventoryItem: 'sync',
  reorderInventoryItem: 'sync',
  addJournalEntry: 'sync',
  upsertJournalEntry: 'sync',
  removeJournalEntry: 'sync',
  addTimelineEvent: 'sync',
  upsertActivityMenu: 'sync',
  removeActivityMenu: 'sync',
  logActivityChoice: 'sync',
  saveWorkout: 'sync',
  discardWorkout: 'sync',
  setWorkoutPlan: 'sync',
  startRest: 'sync',
  stopRest: 'sync',
  logRest: 'sync',
  logActivity: 'sync',
  upsertTimelineEvent: 'sync',
  removeTimelineEvent: 'sync',
  upsertLifePeriod: 'sync',
  removeLifePeriod: 'sync',
  setModeXp: 'sync',
  grantXp: 'sync',
  rollForwardQuests: 'sync',
  // Local-only: mode history never leaves the device (SHEET_EGRESS.modeLog = 'local').
  logMode: 'local',
  setModeSpan: 'local',
};

export function isSyncOp(op: SheetOperation): boolean {
  return OP_EGRESS[op.type] === 'sync';
}

export interface OpRecord {
  /** Globally unique: `${deviceId}:${seq}`. */
  id: string;
  deviceId: string;
  /** Per-device counter, strictly increasing. The checkpoint cursor counts these. */
  seq: number;
  /** ISO time the op was made; the replay order key and the op's "now". */
  at: string;
  /** Local calendar day the op was made on (actions default their date to it). */
  day: string;
  op: SheetOperation;
}

/** Per device: the highest seq already folded into a checkpoint. */
export type OpsCursor = Record<string, number>;

export interface Checkpoint {
  /** Sync payload only: local-only fields never appear in a checkpoint. */
  sheet: Partial<SheetV2>;
  opsCursor: OpsCursor;
  /** The parts added since v2.0.4 that its writer knew. An older version leaves this out, and those parts too. */
  knows?: readonly string[];
  /** Built on a copy v2.0.4 wrote, by a device that could not check it. One that can will put it right. */
  unchecked?: true;
  /**
   * The sheet as it was about two weeks before. A change made offline can arrive after later ones are already in `sheet`:
   * it is then replayed in its place from here, not on top. Versions up to v2.0.4 ignore this and leave it out.
   */
  base?: { sheet: Partial<SheetV2>; opsCursor: OpsCursor };
}

/** Records are kept from here on, so a late one can be put in its place. */
export const keptFrom = (cp: Checkpoint): OpsCursor => (cp.base ?? cp).opsCursor;

/** Every record between the older sheet and the shared one is here, so the older one can be used. */
export function holdsAllSince(cp: Checkpoint, records: Iterable<OpRecord>): boolean {
  if (!cp.base) return true;
  const ids = new Set([...records].map((r) => r.id));
  return Object.entries(cp.opsCursor).every(([device, seq]) => {
    for (let n = (cp.base!.opsCursor[device] ?? 0) + 1; n <= seq; n += 1) if (!ids.has(`${device}:${n}`)) return false;
    return true;
  });
}

/**
 * Rewrites an op into its idempotent logged form. Toggles depend on current state, so two
 * devices ticking the same occurrence offline would cancel out; the absolute form cannot.
 */
export function normaliseForLog(op: SheetOperation, sheet: SheetV2, day: string): SheetOperation {
  if (op.type === 'toggleQuestDone') {
    const date = op.dateIso ?? day;
    const quest = sheet.quests.find((q) => q.id === op.questId);
    const done = !(quest?.completedDates.includes(date) ?? false);
    return { type: 'setQuestDone', questId: op.questId, dateIso: date, done };
  }
  if (op.type === 'togglePinAlly' && op.on === undefined) return { ...op, on: !sheet.allies.find((a) => a.id === op.allyId)?.pinnedToHeader };
  if ((op.type === 'togglePin' || op.type === 'toggleSensitive') && op.on === undefined) {
    const rows: readonly { id: string; pinned?: boolean; sensitive?: boolean }[] =
      op.targetKind === 'quest' ? sheet.quests : op.targetKind === 'skill' ? sheet.skills : sheet.enemies;
    return { ...op, on: !rows.find((r) => r.id === op.id)?.[op.type === 'togglePin' ? 'pinned' : 'sensitive'] };
  }
  if (op.type === 'updateQuest') {
    // Emptying a field that was never set says nothing, and an older app would keep it as an empty date that is always due.
    const quest = sheet.quests.find((q) => q.id === op.questId);
    const patch = Object.fromEntries(Object.entries(op.patch).filter(([k, v]) => v !== undefined || !quest || quest[k as keyof typeof quest] !== undefined));
    return { ...op, patch };
  }
  return op;
}

export function makeRecord(
  deviceId: string,
  seq: number,
  op: SheetOperation,
  sheet: SheetV2,
  at: string,
  day: string,
): OpRecord {
  if (!isSyncOp(op)) throw new Error(`Op ${op.type} is local-only and cannot be logged`);
  return { id: `${deviceId}:${seq}`, deviceId, seq, at, day, op: normaliseForLog(op, sheet, day) };
}

/** Applies one record deterministically: ids and "now" come from the record itself. */
export function applyRecord(sheet: SheetV2, rec: OpRecord): ActionResult {
  const op = rec.op;
  const ops = op.type !== 'revert' ? [op] : op.copyOnly ? [] : [op.change ?? op];
  return withOpContext(rec.id, rec.at, () => applySheetOperations(sheet, ops, rec.day));
}

/** The one total order every device agrees on. */
export function compareRecords(a: OpRecord, b: OpRecord): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.deviceId !== b.deviceId) return a.deviceId < b.deviceId ? -1 : 1;
  return a.seq - b.seq;
}

/**
 * Records not yet in the checkpoint, deduped by id, in replay order. Per device only the
 * gap-free run after the cursor counts: a record after a missing seq waits for the gap to
 * fill, so a cursor can never skip past an op it has not folded in.
 */
export function pendingRecords(records: Iterable<OpRecord>, cursor: OpsCursor): OpRecord[] {
  const byDevice = new Map<string, Map<number, OpRecord>>();
  for (const rec of records) {
    if (rec.id !== `${rec.deviceId}:${rec.seq}`) continue; // malformed: id must name device and seq
    if (rec.seq <= (cursor[rec.deviceId] ?? 0)) continue;
    const seqs = byDevice.get(rec.deviceId) ?? new Map<number, OpRecord>();
    if (!seqs.has(rec.seq)) seqs.set(rec.seq, rec);
    byDevice.set(rec.deviceId, seqs);
  }
  const out: OpRecord[] = [];
  for (const [deviceId, seqs] of byDevice) {
    for (let seq = (cursor[deviceId] ?? 0) + 1; seqs.has(seq); seq += 1) out.push(seqs.get(seq)!);
  }
  return out.sort(compareRecords);
}

export interface Materialised {
  /** The device's sheet: synced fields from the log, local-only fields from `local`. */
  sheet: SheetV2;
  /** Cursor covering every record folded in, for the next checkpoint. */
  opsCursor: OpsCursor;
  applied: number;
}

/**
 * Checkpoint + records -> sheet. Pure and order-independent in its inputs, so devices
 * converge once they hold the same checkpoint and records.
 */
export function materialise(
  checkpoint: Checkpoint,
  records: Iterable<OpRecord>,
  local: SheetV2 | null,
): Materialised {
  const all = [...records];
  const fresh = pendingRecords(all, checkpoint.opsCursor);
  const isNew = new Set(fresh.map((r) => r.id));
  // Made before something already in the shared sheet: replay them together, in order, from the older one.
  const late = fresh.length > 0 && !!checkpoint.base && holdsAllSince(checkpoint, all)
    && pendingRecords(all, checkpoint.base.opsCursor).some((r) => !isNew.has(r.id) && compareRecords(r, fresh[0]) > 0);
  const from = late ? checkpoint.base! : checkpoint;
  let sheet = mergePulledSheet(normalizeV2(structuredClone(from.sheet) as Record<string, unknown>), local);
  const opsCursor: OpsCursor = { ...checkpoint.opsCursor };
  const pending = late ? pendingRecords(all, from.opsCursor) : fresh;
  for (const rec of pending) {
    sheet = applyRecord(sheet, rec).sheet;
    opsCursor[rec.deviceId] = Math.max(opsCursor[rec.deviceId] ?? 0, rec.seq);
  }
  return { sheet, opsCursor, applied: fresh.length };
}

const KEEP_MS = 14 * 86_400_000;
const KEEP_RECORDS = 1500;

/** The older sheet to share next to `cp`: `was`, brought up to two weeks before `now`. */
export function nextBase(was: Checkpoint, records: Iterable<OpRecord>, now: string): Checkpoint['base'] {
  const from = was.base ?? { sheet: was.sheet, opsCursor: was.opsCursor };
  const kept = pendingRecords(records, from.opsCursor);
  const old = new Date(Date.parse(now) - KEEP_MS).toISOString();
  const crowded = kept.length > KEEP_RECORDS ? kept[kept.length - KEEP_RECORDS].at : '';
  const cutoff = crowded > old ? crowded : old;
  const stopped = new Set<string>();
  const settled = [...kept].sort((a, b) => a.seq - b.seq).filter((r) => {
    if (r.at >= cutoff) stopped.add(r.deviceId);
    return !stopped.has(r.deviceId);
  });
  if (settled.length === 0) return from;
  const m = materialise({ sheet: from.sheet, opsCursor: from.opsCursor }, settled, null);
  return { sheet: toSyncPayload(m.sheet), opsCursor: m.opsCursor };
}

export function toCheckpoint(m: Materialised): Checkpoint {
  return { sheet: toSyncPayload(m.sheet), opsCursor: m.opsCursor, knows: LATER_KEYS };
}
