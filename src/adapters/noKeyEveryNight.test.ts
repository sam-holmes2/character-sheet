import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';

/** "Every night" and its like, which used to make a one-off Quest with the words left in its name. */
const TODAY = '2026-12-23'; // a Wednesday
const read = async (said: string) => {
  const [op] = (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(said, { ...createBlankSheet(), quests: [] })).operations;
  if (op?.type !== 'addQuest') throw new Error('no Quest offered');
  const { title, dueTime, recurrence } = op.quest;
  return [title, dueTime, recurrence && [recurrence.freq, recurrence.interval, recurrence.weekdays]];
};
const daily = ['daily', 1, undefined];

it.each([
  ['remind me to put my phone in the kitchen at 10:30pm every night', 'Put my phone in the kitchen', '22:30', daily],
  ['remind me every night at 10 to read', 'Read', '22:00', daily],
  ['add quest stretch every morning at 7', 'Stretch', '07:00', daily],
  ['add quest check the baby every night at 2', 'Check the baby', '02:00', daily],
  ['add quest meds nightly at 9pm', 'Meds', '21:00', daily],
  ['add quest choir every monday night at 7', 'Choir', '19:00', ['weekly', 1, [1]]],
  ['add quest feed the cat every night at 5', 'Feed the cat', '17:00', daily],
  ['add quest run each weekday morning at half 6', 'Run', '06:30', ['weekly', 1, [1, 2, 3, 4, 5]]],
  ['add quest bins out every tuesday and thursday night', 'Bins out at night', undefined, ['weekly', 1, [2, 4]]],
  ['add quest eat half 1 apple every morning', 'Eat half 1 apple in the morning', undefined, daily],
  // With no time, the part of the day stays in its name.
  ['remind me to read every night', 'Read at night', undefined, daily],
  ['add quest walk every weekday morning', 'Walk in the morning', undefined, ['weekly', 1, [1, 2, 3, 4, 5]]],
  ['add quest floss every other night', 'Floss at night', undefined, ['daily', 2, undefined]],
  ['add quest pills every morning and every night', 'Pills morning and night', undefined, daily],
  ['add quest take pills every single day', 'Take pills', undefined, daily],
])('"%s"', async (said, title, time, repeat) => {
  expect(await read(said)).toEqual([title, time, repeat]);
});

it.each([
  'read every night until friday',
  'read every night except sunday',
  'take meds with food every night, not on sundays',
  'read every night, not sunday',
  'read every night but not friday',
  'read every night starting monday',
  'read every night next week',
  'read every night for two weeks',
  'take meds every morning at 8 and every night at 9',
  'meds at 8 every morning and 9 every night',
  'take drops every morning, noon and night',
])('"%s" is more than one repeat can hold, so no daily Quest', async (said) => {
  const [title, , repeat] = await read(`add quest ${said}`);
  expect(repeat).toBeUndefined();
  expect(title).toBe(said[0].toUpperCase() + said.slice(1));
});

it.each([
  ['add quest watch a night film', 'Watch a night film'],
  ['add quest read every night this week', 'Read every night this week'],
])('"%s" is not a repeat with no end', async (said, title) => {
  expect(await read(said)).toEqual([title, undefined, undefined]);
});

it.each([
  ['gym except friday', 'Gym except friday', undefined, undefined, undefined],
  ['read until friday', 'Read until friday', '2026-12-25', undefined, undefined],
  ['pay rent from friday', 'Pay rent from friday', '2026-12-25', undefined, undefined],
  ['read every day until friday', 'Read until friday', undefined, 'daily', '2026-12-23'],
  ['water plants every day not sunday', 'Water plants not sunday', undefined, 'daily', '2026-12-23'],
  // The first Monday on or after it.
  ['gym every monday starting 5 jan', 'Gym starting 5 jan', undefined, 'weekly', '2027-01-11'],
])('"%s" keeps its limit in its name', async (said, title, due, repeat, next) => {
  const [op] = (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(`add quest ${said}`, { ...createBlankSheet(), quests: [] })).operations;
  if (op?.type !== 'addQuest') throw new Error('no Quest offered');
  expect([op.quest.title, op.quest.dueDate, op.quest.recurrence?.freq, op.quest.nextDue]).toEqual([title, due, repeat, next]);
});
