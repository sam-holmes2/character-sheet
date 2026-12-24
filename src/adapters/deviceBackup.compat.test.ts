import { describe, expect, it } from 'vitest';
import { buildBackup, parseBackup } from './deviceBackup';
import { importV1ToV2 } from '../domain/importV1';

import steve from '../domain/demo/steve.json';

// The Steve sheet file is byte-identical to v2.0.2's, so this is the sheet a phone on v2.0.2 holds.
const v202 = (): unknown => importV1ToV2(structuredClone(steve.sheet));

describe('sheets and backups across versions', () => {
  it('a v2.0.2 sheet opens unchanged', () => {
    const sheet = v202();
    expect(importV1ToV2(JSON.parse(JSON.stringify(sheet)))).toEqual(sheet);
    const { json } = buildBackup(sheet, {}, {});
    expect(parseBackup(JSON.parse(json)).sheet).toEqual(sheet);
  });

  it('a backup with minions and enemy art saves and restores them', () => {
    const sheet = v202() as { enemies: Record<string, unknown>[] };
    const base = { id: 'enemy-doubt', name: 'Doubt', creatureKey: 'ghost', rank: 2, hp: 60, priority: 3, element: 'earth', desc: '', counter: '', counterSkillIds: [] };
    sheet.enemies[0] = { ...base, artKey: 'ghost', minions: [{ id: 'm1', name: 'Late-night scrolling' }, { id: 'm2', name: 'A private worry', sensitive: true }] };
    const { json } = buildBackup(sheet, {}, {});
    const back = parseBackup(JSON.parse(json)).sheet as unknown as typeof sheet;
    expect(back.enemies[0]).toMatchObject({ artKey: 'ghost', minions: sheet.enemies[0].minions });
    expect(back).toEqual(sheet);
  });
});
