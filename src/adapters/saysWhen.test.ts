import { expect, it } from 'vitest';
import { describeSheetOperation, LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';
import { plainRequest } from '../domain/noKeyChat';
import { dueAt, splitDoNowUpcoming } from '../domain/questSchedule';
import { laterLabel } from '../ui/workbench/QuestBoard';
import type { Quest } from '../domain/types';

/** What a card and the Later list say about when, so a dentist at 3pm is never shown at 1.30pm or with no day at all. */
const TODAY = '2026-12-23';
const quest = (over: Partial<Quest>) => ({ id: 'q', title: 'Dentist', kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over }) as Quest;
const sheet = { ...createBlankSheet(), quests: [quest({ id: 'l', title: 'Laundry', dueDate: TODAY })] };

it.each([
  ['add quest dentist 24 dec at 3pm', 'Add side quest "Dentist" at 15:00 on Thu 24 Dec'],
  ['add quest bins every other tuesday', 'Add side quest "Bins", every other tuesday, from Tue 29 Dec'],
  ['add quest gym mon wed fri', 'Add side quest "Gym", every monday, wednesday, friday, from Wed 23 Dec'],
  ['add quest buy milk', 'Add side quest "Buy milk"'],
  ['move laundry to friday', 'Move "Laundry" from Wed 23 Dec to Fri 25 Dec'],
])('"%s" is offered as %s', async (said, card) => {
  const { operations } = await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), sheet);
  expect(operations.map((op) => describeSheetOperation(op, sheet))).toEqual([card]);
});

const later = (...quests: Quest[]) => splitDoNowUpcoming(quests, `${TODAY}T09:00`).upcoming.map((i) => laterLabel(dueAt(i), TODAY));

it('Later gives the time it is due, though it moves to Now earlier', () => {
  expect(later(quest({ dueDate: '2026-12-24', dueTime: '15:00' }))).toEqual(['Tomorrow 15:00']);
  expect(later(quest({ dueDate: TODAY, dueTime: '15:00', leadMinutes: 30 }))).toEqual(['Today 15:00']);
  expect(later(quest({ dueDate: '2026-12-26', dueTime: '15:00' }))).toEqual(['Sat 26 15:00']);
  expect(later(quest({ dueDate: '2026-12-25', leadMinutes: 60 }))).toEqual(['Fri 25']);
  expect(splitDoNowUpcoming([quest({ dueDate: TODAY, dueTime: '15:00' })], `${TODAY}T13:30`).doNow).toHaveLength(1);
});

it('Later is in the order the times say', () => {
  expect(later(quest({ id: 'a', dueDate: '2026-12-24', dueTime: '15:00', leadMinutes: 600 }), quest({ id: 'b', dueDate: '2026-12-24', dueTime: '09:00', leadMinutes: 0 }))).toEqual(['Tomorrow 09:00', 'Tomorrow 15:00']);
});
