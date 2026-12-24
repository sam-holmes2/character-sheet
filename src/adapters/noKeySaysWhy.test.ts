import { expect, it } from 'vitest';
import { describeSheetOperation, LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';
import { plainRequest } from '../domain/noKeyChat';
import type { Quest } from '../domain/types';

/** With no key, Chat does what it can read for certain, and says why when it can't. */
const TODAY = '2026-12-23'; // a Wednesday
const quest = (id: string, title: string, over: Partial<Quest> = {}) => ({ id, title, kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over }) as Quest;
const sheet = {
  ...createBlankSheet(),
  quests: [
    quest('gym', 'Gym', { kind: 'regular', nextDue: TODAY, recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], anchor: TODAY } }),
    quest('dentist', 'Dentist', { dueDate: '2026-12-24', dueTime: '11:00' }),
  ],
};
const ask = (said: string) => new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), sheet);
const dentist = (dueDate: string, dueTime: string) => [{ type: 'updateQuest', questId: 'dentist', patch: { dueDate, dueTime } }];
const gymOn = (...weekdays: number[]) => [{ type: 'updateQuest', questId: 'gym', patch: { recurrence: expect.objectContaining({ freq: 'weekly', weekdays }), nextDue: expect.any(String) } }];

it.each<[string, unknown[]]>([
  ['change dentist from thursday 11am to friday 3pm', dentist('2026-12-25', '15:00')],
  ['move dentist to friday at 3', dentist('2026-12-25', '15:00')],
  ['move dentist to friday, 3pm', dentist('2026-12-25', '15:00')],
  ['move dentist to 3pm friday', dentist('2026-12-25', '15:00')],
  ['move dentist to 3pm on friday', dentist('2026-12-25', '15:00')],
  ['move dentist to friday, work ran late', [{ type: 'shiftQuestOccurrence', questId: 'dentist', fromDateIso: '2026-12-24', toDateIso: '2026-12-25' }]],
  ['change gym to tuesday and thursday', gymOn(2, 4)],
  ['change gym to tue, thu', gymOn(2, 4)],
  ['change gym to monday, wednesday and friday', gymOn(1, 3, 5)],
  ['move gym to tuesdays and thursdays', gymOn(2, 4)],
  ['update gym note: closed sat and sun', [{ type: 'updateQuest', questId: 'gym', patch: { notes: 'closed sat and sun' } }]],
  ['update gym note: open at half 3, move bench to friday', [{ type: 'updateQuest', questId: 'gym', patch: { notes: 'open at half 3, move bench to friday' } }]],
  ['missed gym monday morning', [{ type: 'setQuestOutcome', questId: 'gym', outcome: 'missed', dateIso: '2026-12-21' }]],
])('"%s"', async (said, want) => {
  expect((await ask(said)).operations).toEqual(want);
});

const DAY = 'Friday';
const JUST_ONE = `Gym is already on ${DAY}s, so I can’t change the time for just one. You can move the day, or change the time for every ${DAY}.`;
it.each<[string, string]>([
  ['move gym to friday at 3pm', JUST_ONE],
  ['move gym on friday to 3pm', JUST_ONE],
  ['move gym on thursday to 3pm', 'Gym isn’t on Thu 24 Dec, so I haven’t changed it.'],
  ['move dentist to friday at 8', 'I’m not sure what time you mean, so I haven’t changed anything. Try “3pm” or “15:00”.'],
  ['move dentist to friday at quarter past', 'I’m not sure what time you mean, so I haven’t changed anything. Try “3pm” or “15:00”.'],
  ['move gym from tuesday to thursday', 'Gym isn’t on Tue 29 Dec, so I haven’t moved it.'],
  ['remind me tomorrow at 9 to ring mum', 'I’m not sure what time you mean, so I haven’t changed anything. Try “3pm” or “15:00”.'],
  ['remind me at 9 to ring mum', 'I’m not sure what time you mean, so I haven’t changed anything. Try “3pm” or “15:00”.'],
])('"%s" changes nothing and says why', async (said, why) => {
  const { operations, cannot } = await ask(said);
  expect([operations, cannot]).toEqual([[], why]);
});

it('someone struggling hears about real people, not about what Chat could not do', async () => {
  const { reply, cannot } = await ask('I feel hopeless\nmove gym to friday at 3pm');
  expect(cannot).toBeUndefined();
  expect(reply).toMatch(/116 123|Samaritans/);
});

it('an ordinary message has no reason to give', async () => {
  expect((await ask('the gym was busy today')).cannot).toBeUndefined();
});

it('a private Quest added again is one thing to add, and the card says it is private', async () => {
  const kept = { ...sheet, quests: [quest('old', 'Ring Odell', { sensitive: true, completedDates: ['2026-12-20'] })] };
  const { operations } = await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations('add quest ring odell', kept);
  expect(operations.map((op) => op.type)).toEqual(['addQuest']);
  expect(describeSheetOperation(operations[0], kept, TODAY)).toMatch(/kept private$/);
});
