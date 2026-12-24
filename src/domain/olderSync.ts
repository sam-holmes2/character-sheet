import { SYNC_KEYS } from './egress';
import { applyRevert, inverseOf, type RevertPatch } from './revert';
import type { OpType } from './opLog';
import type { SheetOperation, SheetV2 } from './types';

/**
 * Sharing a sheet with a device still on v2.0.4. That version refuses a change it does not know and then waits for it,
 * holding back everything later from the same device. So a newer change is logged inside a `revert` with the patches it
 * comes to: v2.0.4 applies those, and this version makes the change itself. v2.0.4 skips patches to parts of the sheet it has never heard of, and leaves those parts out when
 * it writes the shared copy, so every change to one is logged as patches too: the log alone can put them back.
 */
const V204_OPS: ReadonlySet<string> = new Set<OpType>([
  'checkIn', 'toggleQuestDone', 'setQuestDone', 'setQuestOutcome', 'backfillQuestHistory', 'addQuest', 'importQuests', 'removeImportBatch',
  'mergeQuests', 'removeQuest', 'updateQuest', 'shiftQuestOccurrence', 'toggleQuestReminder', 'adjustSkillMastery', 'updateSkillInfo',
  'updateEnemyInfo', 'addSkill', 'addEnemy', 'editRosterText', 'upsertMinion', 'removeMinion', 'removeRow', 'editDetails', 'setScores', 'hitEnemy',
  'updateMainQuest', 'updateHeaderConfig', 'resetLevel', 'setTitle', 'upsertTitle', 'wearTitle', 'togglePin', 'toggleSensitive', 'markInboxStatus',
  'appendInboxEntry', 'revert', 'submitInboxOutline', 'removeInboxEntry', 'setFeaturedAchievement', 'upsertAchievement', 'upsertAlly', 'removeAlly',
  'togglePinAlly', 'pinHeaderAlly', 'equipHeaderScene', 'upsertInventoryItem', 'removeInventoryItem', 'reorderInventoryItem', 'addJournalEntry',
  'upsertJournalEntry', 'removeJournalEntry', 'addTimelineEvent', 'upsertActivityMenu', 'removeActivityMenu', 'logActivityChoice', 'saveWorkout',
  'discardWorkout', 'setWorkoutPlan', 'startRest', 'stopRest', 'logRest', 'logActivity', 'upsertTimelineEvent', 'removeTimelineEvent',
  'upsertLifePeriod', 'removeLifePeriod', 'setModeXp', 'grantXp', 'rollForwardQuests',
]);
const V204_KEYS: ReadonlySet<string> = new Set<keyof SheetV2>([
  'version', 'name', 'title', 'level', 'xpTotal', 'xpToNext', 'levelResets', 'earnedTitles', 'wornTitleId', 'mainQuest', 'headerConfig',
  'lastCheckInAt', 'measureUpdatedAt', 'checkIn', 'checkInHistory', 'skills', 'enemies', 'quests', 'inbox', 'xpLog', 'achievements', 'titles', 'allies',
  'inventory', 'story', 'activityMenus', 'restLog', 'workoutLog', 'workoutPlan',
]);

/** Synced parts of the sheet added since v2.0.4. Each must be a list of rows with ids. */
export const LATER_KEYS: readonly string[] = (SYNC_KEYS as string[]).filter((k) => !V204_KEYS.has(k));

const v204Reads = (op: SheetOperation): boolean => V204_OPS.has(op.type) && !(op.type === 'removeRow' && op.targetKind === 'title');

type Rows = Record<string, unknown>;
type Row = { id: string } & Rows;
const rowsOf = (sheet: unknown, key: string): Row[] => {
  const rows = (sheet as Rows)[key];
  return Array.isArray(rows) ? (rows as Row[]) : [];
};

/** Row by row, never the whole list: two devices may each have added the first row. */
function laterPatches(before: SheetV2, after: SheetV2): RevertPatch[] {
  return LATER_KEYS.flatMap((key) => {
    const [was, now] = [rowsOf(before, key), rowsOf(after, key)];
    const old = new Map(was.map((r) => [r.id, JSON.stringify(r)]));
    const upsert = now.flatMap((value, index) => (old.get(value.id) === JSON.stringify(value) ? [] : [{ index, value }]));
    const kept = new Set(now.map((r) => r.id));
    const remove = was.filter((r) => !kept.has(r.id)).map((r) => r.id);
    return upsert.length || remove.length ? [{ key, upsert, remove }] : [];
  });
}

