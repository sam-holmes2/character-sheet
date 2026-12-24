import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';
import type { Quest } from '../domain/types';

/** Words with "done" in them that do not say it is done. */
const quest = (completedDates: string[] = []) => ({ id: 'laundry', title: 'Do the laundry', kind: 'side', priority: 2, completedDates, xpReward: 10, progress: 0 }) as Quest;
const ask = async (said: string, q = quest()) => (await new LocalDeterministicTriageAdapter(() => '2026-12-23').proposeSheetOperations(said, { ...createBlankSheet(), quests: [q] })).operations;

it.each(['need to get the laundry done', 'is the laundry done?', 'laundry done?', 'did i do the laundry', 'did i do the laundry?', 'nearly finished the laundry', 'laundry almost done', "can't get the laundry done", 'once the laundry is done', 'i hope the laundry gets done', 'done with laundry forever'])('"%s" ticks nothing', async (said) => {
  expect(await ask(said)).toEqual([]);
});

it.each(['did my laundry', "we've finished the laundry!", 'finally did the laundry', 'laundry is finished.'])('"%s" ticks it', async (said) => {
  expect(await ask(said)).toEqual([{ type: 'setQuestDone', questId: 'laundry', done: true, dateIso: '2026-12-23' }]);
});

it('a one-off finished last week is not ticked again', async () => {
  expect(await ask('did the laundry', quest(['2026-12-16']))).toEqual([]);
});
