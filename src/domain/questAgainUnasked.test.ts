import { expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { changesFor } from './compass';
import { readSheetReply } from './companion';
import type { Quest, SheetV2 } from './types';

/** A finished Quest comes back when they ask for it, and not on its own. */
const TODAY = '2026-12-23';
const sheet = (done: string): SheetV2 => ({ ...createBlankSheet(), quests: [{ id: 'bank', title: 'Ring the bank', kind: 'side', priority: 2, completedDates: [done], xpReward: 10, progress: 0 } as Quest] });
const offers = (said: string, done: string) =>
  readSheetReply({ reply: 'Nice one.', asks: 'none', changes: [{ kind: 'quest', title: 'Ring the bank' }] }, sheet(done), TODAY, { offered: [], said, nowTime: '12:00' }).offers.length;

it('Chat does not offer back what they finished today', () => {
  expect(offers('I rang the bank, took ages', TODAY)).toBe(0);
});

it.each(['add a quest to ring the bank', 'I have to ring the bank again tomorrow'])('Chat does when they say "%s"', (said) => {
  expect(offers(said, TODAY)).toBe(1);
});

it('Compass never puts back a Quest they have done, private or not', () => {
  expect(changesFor([{ kind: 'quest', title: 'ring the bank' }], sheet('2026-11-02'), TODAY)).toEqual([]);
  expect(changesFor([{ kind: 'quest', title: 'ring the bank', sensitive: true }], sheet('2026-11-02'), TODAY)).toEqual([]);
  expect(changesFor([{ kind: 'quest', title: 'Ring mum' }], sheet('2026-11-02'), TODAY)).toHaveLength(1);
});
