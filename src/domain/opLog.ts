import { applySheetOperations, withOpContext, type ActionResult } from './actions';
import { mergePulledSheet, toSyncPayload } from './egress';
import { normalizeV2 } from './importV1';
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
  return withOpContext(rec.id, rec.at, () => applySheetOperations(sheet, [rec.op], rec.day));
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
  const base = mergePulledSheet(normalizeV2(structuredClone(checkpoint.sheet) as Record<string, unknown>), local);
  let sheet = base;
  const opsCursor: OpsCursor = { ...checkpoint.opsCursor };
  const pending = pendingRecords(records, checkpoint.opsCursor);
  for (const rec of pending) {
    sheet = applyRecord(sheet, rec).sheet;
    opsCursor[rec.deviceId] = Math.max(opsCursor[rec.deviceId] ?? 0, rec.seq);
  }
  return { sheet, opsCursor, applied: pending.length };
}

export function toCheckpoint(m: Materialised): Checkpoint {
  return { sheet: toSyncPayload(m.sheet), opsCursor: m.opsCursor };
}
