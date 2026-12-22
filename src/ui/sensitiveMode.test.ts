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

  it('matches a marked name as a whole phrase, regex characters included, and nothing else', () => {
    const re = buildSensitivePattern(undefined, ['Debt (card)', 'GP']);
    expect(re.test('Fight Debt (card) today')).toBe(true);
    expect(re.test('Ask the GP')).toBe(true);
    expect(re.test('GPS watch')).toBe(false);
    expect(re.test('my password')).toBe(true);
    expect(buildSensitivePattern().test('Walk the dog')).toBe(false);
  });
});
