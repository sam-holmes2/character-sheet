import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainAdds, plainRequest } from '../domain/noKeyChat';
import type { SheetV2 } from '../domain/types';

/**
 * Adding a skill, enemy or ally, with the kind said first.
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

const made = async (said: string) => {
  const s = await after(said, { ...blank(), skills: [], enemies: [], allies: [], inventory: [] });
  return [...s.skills.map((x) => `skill ${x.name}`), ...s.enemies.map((x) => `enemy ${x.name}`), ...s.allies.map((x) => `ally ${x.name}`), ...s.inventory.map((x) => `${x.kind} ${x.name}`), ...s.quests.map((x) => `quest ${x.title}`)].map((x) => x.toLowerCase());
};

it.each([
  ['add a skill called chess', 'skill chess'],
  ['new skill chess', 'skill chess'],
  ['add skill: chess', 'skill chess'],
  ['can you add a new skill called night photography please', 'skill night photography'],
  ['add ally mum', 'ally mum'],
  ['add an ally named Odell', 'ally odell'],
  ['add an enemy called doomscrolling', 'enemy doomscrolling'],
  ['add a value: honesty', 'loot honesty'],
  ['add chess as a skill', 'skill chess'],
])('"%s" offers just that', async (said, want) => {
  expect(await made(said)).toEqual([want]);
});

it.each([
  ['add a quest to learn a skill', 'quest learn a skill'],
  ['add quest ask my ally for help', 'quest ask my ally for help'],
])('"%s" is still a Quest', async (said, want) => {
  expect(await made(said)).toEqual([want]);
});

it.each(['add a skill', 'new enemy', 'my new skill is chess i think', 'add'])('"%s" names nothing to add, so nothing is offered', async (said) => {
  expect(await made(said)).toEqual([]);
});
