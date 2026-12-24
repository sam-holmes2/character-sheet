import { expect, it } from 'vitest';
import { describeSheetOperation, LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';
import { plainRequest } from '../domain/noKeyChat';
import type { Quest, SheetOperation } from '../domain/types';

/** Times, holidays and scores the way people type them. */
const TODAY = '2026-12-23'; // a Wednesday
const laundry = { id: 'laundry', title: 'Laundry', kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0 } as Quest;
const ask = async (said: string) => (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), { ...createBlankSheet(), quests: [laundry] })).operations;

it.each<[string, string, string | undefined, string | undefined]>([
  ['watch match 7.30pm sat', 'Watch match', '2026-12-26', '19:30'],
  ['watch match at 7.30 pm on saturday', 'Watch match', '2026-12-26', '19:30'],
  ['ring gp at 9.15', 'Ring gp', undefined, '09:15'],
  ['lunch with mum at noon tomorrow', 'Lunch with mum', '2026-12-24', '12:00'],
  ['run 7.5 km', 'Run 7.5 km', undefined, undefined],
  ['buy 2.30 worth of stamps', 'Buy 2.30 worth of stamps', undefined, undefined],
  ['holiday 27 dec to 3 jan', 'Holiday 27 dec to 3 jan', '2026-12-27', undefined],
  ['holiday from 27 december until 3 january', 'Holiday from 27 december until 3 january', '2026-12-27', undefined],
  ['conference 5-7 jan', 'Conference 5-7 jan', '2027-01-05', undefined],
  ['call bank before friday', 'Call bank before friday', '2026-12-25', undefined],
  ['call bank by friday', 'Call bank', '2026-12-25', undefined],
])('"add quest %s"', async (said, title, dueDate, dueTime) => {
  const [op] = await ask(`add quest ${said}`);
  expect(op?.type === 'addQuest' && [op.quest.title, op.quest.dueDate, op.quest.dueTime]).toEqual([title, dueDate, dueTime]);
});

it('a score is named as it is on screen', () => {
  const card = (patch: object) => describeSheetOperation({ type: 'checkIn', patch } as SheetOperation, createBlankSheet());
  expect(card({ health: 60, energy: 30 })).toBe('Save check-in (Mindset 60, Energy 30)');
});

it('"laundry is not done" changes nothing when it is not ticked', async () => {
  expect(await ask('laundry is not done')).toEqual([]);
});
