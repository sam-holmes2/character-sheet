import { expect, it } from 'vitest';
import { describeSheetOperation, LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { readOffers } from '../domain/chatChanges';
import type { Quest, SheetOperation, SheetV2 } from '../domain/types';

/** They marked "Ring Odell" private themselves. Nothing in its name sounds private, so a new copy has to be told. */
const TODAY = '2026-12-23';
const sheet = (sensitive: boolean): SheetV2 => ({ ...createBlankSheet(), quests: [{ id: 'old', title: 'Ring Odell', kind: 'side', priority: 2, completedDates: ['2026-12-20'], xpReward: 10, progress: 0, ...(sensitive ? { sensitive } : {}) } as Quest] });
const ways: [string, (s: SheetV2) => Promise<SheetOperation[]>][] = [
  ['with no key', async (s) => (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations('add quest ring Odell tomorrow', s)).operations],
  ['in a reply', async (s) => readOffers([{ kind: 'quest', title: 'Ring Odell' }], s, TODAY)],
  ['in a reply that says it is private', async (s) => readOffers([{ kind: 'quest', title: 'Ring Odell', sensitive: true }], s, TODAY)],
];

it.each(ways)('a private Quest added again %s is private', async (_, offer) => {
  const ops = await offer(sheet(true));
  expect(applySheetOperations(sheet(true), ops, TODAY).sheet.quests.map((q) => q.sensitive)).toEqual([true, true]);
  expect(ops.map((op) => describeSheetOperation(op, sheet(true))).join()).not.toMatch(/quest-|new-/);
});

it('the card says which day, when it is not today', () => {
  const done = { type: 'setQuestDone', questId: 'old', done: true, dateIso: '2026-12-22' } as const;
  expect(describeSheetOperation(done, sheet(true), TODAY)).toBe('Mark "Ring Odell" complete on Tue 22 Dec');
  expect(describeSheetOperation({ ...done, dateIso: TODAY }, sheet(true), TODAY)).toBe('Mark "Ring Odell" complete');
});

it.each(ways.slice(0, 2))('one that is not private stays that way %s', async (_, offer) => {
  expect(applySheetOperations(sheet(false), await offer(sheet(false)), TODAY).sheet.quests.map((q) => !!q.sensitive)).toEqual([false, false]);
});
