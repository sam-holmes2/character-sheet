import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainAdds, plainRequest } from '../domain/noKeyChat';
import type { SheetV2 } from '../domain/types';

/**
 * Asking for something on the list, in the ways people do.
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

const added = async (said: string) => (await after(said, blank())).quests.map((q) => [q.title, q.dueDate, q.dueTime]);
const once = (title: string, day?: string, time?: string) => [[title, day, time]];

it.each([
  ['add buy milk to my list', once('Buy milk')],
  ['todo buy milk', once('Buy milk')],
  ['to do: buy milk', once('Buy milk')],
  ['quest: buy milk', once('Buy milk')],
  ['add quest buy milk pls', once('Buy milk')],
  ['remind me tomorrow to buy milk', once('Buy milk', '2026-12-24')],
  ['remind me at 3pm tomorrow to buy milk', once('Buy milk', '2026-12-24', '15:00')],
  ['remind me on friday to buy milk', once('Buy milk', '2026-12-25')],
])('"%s" offers one Quest', async (said, want) => {
  expect(await added(said)).toEqual(want);
});

it.each(['add quests: ring gp, buy milk, post parcel', 'add these quests: ring gp, buy milk and post parcel', 'add quests\nring gp\nbuy milk\npost parcel'])('"%s" offers three', async (said) => {
  expect((await added(said)).map(([title]) => title)).toEqual(['Ring gp', 'Buy milk', 'Post parcel']);
});

it('one Quest with commas in it stays one', async () => {
  expect((await added('add quest buy milk, eggs and bread')).map(([title]) => title)).toEqual(['Buy milk, eggs and bread']);
});

it.each(['i need to buy milk', 'need to sleep more', 'buy milk', 'my to do list is massive', 'nobody reminds me to do anything'])('"%s" asks for nothing, so nothing is offered', async (said) => {
  expect(await offered(said, blank())).toEqual([]);
});
