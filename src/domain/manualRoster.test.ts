import { beforeEach, describe, expect, it } from 'vitest';
import { modelOperations } from '../adapters/ai';
import { createBlankSheet } from './blankSheet';
import { CORE_BESTIARY, CORE_CLASSES } from './catalogue';
import { catalogueView, stockRoster } from './catalogueView';
import { toSyncPayload } from './egress';
import { normalizeV2 } from './importV1';
import { applyRecord, makeRecord, materialise, type OpRecord } from './opLog';
import { inverseOf } from './revert';
import type { SheetOperation, SheetV2 } from './types';

// CS-230. Fictional sheet only: the blank starter plus invented rows and notes.
const GLOSSARY = structuredClone({ CORE_CLASSES, CORE_BESTIARY });
const PRIVATE = 'Fictional private note: only seen when unhidden.';

function fictionalSheet(): SheetV2 {
  const sheet = createBlankSheet('2026-12-21');
  if (!sheet.skills.length && !sheet.enemies.length) Object.assign(sheet, stockRoster());
  sheet.enemies = sheet.enemies.map((e) => (e.creatureKey === 'ghost' ? { ...e, desc: PRIVATE, sensitive: true } : e));
  return sheet;
}

let seq = 0;
function save(sheet: SheetV2, op: SheetOperation): { sheet: SheetV2; rec: OpRecord } {
  seq += 1;
  const rec = makeRecord('dev-a', seq, op, sheet, `2026-12-21T10:00:${String(seq).padStart(2, '0')}.000Z`, '2026-12-21');
  return { sheet: applyRecord(sheet, rec).sheet, rec };
}

/** Undo the way the store does: one revert op built from one save's before and after. */
function undo(before: SheetV2, after: SheetV2): SheetV2 {
  const patches = inverseOf(before, after);
  expect(patches).not.toBeNull();
  return save(after, { type: 'revert', patches: patches! }).sheet;
}

/** Reload: sync payload to JSON and back through normalize. */
function reload(sheet: SheetV2): SheetV2 {
  return normalizeV2(JSON.parse(JSON.stringify(toSyncPayload(sheet))));
}

function others<T extends { id: string }>(list: T[], ids: string[]): T[] {
  return list.filter((x) => !ids.includes(x.id));
}

