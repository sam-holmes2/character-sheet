import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from './belts';
import { createBlankSheet } from './blankSheet';
import { readOffers } from './chatChanges';
import type { SheetV2 } from './types';
import { talkedAbout, whatMatters, type TalkedAbout } from './whatMatters';

const DAY = '2026-12-22';
const put = (sheet: SheetV2, ...changes: unknown[]) => applySheetOperations(sheet, readOffers(changes, sheet, DAY), DAY).sheet;
/** Odette is made up. */
const odette = () => put(createBlankSheet(),
  { kind: 'enemy', custom: true, name: 'The Fog', creature: 'wraith' }, { kind: 'enemy', custom: true, name: 'The Snack Cupboard', creature: 'siren', minions: ['Cereal at midnight'] },
  { kind: 'ally', name: 'Bruno', person: true }, { kind: 'ally', name: 'Juno', person: true },
  { kind: 'value', name: 'Quiet mornings' }, { kind: 'value', name: 'Kindness' });
const hear = (sheet: SheetV2, days: [string, string][]) => days.reduce<readonly TalkedAbout[]>((known, [day, text]) => talkedAbout(known, text, [], sheet, { day, chatId: 'one' }), []);
const shown = (sheet: SheetV2, known: readonly TalkedAbout[], day = DAY) => { const m = whatMatters(sheet, known, day); return [m.enemy?.row.name, m.ally?.row.name, m.value?.row.name]; };

describe('what the sheet brings forward by itself', () => {
  it('is what they talk about, and the usual order when they have not', () => {
    const sheet = odette();
    const usual = shown(sheet, []);
    expect(whatMatters(sheet, [], DAY).ally).toMatchObject({ from: 'usual' });
    const known = hear(sheet, [[DAY, 'had cereal at midnight again, juno laughed. kindness costs nothing']]);
    expect(shown(sheet, known)).toEqual(['The Snack Cupboard', 'Juno', 'Kindness']);
    expect(whatMatters(sheet, known, DAY).ally).toMatchObject({ from: 'chat', why: 'You talked about this today' });
    // A week on, it is as it was.
    expect(shown(sheet, known, '2026-12-29')).toEqual(usual);
  });
  it('leaves a private one alone unless they chose it, or there is nothing else', () => {
    const one = put(createBlankSheet(), { kind: 'need', name: 'Therapy' });
    expect(whatMatters(one, [], DAY).need?.row.name).toBe('Therapy');
    expect(whatMatters(put(one, { kind: 'need', name: 'Sleep' }), [], DAY).need).toMatchObject({ row: { name: 'Sleep' }, from: 'usual' });
  });
  it('shows what the phone Sheet showed before, for a sheet with no chats', () => {
    const base = put(odette(), { kind: 'skill', class: 'bard', name: 'Fiddle' }, { kind: 'skill', class: 'monk', name: 'Rowing' }, { kind: 'need', name: 'Sleep' });
    for (const sheet of [base, put(base, { kind: 'pin', name: 'Rowing' }, { kind: 'pin', name: 'The Fog' }, { kind: 'pin', name: 'Juno' }), put(base, { kind: 'show', name: 'Kindness' }, { kind: 'show', name: 'Fiddle' })]) {
      const { headerConfig: cfg } = sheet;
      const allies = sheet.allies.filter((a) => a.kind !== 'scene');
      const gear = (kind: 'loot' | 'essential') => {
        const items = sheet.inventory.filter((i) => i.kind === kind);
        return items.find((i) => i.id === cfg.headerItemId) ?? [...items].sort((a, b) => a.priority - b.priority || (b.alignment ?? -1) - (a.alignment ?? -1))[0];
      };
      const m = whatMatters(sheet, [], DAY);
      expect([m.skill, m.enemy, m.ally, m.value, m.need].map((x) => x?.row.id)).toEqual([
        (sheet.skills.find((s) => s.id === cfg.avatarSkillId) ?? sheet.skills.find((s) => s.pinned) ?? sortSkillsByFocusPriority(sheet.skills)[0]).id,
        (sheet.enemies.find((e) => e.id === cfg.headerEnemyId) ?? sortEnemiesByThreatPriority(sheet.enemies)[0]).id,
        (allies.find((a) => a.pinnedToHeader) ?? allies[0]).id, gear('loot').id, gear('essential').id,
      ]);
    }
  });
  it('goes by how many days something came up, so one long chat does not take over', () => {
    const sheet = odette();
    expect(shown(sheet, hear(sheet, [['2026-12-20', 'bruno rang'], ['2026-12-21', 'bruno came round'], [DAY, 'juno juno juno'], [DAY, 'and juno again']]))[1]).toBe('Bruno');
  });
  it('never beats what they chose, or brings forward something private', () => {
    const known = hear(odette(), []);
    expect(known).toEqual([]);
    const pinned = put(odette(), { kind: 'pin', name: 'Bruno' });
    expect(whatMatters(pinned, hear(pinned, [[DAY, 'juno rang']]), DAY).ally).toMatchObject({ row: { name: 'Bruno' }, from: 'you' });
    const sheet = odette();
    const heard = hear(sheet, [[DAY, 'the snack cupboard won']]);
    expect(shown(sheet, heard)[0]).toBe('The Snack Cupboard');
    const hidden = put(sheet, { kind: 'private', name: 'The Snack Cupboard' });
    expect(whatMatters(hidden, heard, DAY).enemy?.from).toBe('usual');
    expect(talkedAbout([], 'the snack cupboard won', [], hidden, { day: DAY, chatId: 'one' })).toEqual([]);
  });
  it('needs more than one word of a longer name, and keeps no words', () => {
    const sheet = odette();
    expect(hear(sheet, [[DAY, 'good morning']])).toEqual([]);
    expect(JSON.stringify(hear(sheet, [[DAY, 'I love quiet mornings with toast']]))).not.toMatch(/quiet|toast/i);
  });
});
