import { describe, expect, it } from 'vitest';
import { createBlankSheet } from '../domain/blankSheet';
import { CORE_BESTIARY, CORE_CLASSES } from '../domain/catalogue';
import { catalogueView } from '../domain/catalogueView';
import { toSyncPayload } from '../domain/egress';
import { normalizeV2 } from '../domain/importV1';
import { applyRecord, makeRecord } from '../domain/opLog';
import type { SheetOperation, SheetV2 } from '../domain/types';
import { enemyCardLine, enemyLabel, formatCreatureLabel, skillLabel } from './format';

// CS-244. Fictional rows only ("Lantern Craft" / "Paper Lantern").
const GLOSSARY = structuredClone({ CORE_CLASSES, CORE_BESTIARY });

function saveAll(sheet: SheetV2, ops: SheetOperation[]): SheetV2 {
  return ops.reduce((s, op, i) => applyRecord(s, makeRecord('dev-a', i + 1, op, s,
    `2026-12-21T10:00:${String(i + 1).padStart(2, '0')}.000Z`, '2026-12-21')).sheet, sheet);
}

function reload(sheet: SheetV2): SheetV2 {
  return normalizeV2(JSON.parse(JSON.stringify(toSyncPayload(sheet))));
}

describe('CS-244 custom roster labels', () => {
  it('labels a custom Enemy Custom, never blank, so the phone pin keeps it', () => {
    expect(formatCreatureLabel('')).toBe('Custom');
    expect(formatCreatureLabel('   ')).toBe('Custom');
    expect(formatCreatureLabel('ghost')).toBe('Ghost');
    expect(formatCreatureLabel('mind-flayer')).toBe('Mind Flayer');
    expect(formatCreatureLabel('paper_lantern')).toBe('Paper Lantern');
  });

  it('keeps a reloaded top custom Enemy pinnable and its name on the card line', () => {
    const sheet = reload(saveAll(createBlankSheet('2026-12-21'), [
      { type: 'addEnemy', enemy: { id: 'enemy-paper', name: 'Paper Lantern' } },
      { type: 'updateHeaderConfig', patch: { headerEnemyId: 'enemy-paper' } },
      { type: 'editRosterText', targetKind: 'enemy', id: 'enemy-paper', text: { name: 'Paper Moth', description: 'A made-up flutter.' } },
    ]));
    const view = catalogueView(sheet);
    const pinned = view.enemies.find((e) => e.id === view.headerConfig.headerEnemyId)!;
    expect(pinned.id).toBe('enemy-paper');
    expect(pinned.creatureKey).toBe('');
    // PhonePins and the picker render a pin only when this label is truthy.
    expect(formatCreatureLabel(pinned.creatureKey)).toBe('Custom');
    // A new player sees the name they typed as the title, not "Custom", and the description under it.
    expect(enemyLabel(pinned)).toBe('Paper Moth');
    expect(enemyCardLine(pinned)).toBe('A made-up flutter.');
  });

  it('shows a renamed custom Skill as class Custom with the player name, storage unchanged', () => {
    const saved = reload(saveAll(createBlankSheet('2026-12-21'), [
      { type: 'addSkill', skill: { id: 'skill-lantern', name: 'Lantern Craft' } },
      { type: 'editRosterText', targetKind: 'skill', id: 'skill-lantern', text: { name: 'Lantern Weaving', description: 'An invented knack.' } },
    ]));
    const stored = saved.skills.find((s) => s.id === 'skill-lantern')!;
    const shown = catalogueView(saved).skills.find((s) => s.id === 'skill-lantern')!;

    expect([shown.className, shown.name, shown.description]).toEqual(['Custom', 'Lantern Weaving', 'An invented knack.']);
    expect(skillLabel(shown)).toBe('Lantern Weaving');
    // Display only: the saved row keeps what it was added with.
    expect(stored.className).toBe('Lantern Craft');
    expect(stored.classArtKey).toBe('');

    // Stock Skills keep their glossary class, renamed or not; the glossary is untouched.
    const view = catalogueView(saveAll(saved, [
      ...(!saved.skills.some(s => s.id === 'skill-knight')
        ? [{ type: 'addSkill' as const, skill: { id: 'skill-knight', classArtKey: 'knight', name: 'Knight' } }]
        : []),
      { type: 'editRosterText', targetKind: 'skill', id: 'skill-knight', text: { name: 'Hold the fictional line' } },
    ]));
    const knight = view.skills.find((s) => s.classArtKey === 'knight')!;
    expect([knight.className, knight.name]).toEqual(['Knight', 'Hold the fictional line']);
    expect(skillLabel(knight)).toBe('Knight');
    expect(view.skills.filter((s) => s.className === 'Custom').map((s) => s.id)).toEqual(['skill-lantern']);
    expect({ CORE_CLASSES, CORE_BESTIARY }).toEqual(GLOSSARY);
  });
});
