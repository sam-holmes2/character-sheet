import { describe, expect, it } from 'vitest';
import { buildSensitivePattern, sensitiveItemNames } from './sensitiveMode';

describe('CS-166 item-level Sensitive marks', () => {
  it('collects only marked Quests, Skills and Enemies by their shown names', () => {
    const names = sensitiveItemNames({
      quests: [{ title: 'See the GP', sensitive: true }, { title: 'Walk' }],
      skills: [{ name: 'Couples work', sensitive: true }],
      enemies: [{ name: 'Debt (card)', sensitive: true }, { name: 'Doomscroll' }],
    } as never);
    expect(names).toEqual(['See the GP', 'Couples work', 'Debt (card)']);
  });

  it('includes the names on show after a rename, the steps of a Quest and sensitive minions', () => {
    const names = sensitiveItemNames({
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
