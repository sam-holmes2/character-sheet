import type { ReplayBatch } from './pendingOps';
import type { SheetV2 } from './types';

type Operation = ReplayBatch['ops'][number];
type Finding = 'matches' | 'different' | 'missing' | 'ambiguous' | 'unsupported';

// Compare whole values (including lists and nested fields), ignoring object key order.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(
    ([key, value]) => Object.hasOwn(b, key) && equal(value, Reflect.get(b, key)),
  );
}

function check(rows: readonly { id: string }[], id: string | undefined, fields: object): Finding {
  const keys = Object.keys(fields).filter((key) => key !== 'id');
  if (!id?.trim() || !keys.length) return 'unsupported';
  const hits = rows.filter((row) => row.id === id);
  if (!hits.length) return 'missing';
  if (hits.length !== 1) return 'ambiguous';
  return keys.every((key) => Object.hasOwn(hits[0], key) && equal(Reflect.get(hits[0], key), Reflect.get(fields, key)))
    ? 'matches' : 'different';
}

function compare(sheet: SheetV2, op: Operation): Finding[] {
  const { story } = sheet;
  switch (op.type) {
    case 'updateQuest': return [check(sheet.quests, op.questId, op.patch)];
    case 'updateSkillInfo': return [check(sheet.skills, op.skillId, op.patch)];
    case 'updateEnemyInfo': return [check(sheet.enemies, op.enemyId, op.patch)];
    case 'upsertAchievement': return [check(sheet.achievements, op.achievement.id, op.achievement)];
    case 'upsertTimelineEvent': return [check(story.timelineEvents, op.event.id, op.event)];
    case 'upsertLifePeriod': return [check(story.lifePeriods, op.period.id, op.period)];
    case 'upsertJournalEntry': {
      const entry = { ...op.entry, text: op.entry.text.trim() };
      if (!entry.text) return ['unsupported'];
      if (entry.chapter?.trim()) entry.chapter = entry.chapter.trim();
      else delete entry.chapter;
      return [check(story.journal, entry.id, entry)];
    }
    case 'removeQuest':
      if (!op.questId.trim()) return ['unsupported'];
      return [sheet.quests.some((q) => q.id === op.questId || q.parentId === op.questId) ? 'different' : 'matches'];
    case 'importQuests':
      return op.quests.map((q) => check(sheet.quests, q.id?.trim(), {
        ...q, title: q.title.trim(), importBatch: op.batch,
      }));
    case 'setScores':
      return [
        ...op.skills.map(({ skillId, ...fields }) => check(sheet.skills, skillId, fields)),
        ...op.enemies.map(({ enemyId, ...fields }) => check(sheet.enemies, enemyId, fields)),
      ];
    default: return ['unsupported'];
  }
}

/** Current agreement with requested fields on this device. Never infers who caused a change.
 * Call only with the loaded personal sheet and the same validated replays as the local poller.
 * Return counts and positions only. Do not log the sheet or send values back to a server. */
export function receiptEvidence(sheet: SheetV2, batches: readonly ReplayBatch[], id: string) {
  const hits = batches.filter((batch) => batch.id === id);
  if (!id || hits.length !== 1 || !hits[0].ops.length) return null;
  return hits[0].ops.map((op) => {
    const counts = { matches: 0, different: 0, missing: 0, ambiguous: 0, unsupported: 0 };
    const findings = compare(sheet, op);
    if (!findings.length) counts.unsupported++;
    for (const result of findings) counts[result]++;
    return counts;
  });
}
