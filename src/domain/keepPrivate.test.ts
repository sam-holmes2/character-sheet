import { expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { keepPrivate, sayPrivateTwice } from './keepPrivate';
import { quickQuest } from './quickQuest';
import type { Quest, SheetOperation, SheetV2 } from './types';

/** A Quest they marked private, then added again by hand, from the phone's Inbox, or by a chat that says so itself. */
const TODAY = '2026-12-23';
const sheet: SheetV2 = { ...createBlankSheet(), quests: [{ id: 'old', title: 'Ring Odell', kind: 'side', priority: 2, completedDates: ['2026-12-20'], xpReward: 10, progress: 0, sensitive: true } as Quest] };
const byHand = (title: string): SheetOperation => ({ type: 'addQuest', quest: quickQuest({ title, repeat: 'once', days: [], time: '' }, TODAY, new Date(`${TODAY}T12:00:00`)) });
const marks = (...ops: SheetOperation[]) => applySheetOperations(sheet, keepPrivate(ops, sheet), TODAY).sheet.quests.slice(1).map((q) => !!q.sensitive);

it.each(['Ring Odell', ' ring odell ', 'Ring Odell.'])('"%s" added again is private', (title) => {
  expect(marks(byHand(title))).toEqual([true]);
});

it('a different Quest is left alone', () => {
  expect(marks(byHand('Ring mum'))).toEqual([false]);
});

it('one already marked in the same change is not unmarked', () => {
  expect(marks({ type: 'addQuest', quest: { id: 'new', kind: 'side', title: 'Ring Odell' } }, { type: 'toggleSensitive', targetKind: 'quest', id: 'new' })).toEqual([true]);
});

const PRIVATE = sheet.quests[0];
it('comes in private from a bulk import', () => {
  expect(marks({ type: 'importQuests', batch: 'b', quests: [{ id: 'i1', kind: 'side', title: 'ring Odell' }, { id: 'i2', kind: 'side', title: 'Post parcel' }] })).toEqual([true, false]);
});

it('stays private when the old one, or the Quest it was a step of, is in the bin', () => {
  for (const bin of [{ quest: PRIVATE, children: [] }, { quest: { ...PRIVATE, title: 'Calls', sensitive: false }, children: [PRIVATE] }]) {
    const binned: SheetV2 = { ...sheet, quests: [], questBin: [{ id: 'old', removedAt: TODAY, ...bin }] };
    expect(applySheetOperations(binned, keepPrivate([byHand('Ring Odell')], binned), TODAY).sheet.quests.map((q) => q.sensitive)).toEqual([true]);
  }
});

it('adding with an id already there never makes the first one public', () => {
  const again: SheetOperation[] = [{ type: 'addQuest', quest: { id: 'old', kind: 'side', title: 'Ring Odell' } }, { type: 'toggleSensitive', targetKind: 'quest', id: 'old' }];
  expect(applySheetOperations(sheet, keepPrivate(again, sheet), TODAY).sheet.quests.every((q) => q.sensitive)).toBe(true);
});

it('one Chat marks private is added in one step, and other marks are left as they are', () => {
  const mark: SheetOperation = { type: 'toggleSensitive', targetKind: 'quest', id: 'old' };
  const add: SheetOperation = { type: 'addQuest', quest: { id: 'new', kind: 'side', title: 'Ring mum' } };
  expect(keepPrivate([add, { ...mark, id: 'new' }, mark], sheet)).toEqual([{ ...add, quest: { ...add.quest, sensitive: true } }, mark]);
});

it('what is saved says it twice, for a device whose app ignores the mark on a new Quest', () => {
  const older = (ops: readonly SheetOperation[]) => ops.map((op) => (op.type === 'addQuest' ? { ...op, quest: { ...op.quest, sensitive: undefined } } : op.type === 'importQuests' ? { ...op, quests: op.quests.map((q) => ({ ...q, sensitive: undefined })) } : op));
  const saved = sayPrivateTwice(keepPrivate([
    { type: 'addQuest', quest: { kind: 'side', title: 'Ring Odell' } },
    { type: 'addQuest', quest: { kind: 'side', title: 'Post parcel' } },
    { type: 'importQuests', batch: 'b', quests: [{ kind: 'side', title: 'ring odell' }, { kind: 'side', title: 'Ring mum' }] },
  ], sheet));
  for (const ops of [saved, older(saved)]) {
    expect(applySheetOperations(sheet, ops, TODAY).sheet.quests.map((q) => !!q.sensitive)).toEqual([true, true, false, true, false]);
  }
  // Saying it again changes nothing, so it can never flip one back to public.
  expect(sayPrivateTwice(saved).filter((op) => op.type === 'addQuest')).toEqual(saved.filter((op) => op.type === 'addQuest'));
});
