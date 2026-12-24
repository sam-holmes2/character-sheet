import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainAdds, plainRequest } from '../domain/noKeyChat';
import type { SheetV2 } from '../domain/types';

/**
 * "Energy 3/10" is a low day, not nearly nothing.
 * Says it as someone with no AI key would, takes whatever Chat offers, and looks at the sheet afterwards.
 * The builder must not edit this file.
 */
const TODAY = '2026-12-23'; // a Wednesday
const blank = (): SheetV2 => ({ ...createBlankSheet(), quests: [] });

async function offered(said: string, sheet: SheetV2) {
  const adds = plainAdds(said, sheet, TODAY);
  return adds.length ? adds : (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), sheet)).operations;
}
const after = async (said: string, sheet: SheetV2) => applySheetOperations(sheet, await offered(said, sheet), TODAY).sheet;

const latest = async (said: string) => (await after(said, blank())).checkInHistory.at(-1)?.measures;

it.each([
  ['energy 3/10', { energy: 30 }],
  ['energy 3 / 10', { energy: 30 }],
  ['energy 7 out of 10', { energy: 70 }],
  ['energy 4/5', { energy: 80 }],
  ['energy 7.5/10', { energy: 75 }],
  ['energy 10/10', { energy: 100 }],
  ['rest 6/10, energy 65%', { rest: 60, energy: 65 }],
])('"%s" is saved out of 100', async (said, want) => {
  expect(await latest(said)).toMatchObject(want);
});

it.each([['energy 80', 80], ['energy 80/100', 80], ['energy is 65%', 65], ['energy 3', 3]])('"%s" stays as it was', async (said, energy) => {
  expect(await latest(said)).toMatchObject({ energy });
});

it.each(['energy 30/7', 'energy 3/0'])('"%s" is no score, so nothing is offered', async (said) => {
  expect(await offered(said, blank())).toEqual([]);
});

it('the Inbox reads "energy 3/10" the same way', async () => {
  const { operations } = await new LocalDeterministicTriageAdapter(() => TODAY).proposeInboxOperations('energy 3/10', blank());
  expect(applySheetOperations(blank(), operations, TODAY).sheet.checkInHistory.at(-1)?.measures).toMatchObject({ energy: 30 });
});
