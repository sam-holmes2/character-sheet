import { expect, it } from 'vitest';
import { describeSheetOperation, LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';
import { plainRequest } from '../domain/noKeyChat';
import type { Quest, SheetOperation } from '../domain/types';

/** Everyday ways of saying when, and several things said in one go. */
const TODAY = '2026-12-23'; // a Wednesday
const quest = (id: string, title: string, over: Partial<Quest> = {}) => ({ id, title, kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over }) as Quest;
const sheet = {
  ...createBlankSheet(),
  quests: [
    quest('gym', 'Gym', { kind: 'regular', nextDue: TODAY, recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], anchor: TODAY } }),
    quest('laundry', 'Laundry'),
    quest('bins', 'Bins', { dueDate: '2026-12-29' }),
    quest('late', 'Tax form', { dueDate: '2026-12-20' }),
    quest('fish', 'Fish and chips'),
  ],
};
const ask = async (said: string, now = new Date(2026, 11, 23, 14, 5)) => (await new LocalDeterministicTriageAdapter(() => TODAY, () => now).proposeSheetOperations(plainRequest(said), sheet)).operations;
const added = async (said: string, now?: Date) => (await ask(said, now)).map((op) => op.type === 'addQuest' && [op.quest.title, op.quest.dueDate ?? op.quest.nextDue, op.quest.dueTime]);

it.each<[string, string, string | undefined, string | undefined]>([
  ['gym class half 3 tomorrow', 'Gym class', '2026-12-24', '15:30'],
  ['gym class at half past 3', 'Gym class', undefined, '15:30'],
  ['tea with mum at 4', 'Tea with mum', undefined, '16:00'],
  ['ring gp at 2 tomorrow', 'Ring gp', '2026-12-24', '14:00'],
  ['film at 8 tonight', 'Film', TODAY, '20:00'],
  ['run at 7 in the morning', 'Run', undefined, '07:00'],
  // Eight could be either, so it is left for them to set.
  ['call plumber at 8', 'Call plumber at 8', undefined, undefined],
  ['meet at 3 kings road', 'Meet at 3 kings road', undefined, undefined],
  ['do half 5 press ups', 'Do half 5 press ups', undefined, undefined],
  ['pay rent on the 1st', 'Pay rent', '2027-01-01', undefined],
  ['pay rent by the 28th', 'Pay rent', '2026-12-28', undefined],
  ['pay rent 1st of every month', 'Pay rent', '2027-01-01', undefined],
  ['read henry the 5th', 'Read henry the 5th', undefined, undefined],
  ['eye test next thursday', 'Eye test', '2026-12-31', undefined],
  ['eye test next monday', 'Eye test', '2026-12-28', undefined],
  ['eye test thur', 'Eye test', '2026-12-24', undefined],
  ['dentist 04/01/2027', 'Dentist', '2027-01-04', undefined],
  ['dentist on 4/1', 'Dentist', '2027-01-04', undefined],
  ['dentist 4/1 9am', 'Dentist', '2027-01-04', '09:00'],
  ['read part 1/2', 'Read part 1/2', undefined, undefined],
  ['fix 9/10 of the bugs', 'Fix 9/10 of the bugs', undefined, undefined],
])('"add quest %s"', async (said, title, due, dueTime) => {
  expect(await added(`add quest ${said}`)).toEqual([[title, due, dueTime]]);
});

it.each<[string, Date | undefined, unknown[]]>([
  ['remind me in 20 mins to check the oven', undefined, ['Check the oven', TODAY, '14:25']],
  ['remind me to stretch in an hour', undefined, ['Stretch', TODAY, '15:05']],
  ['remind me to stretch in half an hour', undefined, ['Stretch', TODAY, '14:35']],
  ['remind me in an hour to book a table for friday', undefined, ['Book a table for friday', TODAY, '15:05']],
  ['remind me to book a table for friday in an hour', undefined, ['Book a table for friday', TODAY, '15:05']],
  ['remind me in 2 hours to ring mum', new Date(2026, 11, 23, 23, 10), ['Ring mum', '2026-12-24', '01:10']],
])('"%s"', async (said, now, want) => {
  expect(await added(said, now)).toEqual([want]);
});

const done = (...ids: string[]) => ids.map((questId) => ({ type: 'setQuestDone', questId, done: true, dateIso: TODAY }));
const shift = (questId: string, fromDateIso: string, toDateIso: string) => [{ type: 'shiftQuestOccurrence', questId, fromDateIso, toDateIso }];
it.each<[string, unknown[]]>([
  ['did gym and laundry', done('gym', 'laundry')],
  ['done the gym, laundry and bins', done('gym', 'laundry', 'bins')],
  ['gym and laundry done', done('gym', 'laundry')],
  ['did gym and laundry yesterday', done('gym', 'laundry').map((op) => ({ ...op, dateIso: '2026-12-22' }))],
  ['did fish and chips', done('fish')],
  // Only what they plainly said they did.
  ['did laundry and gym was shut', done('laundry')],
  ['push gym back a day', shift('gym', TODAY, '2026-12-24')],
  ['push bins back a week', shift('bins', '2026-12-29', '2027-01-05')],
  ['put the bins back 2 days', shift('bins', '2026-12-29', '2026-12-31')],
  // Something overdue goes on from today, not to another day already gone.
  ['push tax form back a day', shift('late', '2026-12-20', '2026-12-24')],
])('"%s"', async (said, want) => {
  expect(await ask(said)).toEqual(want);
});

it('a rename says both names', async () => {
  const [op] = await ask('rename bins to recycling');
  expect(op).toEqual({ type: 'updateQuest', questId: 'bins', patch: { title: 'Recycling' } });
  expect(describeSheetOperation(op as SheetOperation, sheet, TODAY)).toBe('Rename "Bins" to "Recycling"');
});
