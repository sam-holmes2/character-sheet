import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';

/** More ways to say a day, and words around one. */
it.each([
  ['dentist on the 24th of december', 'Dentist', '2026-12-24'],
  ['dentist 24 dec 2027', 'Dentist', '2027-12-24'],
  ['dentist friday morning', 'Dentist', '2026-12-25'],
  ['dentist next tue', 'Dentist', '2026-12-29'],
  ['party 29 feb', 'Party', '2028-02-29'],
  ['dentist tomorrow, bring card', 'Dentist, bring card', '2026-12-24'],
  ['dentist tomorrow morning.', 'Dentist', '2026-12-24'],
  ['read may 5 times', 'Read may 5 times', undefined],
  ['dentist 24 dec 2025', 'Dentist 24 dec 2025', undefined],
])('"%s"', async (said, title, day) => {
  const { operations } = await new LocalDeterministicTriageAdapter(() => '2026-12-23').proposeSheetOperations(`add quest ${said}`, { ...createBlankSheet(), quests: [] });
  expect(operations.map((op) => op.type === 'addQuest' && [op.quest.title, op.quest.dueDate])).toEqual([[title, day]]);
});
