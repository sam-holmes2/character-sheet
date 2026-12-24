import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainAdds, plainRequest } from '../domain/noKeyChat';
import type { SheetV2 } from '../domain/types';

/**
 * A Quest lands on the day they said, and the day does not stay in its name.
 * Says it as someone with no AI key would, takes whatever Chat offers, and looks at the sheet afterwards.
 * The builder must not edit this file.
 */
const TODAY = '2026-12-23'; // a Wednesday
const blank = (): SheetV2 => ({ ...createBlankSheet(), quests: [] });

async function offered(said: string, sheet: SheetV2) {
  const adds = plainAdds(said, sheet, TODAY);
  return adds.length ? adds : (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), sheet)).operations;
}
const after = async (said: string, sheet: SheetV2) => applySheetOperations(sheet, await offered(said, sheet), TODAY).sheet;

const added = async (said: string) => { const { quests } = await after(said, blank()); return quests.map((q) => [q.title, q.dueDate, q.dueTime]); };

it.each([
  ['add quest dentist 24 dec', '2026-12-24', undefined],
  ['add quest dentist on 24th december at 2:30pm', '2026-12-24', '14:30'],
  ['add quest dentist dec 28', '2026-12-28', undefined],
  ['add quest dentist on 2 jan', '2027-01-02', undefined],
  ['add quest dentist 1 dec', '2027-12-01', undefined],
  ['add quest dentist in 3 days', '2026-12-26', undefined],
  ['add quest dentist in 2 weeks', '2027-01-06', undefined],
  ['add quest dentist 23 dec', '2026-12-23', undefined],
  ['add quest dentist tmrw', '2026-12-24', undefined],
  ['add quest dentist tomorrow morning', '2026-12-24', undefined],
  ['add quest dentist tomorrow', '2026-12-24', undefined],
  ['add quest dentist on friday at 3pm', '2026-12-25', '15:00'],
])('"%s" goes on %s', async (said, day, time) => {
  expect(await added(said)).toEqual([['Dentist', day, time]]);
});

it.each([
  ['add quest buy sun cream', 'Buy sun cream'],
  ['add quest fix the sat nav', 'Fix the sat nav'],
  ['add quest finish chapter 3', 'Finish chapter 3'],
  ['add quest run 5km in 30 minutes', 'Run 5km in 30 minutes'],
  ['add quest march 5 km', 'March 5 km'],
  ['add quest buy 3 mars bars', 'Buy 3 mars bars'],
  ['add quest dentist 31 feb', 'Dentist 31 feb'],
])('"%s" has no day in it, so it keeps every word', async (said, title) => {
  expect(await added(said)).toEqual([[title, undefined, undefined]]);
});

it.each([
  ['add quest dentist 24 dec', 'Dentist', '2026-12-24'],
  ['add quest buy sun cream', 'Buy sun cream', undefined],
])('the Inbox reads "%s" the same way', async (said, title, day) => {
  const { operations } = await new LocalDeterministicTriageAdapter(() => TODAY).proposeInboxOperations(said, blank());
  const { quests } = applySheetOperations(blank(), operations, TODAY).sheet;
  expect(quests.map((q) => [q.title, q.dueDate])).toEqual([[title, day]]);
});
