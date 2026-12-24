import { expect, it } from 'vitest';
import { CORE_BESTIARY, CORE_CLASSES } from './catalogue';
import { PLAIN_ENEMY, PLAIN_SKILL } from './plainWords';

it('explains every shared skill and enemy in a few everyday words, and nothing that has gone', () => {
  expect(Object.keys(PLAIN_SKILL).sort()).toEqual(CORE_CLASSES.map((c) => c.classArtKey).sort());
  expect(Object.keys(PLAIN_ENEMY).sort()).toEqual(CORE_BESTIARY.map((e) => e.creatureKey).sort());
});
