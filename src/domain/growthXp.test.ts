import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { sanitizeReplays } from './pendingOps';
import { createStarterSheet } from './seedSheet';

const award = { type: 'grantXp', awardId: 'aw_2026-12-17-boundary', date: '2026-12-17', amount: 120, reason: 'Held a boundary with a friend when it counted' };

describe('growth XP (CS-69)', () => {
  it('replays accept clean awards and quest XP sizes, and drop junk', () => {
    const [batch] = sanitizeReplays([{ id: 'rp_2026-12-17-xp', label: 'x', ops: [
      award,
      { ...award, awardId: 'bad id!' },
      { ...award, awardId: 'aw_big', amount: 5000 },
      { ...award, awardId: 'aw_none', reason: '' },
      { type: 'updateQuest', questId: 'q1', patch: { xpReward: 5 } },
      { type: 'updateQuest', questId: 'q2', patch: { xpReward: -3 } },
    ] }]);
    expect(batch!.ops).toEqual([award, { type: 'updateQuest', questId: 'q1', patch: { xpReward: 5 } }]);
  });

  it('awards once per id with the reason in the XP log', () => {
    const start = createStarterSheet('2026-12-17');
    const op = award as Parameters<typeof applySheetOperations>[1][number];
    const once = applySheetOperations(start, [op], '2026-12-17');
    const twice = applySheetOperations(once.sheet, [op], '2026-12-17');
    const growth = twice.sheet.xpLog.filter((e) => e.sourceType === 'growth');
    expect(growth).toHaveLength(1);
    expect(growth[0]).toMatchObject({ amount: 120, reason: award.reason, sourceId: award.awardId });
    expect(twice.sheet.xpLog.length).toBe(once.sheet.xpLog.length);
  });
});
