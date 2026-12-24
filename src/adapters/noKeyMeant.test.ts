import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainRequest } from '../domain/noKeyChat';
import type { Quest, SheetV2 } from '../domain/types';

/** What people type to Chat with no key, and the one thing each of them means. */
const TODAY = '2026-12-23'; // a Wednesday
const quest = (id: string, title: string, over: Partial<Quest> = {}) => ({ id, title, kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over }) as Quest;
const gym = quest('gym', 'Gym', { kind: 'regular', nextDue: TODAY, recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], anchor: TODAY } });
const laundry = quest('laundry', 'Laundry', { dueDate: '2026-12-28' });
const work = quest('work', 'Work', { dueDate: TODAY });
const sheet = (...quests: Quest[]): SheetV2 => ({ ...createBlankSheet(), quests });
const ask = async (said: string, on: SheetV2) => (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), on)).operations;
const added = async (said: string) => {
  const [op] = await ask(said, sheet());
  if (op?.type !== 'addQuest') throw new Error(`"${said}" adds nothing`);
  const { title, dueDate, dueTime, recurrence } = op.quest;
  return [title, dueDate, dueTime, recurrence?.weekdays];
};

it.each<[string, unknown[]]>([
  ['add quest book hotel friday to sunday', ['Book hotel friday to sunday', '2026-12-25', undefined, undefined]],
  ['add quest party on friday and saturday', ['Party on friday and saturday', '2026-12-25', undefined, undefined]],
  ['add quest festival fri-sun', ['Festival fri-sun', '2026-12-25', undefined, undefined]],
  ['add quest camping fri, sat and sun', ['Camping fri, sat and sun', '2026-12-25', undefined, undefined]],
  ['add quest gym mon wed fri', ['Gym', undefined, undefined, [1, 3, 5]]],
  ['add quest walk mon-fri', ['Walk', undefined, undefined, [1, 2, 3, 4, 5]]],
  ['add quest walk every monday to friday', ['Walk', undefined, undefined, [1, 2, 3, 4, 5]]],
  ['add quest swim tuesdays and thursdays', ['Swim', undefined, undefined, [2, 4]]],
  ['add quest swim tues thurs', ['Swim tues thurs', '2026-12-29', undefined, undefined]],
  ['add quest swim every tue and thu', ['Swim', undefined, undefined, [2, 4]]],
  ['remind me tomorrow to book a table for friday', ['Book a table for friday', '2026-12-24', undefined, undefined]],
  ['remind me tomorrow to ring mum at 3pm', ['Ring mum', '2026-12-24', '15:00', undefined]],
  ['remind me at 3pm to ring mum tomorrow', ['Ring mum', '2026-12-24', '15:00', undefined]],
  ['remind me every tuesday to do the bins', ['Do the bins', undefined, undefined, [2]]],
])('"%s"', async (said, want) => {
  expect(await added(said)).toEqual(want);
});

const move = (questId: string, fromDateIso: string, toDateIso: string) => [{ type: 'shiftQuestOccurrence', questId, fromDateIso, toDateIso }];
const missed = (questId: string, dateIso: string) => [{ type: 'setQuestOutcome', questId, outcome: 'missed', dateIso }];
it.each<[string, unknown[]]>([
  ['change laundry from monday to friday', move('laundry', '2026-12-28', '2026-12-25')],
  ['change laundry to friday', move('laundry', '2026-12-28', '2026-12-25')],
  ['move gym from wednesday to friday', move('gym', TODAY, '2026-12-25')],
  ['move gym from monday to tuesday', move('gym', '2026-12-28', '2026-12-29')],
  ['move gym to friday, need to pack for sunday', move('gym', TODAY, '2026-12-25')],
  ['move gym to sat because i have to work friday', move('gym', TODAY, '2026-12-26')],
  ['missed gym, had to work today', missed('gym', TODAY)],
  ['missed gym to see mum on friday', missed('gym', TODAY)],
  ['missed gym on monday', missed('gym', '2026-12-21')],
  ['missed gym yesterday', missed('gym', '2026-12-22')],
  ['missed gym today, going tomorrow', move('gym', TODAY, '2026-12-24')],
  ['skip gym today, need to pack for friday', move('gym', TODAY, 'skip')],
  ['skip gym wednesday', move('gym', TODAY, 'skip')],
  ['skip work', []],
])('"%s"', async (said, want) => {
  expect(await ask(said, sheet(gym, laundry, work))).toEqual(want);
});

const done = (dateIso: string) => [{ type: 'setQuestDone', questId: 'laundry', done: true, dateIso }];
it.each<[string, unknown[]]>([
  ['did the laundry', done(TODAY)],
  ['I did the laundry yesterday', done('2026-12-22')],
  ['did the laundry on monday', done('2026-12-21')],
  ['laundry done yesterday', done('2026-12-22')],
  ...['no laundry done', 'none of the laundry done', 'wish the laundry was done', 'did no laundry today'].map((said): [string, unknown[]] => [said, []]),
])('"%s"', async (said, want) => {
  expect(await ask(said, sheet(laundry))).toEqual(want);
});