/** Marking something the way it already is. v2.0.4 does not read `on` and only flips, so it would undo the mark, and a private row would show. */
function repeatsMark(op: SheetOperation, sheet: SheetV2): boolean {
  if (op.type === 'togglePinAlly') return op.on === Boolean(sheet.allies.find((a) => a.id === op.allyId)?.pinnedToHeader);
  if (op.type !== 'togglePin' && op.type !== 'toggleSensitive') return false;
  const rows: readonly { id: string; pinned?: boolean; sensitive?: boolean }[] =
    op.targetKind === 'quest' ? sheet.quests : op.targetKind === 'skill' ? sheet.skills : sheet.enemies;
  return op.on === Boolean(rows.find((r) => r.id === op.id)?.[op.type === 'togglePin' ? 'pinned' : 'sensitive']);
}

/** The change as it is logged: one or more ops that v2.0.4 accepts and that leave this version with the same sheet. */
export function opsForLog(op: SheetOperation, before: SheetV2, after: SheetV2): SheetOperation[] {
  const later = laterPatches(before, after);
  if (op.type === 'revert' || !v204Reads(op)) {
    const all = op.type === 'revert' ? op.patches : (inverseOf(after, before) ?? []);
    const patches = [...all.filter((p) => !LATER_KEYS.includes(p.key)), ...later];
    return [op.type === 'revert' ? { type: 'revert', patches } : { type: 'revert', patches, change: op }];
  }
  if (repeatsMark(op, before)) return [{ type: 'revert', patches: later, change: op }];
  return later.length ? [op, { type: 'revert', patches: later, copyOnly: true }] : [op];
}

/** Everything a sheet holds in the later parts, as a change. For a sheet that arrives whole, such as an import. */
export const laterRowsOp = (before: Partial<SheetV2>, after: Partial<SheetV2>): SheetOperation | null => {
  const patches = laterPatches(before as SheetV2, after as SheetV2);
  return patches.length ? { type: 'revert', patches } : null;
};

/** The later parts worked out from the log, starting from whichever rows are already held. */
export function replayLater(start: readonly Partial<SheetV2>[], ops: readonly SheetOperation[], keys: readonly string[]): Partial<SheetV2> {
  const held: Rows = {};
  for (const key of keys) held[key] = [...new Map(start.flatMap((s) => rowsOf(s, key)).map((r) => [r.id, r])).values()];
  return ops.reduce<SheetV2>(
    (sheet, op) => (op.type === 'revert' ? applyRevert(sheet, op.patches.filter((p) => keys.includes(p.key))) : sheet),
    held as unknown as SheetV2,
  );
}

/** The change as v2.0.4 makes it: from the patches, and with a Check-in filling every bar nobody answered that day. */
export function asV204(op: SheetOperation): SheetOperation {
  if (op.type === 'revert') return { type: 'revert', patches: op.patches };
  if (op.type === 'togglePin' || op.type === 'toggleSensitive' || op.type === 'togglePinAlly') {
    const { on: _on, ...flip } = op;
    return flip;
  }
  if (op.type !== 'checkIn') return op;
  const { only: _only, ...rest } = op;
  return rest;
}

const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? '';
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** What names a row: its id, or its day in the Check-in history. Null when the value is not a list of those. */
function named(v: unknown): Map<string, unknown> | null {
  if (!Array.isArray(v)) return null;
  const pairs = (v as Rows[]).map((r) => [r?.id ?? r?.date, r] as const);
  const out = new Map(pairs.filter((p): p is readonly [string, Rows] => typeof p[0] === 'string'));
  return out.size === v.length ? out : null;
}

/**
 * Puts right a shared copy v2.0.4 wrote. `older` is what v2.0.4 makes of the logged changes and `real` what they truly
 * come to. A part is corrected only where the copy holds exactly the `older` one, so an import made there is left alone.
 */
export function putRight(copy: Partial<SheetV2>, older: SheetV2, real: SheetV2): Partial<SheetV2> {
  const out = { ...copy } as Rows;
  for (const key of SYNC_KEYS as string[]) {
    const [theirs, was, now] = [out[key], (older as unknown as Rows)[key], (real as unknown as Rows)[key]];
    if (same(was, now)) continue;
    if (same(theirs, was)) {
      if (now === undefined) delete out[key];
      else out[key] = now;
      continue;
    }
    const [theirRows, wasRows, nowRows] = [named(theirs), named(was), named(now)];
    if (!theirRows || !wasRows || !nowRows) continue;
    const rows = [...theirRows].flatMap(([name, row]) => (!same(row, wasRows.get(name)) ? [row] : nowRows.has(name) ? [nowRows.get(name)] : []));
    const added = [...nowRows].filter(([name]) => !theirRows.has(name) && !wasRows.has(name)).map(([, row]) => row);
    out[key] = [...rows, ...added];
  }
  return out as Partial<SheetV2>;
}
