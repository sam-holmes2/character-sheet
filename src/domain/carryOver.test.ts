import { describe, expect, it } from 'vitest';
import { buildBackup, parseBackup } from '../adapters/deviceBackup';
import { carrySportTarget, importV1ToV2, normalizeV2 } from './importV1';
import type { SheetV2 } from './types';

import steve from './demo/steve.json';

// Made-up data only: a sheet from an older private build that set skills aside and saved its sport target under its own name.
const older = () => {
  const sheet = importV1ToV2(structuredClone(steve.sheet)) as SheetV2 & Record<string, unknown>;
  const retired = { ...structuredClone(sheet.skills[0]), id: 'skill-old-roster', className: 'Old class', classArtKey: 'sentinel' };
  return { ...sheet, retiredSkills: [retired], workoutPlan: { liftsPerWeek: 3, climbPerWeek: 2 } as Record<string, unknown> };
};

describe('moving an older private sheet onto the shared app', () => {
  it('keeps skills a roster change set aside, through opening and a backup', () => {
    const sheet = older();
    const opened = normalizeV2(JSON.parse(JSON.stringify(sheet)));
    expect(opened.retiredSkills).toMatchObject(sheet.retiredSkills);
    const { json } = buildBackup(opened, {}, {});
    expect((parseBackup(JSON.parse(json)).sheet as SheetV2).retiredSkills).toEqual(opened.retiredSkills);
  });

  it('carries a sport target saved under its own name over to sportPerWeek', () => {
    expect(carrySportTarget({ liftsPerWeek: 3, climbPerWeek: 2 }, 'climbPerWeek')).toEqual({ liftsPerWeek: 3, climbPerWeek: 2, sportPerWeek: 2 });
    expect(carrySportTarget({ climbPerWeek: 2, sportPerWeek: 4 }, 'climbPerWeek')).toEqual({ climbPerWeek: 2, sportPerWeek: 4 });
    expect(carrySportTarget({ liftsPerWeek: 3 }, 'sportPerWeek')).toEqual({ liftsPerWeek: 3 });
    expect(carrySportTarget({ climbPerWeek: 'two' }, 'climbPerWeek')).toEqual({ climbPerWeek: 'two' });
  });

  it('a sheet without them opens exactly as before', () => {
    const plain = importV1ToV2(structuredClone(steve.sheet));
    expect(normalizeV2(JSON.parse(JSON.stringify(plain)))).toEqual(plain);
  });
});
