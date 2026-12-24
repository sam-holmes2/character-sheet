import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainAdds, plainRequest } from '../domain/noKeyChat';
import { questsElsewhere, splitDoNowUpcoming } from '../domain/questSchedule';
import type { Quest, SheetV2 } from '../domain/types';

/**
 * "Move laundry to Friday" moves it from the day it is on to Friday.
 * Says it as someone with no AI key would, takes what Chat offers, opens the app on a day, and looks at the lists.
 * The builder must not edit this file.
 */
const TODAY = '2026-12-23'; // a Wednesday
const FRIDAY = '2026-12-25';

const sheetWith = (over: Partial<Quest>): SheetV2 => ({
  ...createBlankSheet(),
  quests: [{ id: 'laundry', title: 'Laundry', kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over } as Quest],
});
async function say(said: string, sheet: SheetV2): Promise<SheetV2> {
  const adds = plainAdds(said, sheet, TODAY);
  const ops = adds.length ? adds : (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), sheet)).operations;
  return applySheetOperations(sheet, ops, TODAY).sheet;
}
const at = (sheet: SheetV2, day: string): string => {
  const { quests } = applySheetOperations(sheet, [{ type: 'rollForwardQuests', todayIso: day }], day).sheet;
  const { doNow, upcoming } = splitDoNowUpcoming(quests, `${day}T23:00`);
  const other = questsElsewhere(quests, new Set(), day).others[0];
  return doNow.length ? 'now' : upcoming.length ? `later ${upcoming[0].dateIso}` : other?.dateIso ? `later ${other.dateIso}` : 'nowhere with a day';
};

const weekly = { kind: 'regular', recurrence: { freq: 'weekly', interval: 1, weekdays: [3], anchor: TODAY, text: 'every Wednesday' }, nextDue: TODAY } as Partial<Quest>;
const wednesdays = { kind: 'regular', daysOfWeek: [3] } as Partial<Quest>;

it.each<[string, string, Partial<Quest>]>([
  ['move laundry to friday', 'due today', { dueDate: TODAY }],
  ['move laundry to friday', 'three days late', { dueDate: '2026-12-20' }],
  ['move laundry to friday', 'every Wednesday', weekly],
  ['move laundry to friday', 'Wednesdays, set by weekday', wednesdays],
  ['push laundry to friday', 'due tomorrow', { dueDate: '2026-12-24' }],
  ['reschedule laundry for friday', 'due today', { dueDate: TODAY }],
  ['move laundry from today to friday', 'every Wednesday', weekly],
])('"%s", %s: it is on Friday', async (said, _, over) => {
  const after = await say(said, sheetWith(over));
  expect(at(after, TODAY)).toBe(`later ${FRIDAY}`);
  expect(at(after, FRIDAY)).toBe('now');
});

it('moves only this Wednesday', async () => {
  const after = await say('move laundry to friday', sheetWith(weekly));
  expect(at(after, '2026-12-26')).toBe('later 2026-12-30');
});

it('does nothing for a Quest that is not there', async () => {
  const sheet = sheetWith({ dueDate: TODAY });
  expect(await say('move dentist to friday', sheet)).toEqual(sheet);
});
