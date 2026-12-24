import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { offerIsOnSheet, readOffers } from './chatChanges';
import { splitDoNowUpcoming } from './questSchedule';
import type { Quest, SheetV2 } from './types';

/**
 * Things that happen once can need doing again. After finishing "Ring the bank", asking Chat for it again works.
 * Reads what the AI sends back, accepts it, and looks at which list the Quest is in.
 */
const TODAY = '2026-12-23'; // a Wednesday
const TOMORROW = '2026-12-24';

const quest = (over: Partial<Quest>): Quest =>
  ({ id: 'bank', title: 'Ring the bank', kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over }) as Quest;
const sheetWith = (over: Partial<Quest>): SheetV2 => ({ ...createBlankSheet(), quests: [quest(over)] });
const accept = (sheet: SheetV2, ...said: unknown[]): SheetV2 => applySheetOperations(sheet, readOffers(said, sheet, TODAY, '12:00'), TODAY).sheet;
const at = (sheet: SheetV2, day = TODAY): string[] => splitDoNowUpcoming(sheet.quests, `${day}T23:00`).doNow.map((i) => i.quest.title);

const finished = { completedDates: ['2026-11-02'] };

describe('a Quest finished before', () => {
  it.each<[string, Partial<Quest>]>([
    ['with no day', finished],
    ['that had a day', { ...finished, dueDate: '2026-11-02' }],
    ['finished today', { completedDates: [TODAY] }],
  ])('%s can be added again', (_, over) => {
    const sheet = accept(sheetWith(over), { kind: 'quest', title: 'Ring the bank' });
    expect(at(sheet)).toEqual(['Ring the bank']);
    expect(sheet.quests).toHaveLength(2);
  });

  it('can be added again for a day', () => {
    const sheet = accept(sheetWith(finished), { kind: 'quest', title: 'Ring the bank', date: TOMORROW });
    expect(at(sheet, TOMORROW)).toEqual(['Ring the bank']);
  });

  it('can be a reminder again', () => {
    const sheet = accept(sheetWith(finished), { kind: 'reminder', title: 'Ring the bank', date: TOMORROW, time: '15:00' });
    expect(at(sheet, TOMORROW)).toEqual(['Ring the bank']);
  });

  it('keeps the record of the first time', () => {
    const sheet = accept(sheetWith(finished), { kind: 'quest', title: 'Ring the bank' });
    expect(sheet.quests.find((q) => q.id === 'bank')?.completedDates).toEqual(['2026-11-02']);
  });

  it('is not called "already on your sheet" until it has been added again', () => {
    const before = sheetWith(finished);
    const [offer] = readOffers([{ kind: 'quest', title: 'Ring the bank' }], before, TODAY, '12:00');
    expect(offer).toBeDefined();
    expect(offerIsOnSheet(offer, before)).toBe(false);
    expect(offerIsOnSheet(offer, applySheetOperations(before, [offer], TODAY).sheet)).toBe(true);
  });
});

describe('no twins', () => {
  it.each<[string, Partial<Quest>]>([
    ['an open Quest', {}],
    ['a repeating Quest done today', { kind: 'regular', recurrence: { freq: 'daily', interval: 1, anchor: '2026-12-01', text: 'every day' }, nextDue: TOMORROW, completedDates: [TODAY] }],
    ['a weekday habit done today', { kind: 'regular', daysOfWeek: [3], completedDates: [TODAY] }],
    ['a habit with no days, done today', { kind: 'regular', completedDates: [TODAY] }],
  ])('%s is not added a second time', (_, over) => {
    expect(readOffers([{ kind: 'quest', title: 'ring the bank' }], sheetWith(over), TODAY, '12:00')).toEqual([]);
  });

  it('one reply that says it twice adds it once', () => {
    const twice = { kind: 'quest', title: 'Ring the bank' };
    expect(accept(sheetWith(finished), twice, twice).quests).toHaveLength(2);
  });
});
