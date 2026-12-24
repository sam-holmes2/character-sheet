import { expect, it } from 'vitest';
import { createBlankSheet, isUntouchedBlankSheet } from './blankSheet';
import { EMPTY_DRAFT, readDraft, starterSheet } from './starter';

const TODAY = '2026-12-23';
const NOW = new Date(2026, 11, 23, 9);

it('puts the name, first Quest, skill and enemy on a blank sheet', () => {
  const sheet = starterSheet(createBlankSheet(TODAY), { name: ' Robin ', quest: 'Repair the bike', skill: 'bard', enemy: 'wraith' }, TODAY, NOW);
  expect(sheet.name).toBe('Robin');
  // Priority 1 lists it under Now.
  expect(sheet.quests).toMatchObject([{ title: 'Repair the bike', priority: 1 }]);
  expect(sheet.skills).toMatchObject([{ classArtKey: 'bard' }]);
  expect(sheet.enemies).toMatchObject([{ creatureKey: 'wraith' }]);
});

it('leaves out what was skipped, and choices this version does not know', () => {
  const blank = createBlankSheet(TODAY);
  expect(isUntouchedBlankSheet(starterSheet(blank, { ...EMPTY_DRAFT, quest: '  ', skill: 'gone', enemy: 'gone' }, TODAY, NOW))).toBe(true);
});

it('brings a half-finished draft back, and starts empty from a damaged one', () => {
  const draft = { name: 'Robin', quest: 'Repair the bike', skill: 'bard', enemy: '' };
  expect(readDraft(JSON.stringify(draft))).toEqual(draft);
  for (const raw of [null, '{', 'null', '{"name":4}']) expect(readDraft(raw)).toEqual(EMPTY_DRAFT);
});
