import { describe, expect, it } from 'vitest';
import { modelOperations } from '../adapters/ai';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { stockRoster } from './catalogueView';
import { toSyncPayload } from './egress';
import { normalizeV2 } from './importV1';
import { collectUnapplied, sanitizeReplays } from './pendingOps';
import type { SheetV2 } from './types';

// CS-231. Fictional sheet only: the blank starter plus invented rows.
const DAY = '2026-12-22';

function fictionalSheet(): SheetV2 {
  const sheet = createBlankSheet(DAY);
  if (!sheet.skills.length && !sheet.enemies.length) Object.assign(sheet, stockRoster());
  return sheet;
}

function reload(sheet: SheetV2): SheetV2 {
  return normalizeV2(JSON.parse(JSON.stringify(toSyncPayload(sheet))));
}

const apply = (sheet: SheetV2, ops: Parameters<typeof applySheetOperations>[1]) => applySheetOperations(sheet, ops, DAY).sheet;

const APPROVED = [
  { type: 'addSkill', skill: { id: 'skill-fictional-juggling', name: 'Fictional Juggling', description: 'An invented knack.' } },
  { type: 'addEnemy', enemy: { id: 'enemy-fictional-fog', creatureKey: 'ghost', name: 'Made-up Fog' } },
];

describe('CS-231 approved unscored custom Skill and Enemy replay', () => {
  it('preserves both additions when the plugin reads and rewrites its sanitized queue', () => {
    const saved = sanitizeReplays([{ id: 'rp_2026-12-22-roundtrip', ops: APPROVED }]);
    expect(saved[0].ops).toHaveLength(2);
    const read = sanitizeReplays(JSON.parse(JSON.stringify(saved)));
    expect(read).toEqual(saved);
    expect(sanitizeReplays(JSON.parse(JSON.stringify(read)))).toEqual(saved);
  });

  it('survives sanitize, replays twice as one row each, and stays unplaced through normalize and reload', () => {
    const [batch] = sanitizeReplays([{ id: 'rp_2026-12-22-unscored', label: 'u', ops: APPROVED }]);
    expect(batch.ops).toEqual([
      { type: 'addSkill', skill: { ...APPROVED[0].skill, unplaced: true } },
      { type: 'addEnemy', enemy: { ...APPROVED[1].enemy, unplaced: true } },
    ]);

    const start = fictionalSheet();
    const once = apply(start, batch.ops);
    const twice = apply(once, batch.ops);
    expect(twice).toEqual(once);
    expect(twice.skills.filter((s) => s.id === 'skill-fictional-juggling')).toHaveLength(1);
    expect(twice.enemies.filter((e) => e.id === 'enemy-fictional-fog')).toHaveLength(1);

    // A second poll with the batch already applied replays nothing.
    expect(collectUnapplied([batch], [], new Set([batch.id]), new Set()).ops).toEqual([]);

    const back = reload(twice);
    const skill = back.skills.find((s) => s.id === 'skill-fictional-juggling')!;
    const enemy = back.enemies.find((e) => e.id === 'enemy-fictional-fog')!;
    expect(skill).toMatchObject({ name: 'Fictional Juggling', description: 'An invented knack.', unplaced: true, mastery: 0, counterEnemyIds: [] });
    expect(enemy).toMatchObject({ creatureKey: 'ghost', unplaced: true, rank: 1, counterSkillIds: [], playerText: { name: 'Made-up Fog' } });
    expect(enemy.sensitive).toBeUndefined();
    expect(back.skills.slice(0, start.skills.length)).toEqual(start.skills);
    expect(back.enemies.slice(0, start.enemies.length)).toEqual(start.enemies);
    expect(reload(back)).toEqual(back);
  });

  it('rejects forged score and unrelated fields and leaves existing rows unchanged', () => {
    const start = apply(fictionalSheet(), sanitizeReplays([{ id: 'rp_2026-12-22-first', ops: APPROVED }])[0].ops);
    const existingSkill = start.skills.find((s) => s.id === 'skill-fictional-juggling')!;
    const stockEnemy = start.enemies[0];
    const forged = sanitizeReplays([{ id: 'rp_2026-12-22-forged', ops: [
      { type: 'addSkill', skill: { id: 'skill-forged-a', name: 'Forged', mastery: 90 } },
      { type: 'addSkill', skill: { id: 'skill-forged-b', name: 'Forged', importance: 80 } },
      { type: 'addSkill', skill: { id: 'skill-forged-c', name: 'Forged', unplaced: false } },
      { type: 'addSkill', skill: { id: 'skill-forged-d', name: 'Forged', sensitive: true, counterEnemyIds: [stockEnemy.id] } },
      { type: 'addSkill', skill: { id: 'skill-forged-e', name: 'Forged' }, mastery: 90 },
      { type: 'addSkill', skill: { id: 'skill-forged-f', name: 'Forged', classArtKey: 'not-a-class' } },
      { type: 'addSkill', skill: { id: 'bad id', name: 'Forged' } },
      { type: 'addEnemy', enemy: { id: 'enemy-forged-flag', name: 'Forged', unplaced: 'true' } },
      { type: 'addEnemy', enemy: { id: 'enemy-forged-false', name: 'Forged', unplaced: false } },
      { type: 'addEnemy', enemy: { id: 'enemy-forged-rank', name: 'Forged', unplaced: true, rank: 5 } },
      { type: 'addEnemy', enemy: { id: 'enemy-forged-a', name: 'Forged', rank: 5 } },
      { type: 'addEnemy', enemy: { id: 'enemy-forged-b', name: 'Forged', hp: 100, priority: 1 } },
      { type: 'addEnemy', enemy: { id: 'enemy-forged-c', name: 'Forged', counterSkillIds: [existingSkill.id] } },
      { type: 'addEnemy', enemy: { id: 'enemy-forged-d', name: '' } },
    ] }]);
    expect(forged).toEqual([]);

    // A valid add that reuses a live id, or scores its own new row in the same batch, changes nothing that exists.
    const [batch] = sanitizeReplays([{ id: 'rp_2026-12-22-collide', ops: [
      { type: 'addSkill', skill: { id: existingSkill.id, name: 'Renamed by replay', description: 'Overwrite attempt.' } },
      { type: 'addEnemy', enemy: { id: 'enemy-fictional-gloom', name: 'Invented Gloom' } },
      { type: 'setScores', skills: [], enemies: [{ enemyId: 'enemy-fictional-gloom', rank: 5 }] },
    ] }]);
    expect(batch.ops.map((o) => o.type)).toEqual(['addSkill', 'addEnemy']);
    const after = reload(apply(start, batch.ops));
    expect(after.skills).toEqual(start.skills);
    expect(after.enemies.slice(0, start.enemies.length)).toEqual(start.enemies);
    expect(after.enemies.at(-1)).toMatchObject({ id: 'enemy-fictional-gloom', rank: 1, unplaced: true });
  });

  it('stays unplaced until the player chooses the level, and never from a model', () => {
    const start = apply(fictionalSheet(), sanitizeReplays([{ id: 'rp_2026-12-22-place', ops: APPROVED }])[0].ops);
    const importanceOnly = apply(start, [{ type: 'setScores', skills: [{ skillId: 'skill-fictional-juggling', importance: 70 }], enemies: [] }]);
    expect(importanceOnly.skills.find((s) => s.id === 'skill-fictional-juggling')!.unplaced).toBe(true);
    const placed = reload(apply(start, [
      { type: 'adjustSkillMastery', skillId: 'skill-fictional-juggling', mastery: 35 },
      { type: 'setScores', skills: [], enemies: [{ enemyId: 'enemy-fictional-fog', rank: 3 }] },
    ]));
    const skill = placed.skills.find((s) => s.id === 'skill-fictional-juggling')!;
    const enemy = placed.enemies.find((e) => e.id === 'enemy-fictional-fog')!;
    expect(skill.mastery).toBe(35);
    expect(enemy.rank).toBe(3);
    expect(skill).not.toHaveProperty('unplaced');
    expect(enemy).not.toHaveProperty('unplaced');
    expect(modelOperations([...APPROVED] as never).map((o) => o.type)).toEqual([]);
  });
});
