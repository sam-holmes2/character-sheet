import { describe, expect, it } from 'vitest';
import { sceneFor, timeOfDay } from './modeArt';

describe('header scene follows the clock', () => {
  it('never shows a night scene at midday, whatever the mode', () => {
    const noon = timeOfDay(new Date(2026, 11, 17, 12, 35));
    expect(noon).toBe('day');
    for (const mode of ['Write', 'Pottery', 'Rest', 'Sleep', undefined]) {
      expect(['valley', 'hamlet', 'sunrise-pass']).toContain(sceneFor(mode, noon));
    }
  });
  it('keeps a mode scene painted in the same sky', () => {
    expect(sceneFor('Family', 'day')).toBe('hamlet');
    expect(sceneFor('Studio', 'night')).toBe('night-camp');
    expect(sceneFor('Family', 'night')).toBe('night-camp');
  });
});
