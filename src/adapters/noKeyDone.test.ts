import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainAdds, plainRequest } from '../domain/noKeyChat';
import type { Quest, SheetV2 } from '../domain/types';

/**
 * Saying a Quest is done, or is not, in everyday words.
 * Says it as someone with no AI key would, takes whatever Chat offers, and looks at the sheet afterwards.
 * The builder must not edit this file.
 */
const TODAY = '2026-12-23'; // a Wednesday
const quest = (title: string, more: Partial<Quest> = {}): Quest => ({ id: title, title, kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...more });
const sheetWith = (...quests: Quest[]): SheetV2 => ({ ...createBlankSheet(), quests });

async function offered(said: string, sheet: SheetV2) {
  const adds = plainAdds(said, sheet, TODAY);
  return adds.length ? adds : (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), sheet)).operations;
}
const after = async (said: string, sheet: SheetV2) => applySheetOperations(sheet, await offered(said, sheet), TODAY).sheet;

const laundry = (completedDates: string[] = []) => sheetWith(quest('Do the laundry', { completedDates }), quest('Ring the bank'));
const doneDays = (sheet: SheetV2) => sheet.quests.map((q) => q.completedDates);

it.each(['did not do the laundry', "didn't do the laundry", 'didnt do the laundry', "haven't done the laundry", 'have not finished the laundry yet', 'never did the laundry'])('never ticks it off for "%s"', async (said) => {
  expect(doneDays(await after(said, laundry()))).toEqual([[], []]);
});

it.each(['did the laundry', 'i did the laundry', "I've done the laundry", 'ive done the laundry', 'just finished the laundry', 'laundry done', 'the laundry is done'])('ticks off that Quest and no other for "%s"', async (said) => {
  expect(doneDays(await after(said, laundry()))).toEqual([[TODAY], []]);
});

it('leaves it done when they say so twice', async () => {
  expect(doneDays(await after('did the laundry', laundry([TODAY])))).toEqual([[TODAY], []]);
});

it('ticks nothing off for something that is not on the sheet', async () => {
  expect(doneDays(await after('i did my hair', laundry()))).toEqual([[], []]);
});
