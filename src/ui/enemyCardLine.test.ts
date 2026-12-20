import { describe, expect, it } from 'vitest';
import { enemyCardLine } from './format';

describe('enemyCardLine', () => {
  it('shows a real name', () => {
    expect(enemyCardLine({ name: 'Never Enough', desc: 'I grasp for more.', creatureKey: 'dragon' })).toBe('Never Enough');
  });
  it('shows the description when the name only repeats the creature', () => {
    expect(enemyCardLine({ name: 'Demon', desc: 'Reducing worth to a flaw.', creatureKey: 'demon' })).toBe('Reducing worth to a flaw.');
    expect(enemyCardLine({ name: ' mind flayer ', desc: 'Analysing.', creatureKey: 'mind-flayer' })).toBe('Analysing.');
  });
  it('shows the description when the name is blank', () => {
    expect(enemyCardLine({ name: '', desc: 'Something.', creatureKey: 'ghost' })).toBe('Something.');
  });
});
