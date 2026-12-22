import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createStarterSheet } from './seedSheet';
import type { ReplayBatch } from './pendingOps';
import { receiptEvidence } from './receiptEvidence';

const date = '2026-05-01';
const batch = (ops: ReplayBatch['ops']): ReplayBatch => ({ id: 'rp_example', label: 'private', ops });

describe('receiptEvidence', () => {
  it('checks the actual operation results without changing or disclosing the sheet', () => {
    const before = createStarterSheet(date);
    const skillId = before.skills[0].id;
    const enemyId = before.enemies[0].id;
    const input = batch([
      { type: 'updateQuest', questId: before.quests[0].id, patch: { title: 'Private title' } },
      { type: 'updateSkillInfo', skillId, patch: { motto: 'Private motto' } },
      { type: 'updateEnemyInfo', enemyId, patch: { counter: 'Private counter' } },
      { type: 'upsertAchievement', achievement: { id: 'a', title: 'Private win', date } },
      { type: 'upsertTimelineEvent', event: { id: 'e', title: 'Private day', category: 'air', date } },
      { type: 'upsertLifePeriod', period: { id: 'p', name: 'Private period', category: 'air', startDate: date } },
      { type: 'upsertJournalEntry', entry: { id: 'j', date, kind: 'reflection', text: ' Private note ' } },
      { type: 'removeQuest', questId: before.quests[1].id },
      { type: 'importQuests', batch: 'example', quests: [{ id: 'q', kind: 'side', title: 'Private import', labels: ['one'] }] },
      { type: 'setScores', skills: [{ skillId, mastery: 50 }], enemies: [{ enemyId, rank: 3 }] },
    ]);
    const after = applySheetOperations(before, input.ops, date).sheet;
    const original = JSON.stringify(after);
    const read = () => receiptEvidence(after, [input], input.id);
    expect(read()?.map((row) => row.matches)).toEqual([1,1,1,1,1,1,1,1,1,2]);
    expect(JSON.stringify(read())).not.toMatch(/private/i);
    expect(JSON.stringify(after)).toBe(original);
    after.skills[0].mastery = 40;
    after.story.journal.find((j) => j.id === 'j')!.text = 'Updated';
    after.quests.find((q) => q.id === 'q')!.labels = ['two'];
    expect(read()?.[9]).toMatchObject({ matches: 1, different: 1 });
    expect(read()?.[6].different).toBe(1);
    expect(read()?.[8].different).toBe(1);
  });

  it('does not award matches for missing, ambiguous or unsupported evidence', () => {
    const sheet = createStarterSheet(date);
    sheet.skills.push({ ...sheet.skills[0] });
    const input = batch([
      { type: 'updateSkillInfo', skillId: sheet.skills[0].id, patch: { motto: 'Look' } },
      { type: 'updateQuest', questId: 'absent', patch: { title: 'Missing' } },
      { type: 'setScores', skills: [], enemies: [] },
      { type: 'removeJournalEntry', entryId: 'j' },
    ]);
    const read = receiptEvidence(sheet, [input], input.id);
    expect(read?.[0].ambiguous).toBe(1);
    expect(read?.[1].missing).toBe(1);
    expect(read?.[2].unsupported).toBe(1);
    expect(read?.[3].unsupported).toBe(1);
    expect(receiptEvidence(sheet, [input, input], input.id)).toBeNull();
    expect(receiptEvidence(sheet, [], input.id)).toBeNull();
    expect(receiptEvidence(sheet, [batch([])], input.id)).toBeNull();
  });
});
