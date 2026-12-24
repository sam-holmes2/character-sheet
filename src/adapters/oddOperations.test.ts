import { expect, it } from 'vitest';
import { describeSheetOperation, modelOperations } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { readOffers } from '../domain/chatChanges';
import type { Quest, SheetOperation } from '../domain/types';

/** A model can send half a change. It must never reach a card, and a card must never stop Chat from drawing. */
const gym = { id: 'gym', title: 'Gym', kind: 'regular', priority: 2, completedDates: [], xpReward: 10, progress: 0, nextDue: '2026-12-23', recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], anchor: '2026-12-23' } } as Quest;
const sheet = { ...createBlankSheet(), quests: [gym] };
const odd = [
  { type: 'shiftQuestOccurrence', questId: 'gym', toDateIso: '2026-12-26' },
  { type: 'shiftQuestOccurrence', questId: 'gym', fromDateIso: 'today', toDateIso: 'tomorrow' },
  { type: 'addQuest', quest: { kind: 'side', title: 'Swim', daysOfWeek: null } },
  { type: 'addQuest', quest: { kind: 'side', title: 'Swim', dueDate: 'soon' } },
  { type: 'addQuest' },
  { type: 'updateQuest', questId: 'gym', patch: { dueDate: 5 } },
  { type: 'checkIn' },
  { type: 'nonsense' },
  null,
];

it('half a change is left out, and the rest of the reply is kept', () => {
  const good = [{ type: 'hitEnemy', enemyId: 'e', deltaHp: -5 }, { type: 'addQuest', quest: { kind: 'side', title: 'Swim' } }];
  // No days at all is still a whole Quest.
  expect(modelOperations([...odd, ...good])).toEqual([{ type: 'addQuest', quest: { kind: 'side', title: 'Swim' } }, ...good]);
});

it.each(odd.filter((op) => op?.type === 'shiftQuestOccurrence' || op?.quest).map((op) => [JSON.stringify(op), op] as const))('a card can be drawn for %s', (_, op) => {
  expect(describeSheetOperation(op as unknown as SheetOperation, sheet, '2026-12-23')).not.toMatch(/undefined|null|Invalid/);
});

it('with AI, a move leaves from the day it is on, so the next one moves once today is done', () => {
  const done = applySheetOperations(sheet, [{ type: 'setQuestDone', questId: 'gym', done: true, dateIso: '2026-12-23' }], '2026-12-23').sheet;
  const ops = readOffers([{ kind: 'move_quest', name: 'Gym', date: '2026-12-26' }], done, '2026-12-23');
  expect(ops).toEqual([{ type: 'shiftQuestOccurrence', questId: 'gym', fromDateIso: '2026-12-25', toDateIso: '2026-12-26' }]);
});

it('a model writing null for what it leaves out still makes the change', () => {
  expect(modelOperations([
    { type: 'toggleQuestDone', questId: 'q1', dateIso: null },
    { type: 'checkIn', patch: { health: 70, clarity: null }, note: null, dateIso: null },
  ])).toEqual([
    { type: 'toggleQuestDone', questId: 'q1' },
    { type: 'checkIn', patch: { health: 70 } },
  ]);
});

it('a change left with nothing in it is not offered, but a Check-in of only words is', () => {
  expect(modelOperations([{ type: 'updateQuest', questId: 'q1', patch: { dueDate: null } }, { type: 'checkIn', patch: { health: null } }])).toEqual([]);
  expect(modelOperations([{ type: 'checkIn', patch: { health: null }, note: 'Slept badly' }])).toEqual([{ type: 'checkIn', patch: {}, note: 'Slept badly' }]);
});
