import { expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { plainAdds, plainRequest } from './noKeyChat';

const sheet = { ...createBlankSheet(), skills: [], enemies: [], allies: [], inventory: [], achievements: [] };
const adds = (said: string) => plainAdds(said, sheet, '2026-12-23').length;

it.each([
  ['add buy milk to the list', 'add quest buy milk'],
  ['remind me every tuesday to do the bins', 'remind me every tuesday to do the bins'],
  ['can you remind me on the 24th of december to ring mum please', 'remind me on the 24th of december to ring mum'],
  ['add quests: ring gp and buy milk', 'add quest ring gp\nadd quest buy milk'],
  ['add quests:\n- fish and chips\n- [ring] gp', 'add quest fish and chips\nadd quest [ring] gp'],
])('"%s"', (said, want) => {
  expect(plainRequest(said)).toBe(want);
});

it.each(['remind me how to breathe', 'remind me why i need to stop', 'todo list is massive'])('"%s" stays as they wrote it', (said) => {
  expect(plainRequest(said)).toBe(said);
});

it.each(['my new boss is awful', 'new boss starts monday', 'new friend at work', 'add value to my day', 'make friends', 'create a need for speed'])('"%s" adds nobody and nothing', (said) => {
  expect(adds(said)).toBe(0);
});

it.each(['add friend mum', 'new boss: doubt', 'make me a skill called juggling'])('"%s" is one offer', (said) => {
  expect(adds(said)).toBe(1);
});
