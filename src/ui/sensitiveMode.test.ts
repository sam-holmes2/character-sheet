import { describe, expect, it } from 'vitest';
import { sensitiveNames } from '../domain/egress';
import { buildSensitivePattern } from './sensitiveMode';

describe('CS-166 item-level Sensitive marks', () => {
  it('hides a renamed Enemy and a sensitive minion by the names on show', () => {
    const re = buildSensitivePattern(undefined, sensitiveNames({
      quests: [], skills: [],
      enemies: [{ creatureKey: 'werewolf', name: 'Werewolf', playerText: { name: 'Alcohol' }, sensitive: true, minions: [{ id: 'm', name: 'Late drinks', sensitive: true }] }],
    } as never));
    for (const text of ['No Alcohol tonight', 'Skipped late drinks again', 'Beat the Werewolf']) expect(re.test(text), text).toBe(true);
    expect(re.test('Walk the dog')).toBe(false);
  });

  it('knows a name with another apostrophe or a line break in it', () => {
    const re = buildSensitivePattern(undefined, ["Robin's long walk"]);
    expect(re.test('Did Robin’s long\nwalk')).toBe(true);
  });

  it('includes the names on show after a rename, the steps of a Quest and sensitive minions', () => {
    const names = sensitiveNames({
      quests: [{ id: 'q', title: 'Moonlit errand', sensitive: true }, { id: 'q-step', title: 'Buy a lantern', parentId: 'q' }, { id: 'p', title: 'Walk' }],
      skills: [{ classArtKey: '', className: 'First name', name: 'Saved name', playerText: { name: 'Quiet craft' }, sensitive: true }],
      enemies: [
        { creatureKey: 'werewolf', name: 'Werewolf', playerText: { name: 'Alcohol' }, sensitive: true, minions: [{ id: 'a', name: 'One more round' }] },
        { creatureKey: '', name: 'Doomscroll', minions: [{ id: 'b', name: 'Late drinks', sensitive: true }, { id: 'c', name: 'Lunch feed' }] },
      ],
    } as never);
    expect(names).toEqual(expect.arrayContaining(['Moonlit errand', 'Buy a lantern', 'Quiet craft', 'Alcohol', 'One more round', 'Late drinks']));
    for (const shown of ['Walk', 'Doomscroll', 'Lunch feed']) expect(names).not.toContain(shown);
  });

  it('matches a marked name as a whole phrase, regex characters included, and nothing else', () => {
    const re = buildSensitivePattern(undefined, ['Debt (card)', 'GP']);
    expect(re.test('Fight Debt (card) today')).toBe(true);
    expect(re.test('Ask the GP')).toBe(true);
    expect(re.test('GPS watch')).toBe(false);
    expect(re.test('my password')).toBe(true);
    expect(buildSensitivePattern().test('Walk the dog')).toBe(false);
  });
});