it('saying it twice, or ticking it before tapping the offer, never unticks', async () => {
  const on = sheet(laundry);
  const twice = applySheetOperations(on, await ask('did the laundry\nlaundry done', on), TODAY).sheet;
  expect(twice.quests[0].completedDates).toEqual([TODAY]);
  const offer = await ask('did the laundry', on);
  const ticked = applySheetOperations(on, [{ type: 'toggleQuestDone', questId: 'laundry', dateIso: TODAY }], TODAY).sheet;
  expect(applySheetOperations(ticked, offer, TODAY).sheet.quests[0].completedDates).toEqual([TODAY]);
});

it('done, move and delete mean the open one, not the one finished before', async () => {
  const on = sheet(quest('old', 'Laundry', { completedDates: ['2026-12-20'] }), laundry);
  const ids = async (said: string) => (await ask(said, on)).map((op) => 'questId' in op && op.questId);
  for (const said of ['did the laundry', 'move laundry to friday', 'delete laundry', 'set laundry p1']) expect([said, await ids(said)]).toEqual([said, ['laundry']]);
  const both = sheet(quest('old', 'Laundry', { completedDates: [TODAY] }), laundry);
  expect((await ask('uncheck laundry', both)).map((op) => 'questId' in op && op.questId)).toEqual(['old']);
});

const dentist = quest('dentist', 'Dentist', { dueDate: '2026-12-24', dueTime: '11:00' });
const change = (questId: string, patch: Partial<Quest>) => ({ type: 'updateQuest', questId, patch });
it.each<[string, unknown[]]>([
  ['change dentist to friday at 3pm', [change('dentist', { dueDate: '2026-12-25', dueTime: '15:00' })]],
  ['move dentist to friday at 3pm', [change('dentist', { dueDate: '2026-12-25', dueTime: '15:00' })]],
  ['move dentist to friday at 11am', move('dentist', '2026-12-24', '2026-12-25')],
  ['move dentist to 4pm', [change('dentist', { dueTime: '16:00' })]],
  // One Gym at another time, on a day it is never on, can be kept apart from the rest.
  ['move gym to saturday at 3pm', [...move('gym', TODAY, '2026-12-26'), change('gym', { dueTimeByWeekday: { 6: '15:00' } })]],
  // Friday is one of its own days, so the time would move for all of them. Nothing is offered.
  ['move gym to friday at 3pm', []],
])('no time is dropped: "%s"', async (said, want) => {
  expect(await ask(said, sheet(gym, dentist))).toEqual(want);
});

it.each<[string, string, string, unknown[]]>([
  ['did friday shop', 'Friday shop', TODAY, []],
  ['finished sun cream order', 'Sun cream order', TODAY, []],
  ['did the friday shop yesterday', 'Friday shop', '2026-12-22', []],
  ['did the laundry on 21 december', 'Laundry', '2026-12-21', []],
  ['did the laundry on dec 21st', 'Laundry', '2026-12-21', []],
  ['did the laundry on 30 december', 'Laundry', '2025-12-30', []],
])('"%s" ticks the day they mean', async (said, title, dateIso) => {
  expect(await ask(said, sheet(quest('q', title)))).toEqual([{ type: 'setQuestDone', questId: 'q', done: true, dateIso }]);
});

it.each<[string, string, unknown[]]>([
  ['move friday shop to monday', 'Friday shop', move('q', TODAY, '2026-12-28')],
  ['move walk to sunday school to monday', 'Walk to sunday school', move('q', TODAY, '2026-12-28')],
  ['move walk to sunday school', 'Walk to sunday school', []],
])('a day in its name is not where it goes: "%s"', async (said, title, want) => {
  expect(await ask(said, sheet(quest('q', title, { dueDate: TODAY })))).toEqual(want);
});

const run = quest('run', 'Run', { dueDate: '2026-12-24' });
it.each<[string, unknown[]]>([
  ['move gym from 5 jan to 6 jan', []],
  ['move gym from 4 jan to 5 jan', move('gym', '2027-01-04', '2027-01-05')],
  ['move gym from tuesday to thursday', []],
  ['skip gym tuesday', []],
  ['move gym to tuesday and run to saturday', [...move('gym', TODAY, '2026-12-29'), ...move('run', '2026-12-24', '2026-12-26')]],
  ['move gym to tuesday, run to saturday', [...move('gym', TODAY, '2026-12-29'), ...move('run', '2026-12-24', '2026-12-26')]],
  ['move gym to tuesday and swim to saturday', []],
  ['change gym to tue thu', [change('gym', { recurrence: expect.objectContaining({ weekdays: [2, 4] }), nextDue: '2026-12-24' } as Partial<Quest>)]],
])('"%s"', async (said, want) => {
  expect(await ask(said, sheet(gym, run))).toEqual(want);
});
