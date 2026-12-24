import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';
import { occursOn } from '../domain/recurrence';

/** More ways to say a repeat, and the days each falls on over the next four weeks. */
const TODAY = '2026-12-23'; // a Wednesday
const days = Array.from({ length: 28 }, (_, i) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

it.each([
  ['bins every other tuesday', 'Bins', ['2026-12-29', '2027-01-12'], undefined],
  ['bins on tuesdays', 'Bins', ['2026-12-29', '2027-01-05', '2027-01-12', '2027-01-19'], undefined],
  ['bins each tuesday', 'Bins', ['2026-12-29', '2027-01-05', '2027-01-12', '2027-01-19'], undefined],
  ['choir every second tuesday of the month', 'Choir', ['2027-01-12'], undefined],
  ['pay rent on the 1st of the month', 'Pay rent', ['2027-01-01'], undefined],
  ['gym mon wed fri at 7am', 'Gym', ['2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30', '2027-01-01', '2027-01-04', '2027-01-06', '2027-01-08', '2027-01-11', '2027-01-13', '2027-01-15', '2027-01-18'], '07:00'],
])('"%s"', async (said, title, falls, time) => {
  const [op] = (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(`add quest ${said}`, { ...createBlankSheet(), quests: [] })).operations;
  if (op?.type !== 'addQuest' || !op.quest.recurrence) throw new Error('no repeating Quest offered');
  const { recurrence } = op.quest;
  expect([op.quest.title, op.quest.dueTime, days.filter((d) => occursOn(recurrence, d))]).toEqual([title, time, falls]);
});

it('Monday to Friday is five days', async () => {
  const [op] = (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations('add quest walk mon-fri', { ...createBlankSheet(), quests: [] })).operations;
  expect(op).toMatchObject({ quest: { title: 'Walk', recurrence: { weekdays: [1, 2, 3, 4, 5] } } });
});