describe('CS-230 manual roster operations', () => {
  beforeEach(() => {
    seq = 0; // each test is one fresh device log, gap-free from seq 1
  });

  it('shows an explicit rename and description of a stock Skill and Enemy after reload, glossary unchanged', () => {
    const start = fictionalSheet();
    const knight = start.skills.find((s) => s.classArtKey === 'knight')!;
    const ghost = start.enemies.find((e) => e.creatureKey === 'ghost')!;
    const zombie = start.enemies.find((e) => e.creatureKey === 'zombie')!;
    const a = save(start, { type: 'editRosterText', targetKind: 'skill', id: knight.id, text: { name: 'Hold the fictional line', description: 'A made-up oath.' } });
    const b = save(a.sheet, { type: 'editRosterText', targetKind: 'enemy', id: zombie.id, text: { name: 'Shambling Doubt', description: 'Invented dread.' } });
    const c = save(b.sheet, { type: 'editRosterText', targetKind: 'enemy', id: ghost.id, text: { name: 'Quiet Ghost' } });

    const view = catalogueView(reload(c.sheet));
    const vKnight = view.skills.find((s) => s.id === knight.id)!;
    const vZombie = view.enemies.find((e) => e.id === zombie.id)!;
    const vGhost = view.enemies.find((e) => e.id === ghost.id)!;
    expect([vKnight.name, vKnight.description]).toEqual(['Hold the fictional line', 'A made-up oath.']);
    expect(vKnight.className).toBe('Knight');
    expect([vZombie.name, vZombie.desc]).toEqual(['Shambling Doubt', 'Invented dread.']);
    // Pre-existing private note: still flagged sensitive, never rewritten by the edit.
    expect(vGhost.name).toBe('Quiet Ghost');
    expect(vGhost.sensitive).toBe(true);
    expect(c.sheet.enemies.find((e) => e.id === ghost.id)!.desc).toBe(PRIVATE);
    expect({ CORE_CLASSES, CORE_BESTIARY }).toEqual(GLOSSARY);

    // Rows nobody edited still show the glossary.
    const plain = view.skills.find((s) => s.classArtKey === 'guardian')!;
    const core = CORE_CLASSES.find((x) => x.classArtKey === 'guardian')!;
    expect([plain.name, plain.description]).toEqual([core.name, core.description]);

    // One Undo per save, newest first, restores exactly the prior sheet.
    const u1 = undo(b.sheet, c.sheet);
    expect(toSyncPayload(u1)).toEqual(toSyncPayload(b.sheet));
    expect(toSyncPayload(undo(a.sheet, b.sheet))).toEqual(toSyncPayload(a.sheet));
    expect(toSyncPayload(undo(start, a.sheet))).toEqual(toSyncPayload(start));
    expect(catalogueView(undo(start, a.sheet)).skills.find((s) => s.id === knight.id)!.name).toBe(CORE_CLASSES[0].name);
  });

  it('creates custom and stock rows with distinct stable ids that survive normalize, display, replay and Undo', () => {
    const start = fictionalSheet();
    const ops: SheetOperation[] = [
      { type: 'addSkill', skill: { name: 'Fictional Juggling', description: 'Keeping three made-up balls up.' } },
      { type: 'addEnemy', enemy: { name: 'Paper Dragon', description: 'An invented foe.' } },
      { type: 'addEnemy', enemy: { creatureKey: 'ghost', name: 'Second Ghost' } },
      { type: 'addEnemy', enemy: { creatureKey: 'ghost', name: 'Second Ghost' } },
    ];
    const records: OpRecord[] = [];
    const steps: SheetV2[] = [start];
    for (const op of ops) {
      const r = save(steps[steps.length - 1], op);
      records.push(r.rec);
      steps.push(r.sheet);
    }
    const end = steps[steps.length - 1];
    const newSkills = end.skills.slice(start.skills.length);
    const newEnemies = end.enemies.slice(start.enemies.length);
    expect(newSkills).toHaveLength(1);
    expect(newEnemies).toHaveLength(3);
    const ids = [...end.skills, ...end.enemies].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    const newIds = [...newSkills, ...newEnemies].map((x) => x.id);

    // Unscored, unlinked, and a stock copy starts from the glossary, never the private note.
    expect(newSkills[0]).toMatchObject({ mastery: 0, counterEnemyIds: [] });
    const copy = newEnemies[1];
    const ghostCore = CORE_BESTIARY.find((e) => e.creatureKey === 'ghost')!;
    expect(copy).toMatchObject({ creatureKey: 'ghost', rank: 1, desc: ghostCore.desc, counterSkillIds: [] });
    expect(copy.sensitive).toBeUndefined();
    expect(JSON.stringify(newEnemies)).not.toContain(PRIVATE);

    // No other record changes.
    expect(others(end.skills, newIds)).toEqual(start.skills);
    expect(others(end.enemies, newIds)).toEqual(start.enemies);

    // Display after reload.
    const view = catalogueView(reload(end));
    expect(view.skills.find((s) => s.id === newSkills[0].id)!.name).toBe('Fictional Juggling');
    expect(view.enemies.find((e) => e.id === newEnemies[0].id)!.desc).toBe('An invented foe.');
    expect(view.enemies.find((e) => e.id === copy.id)!.name).toBe('Second Ghost');
    expect(view.enemies.find((e) => e.id === copy.id)!.desc).toBe(ghostCore.desc);

    // Replay: a second device, duplicated and shuffled records, gives the same sheet once.
    const replayed = materialise({ sheet: toSyncPayload(start), opsCursor: {} }, [...records, ...records].reverse(), null).sheet;
    expect(toSyncPayload(replayed)).toEqual(toSyncPayload(end));
    // Re-applying the same record changes nothing.
    expect(toSyncPayload(applyRecord(end, records[0]).sheet)).toEqual(toSyncPayload(end));

    // Rename the custom row, then Undo just that save.
    const renamed = save(end, { type: 'editRosterText', targetKind: 'skill', id: newSkills[0].id, text: { name: 'Fictional Plate Spinning' } }).sheet;
    expect(catalogueView(reload(renamed)).skills.find((s) => s.id === newSkills[0].id)!.name).toBe('Fictional Plate Spinning');
    expect(toSyncPayload(undo(end, renamed))).toEqual(toSyncPayload(end));

    // Undo each creation in turn, newest first, back to the start.
    let current = end;
    for (let i = steps.length - 1; i > 0; i -= 1) {
      current = undo(steps[i - 1], current);
      expect(toSyncPayload(current)).toEqual(toSyncPayload(steps[i - 1]));
    }
    expect(toSyncPayload(current)).toEqual(toSyncPayload(start));
  });

  it('keeps roster creation and wording out of model output', () => {
    const kept = modelOperations([
      { type: 'addEnemy', enemy: { name: 'Injected' } },
      { type: 'editRosterText', targetKind: 'skill', id: 'skill-knight', text: { name: 'Injected' } },
      { type: 'hitEnemy', enemyId: 'enemy-ghost', deltaHp: -5 },
    ]);
    expect(kept.map((op) => op.type)).toEqual(['hitEnemy']);
  });
});
