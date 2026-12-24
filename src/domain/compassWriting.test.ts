import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { readOffers } from './chatChanges';
import { NEW_MEMORY, type CompassMemory, type Question } from './compass';
import { buildWriting, readWriting, unasked, wantsWriting, withWriting } from './compassWriting';
import { NEW_COMPANION, type Companion } from './companion';

const DAY = '2026-12-23';
const at = '2026-12-01T10:00:00Z';
const fact = (text: string, more = {}) => ({ id: text, text, at, chatId: 'c', said: text, kind: 'other' as const, ...more });
/** Bramble is made up. */
const companion: Companion = { ...NEW_COMPANION, facts: [fact('Plays the banjo badly'), fact('Their aunt Odell is in hospice', { sensitive: true }), fact('Do not mention Fenwick', { kind: 'avoid' as const }), fact('Wren is allergic to walnuts')] };
const sheet = applySheetOperations(createBlankSheet(), readOffers([{ kind: 'value', name: 'Honesty' }, { kind: 'quest', title: 'See the clinic', sensitive: true }], createBlankSheet(), DAY), DAY).sheet;
let n = 0;
const read = (...questions: unknown[]) => readWriting({ questions }, sheet, companion, DAY, () => `c-${n += 1}`);
const answer = (label: string, name = label) => ({ label, change: { kind: 'value', name } });
const good = { mood: 'fire', ask: 'Banjo or bed?', answers: [answer('Banjo', 'Craft'), answer('Bed', 'Calm')] };

describe('questions written about someone', () => {
  it('sends nothing private', () => {
    const sent = buildWriting(sheet, companion, NEW_MEMORY, DAY, '10:00');
    expect(sent).toContain('banjo');
    expect(sent).not.toMatch(/Odell|hospice|Fenwick|walnut|clinic|checkIn/i);
  });

  it('leaves out sheet rows that sound private or heavy, though nobody marked them', () => {
    const add = (c: unknown[], to = sheet) => applySheetOperations(to, readOffers(c, to, DAY), DAY).sheet;
    const full = add([{ kind: 'event', title: 'The funeral for Orla', date: '2020' }, { kind: 'achievement', title: 'Won the pie contest' }, { kind: 'quest', title: 'Stop crying at work' }, { kind: 'quest', title: 'Plant the beans' }]);
    const sent = buildWriting(full, companion, NEW_MEMORY, DAY, '10:00');
    expect(sent).toContain('pie contest');
    expect(sent).toContain('Plant the beans');
    expect(sent).not.toMatch(/Orla|crying/);
  });

  it('keeps a good one', () => {
    expect(read(good)).toMatchObject([{ mode: 'fire', ask: 'Banjo or bed?', choices: [{ label: 'Banjo' }, { label: 'Bed' }] }]);
    expect(read({ mood: 'air', ask: 'Who taught you the banjo?', answers: [], ownHint: 'A name', ownChange: { kind: 'ally', name: '$1', person: true } })).toMatchObject([{ own: { hint: 'A name', slot: '$1' } }]);
  });

  it('drops one that touches something private, risky or heavy, wherever it hides', () => {
    expect(read({ ...good, ask: 'How is Odell?' })).toEqual([]);
    expect(read({ ...good, answers: [answer('Ring Fenwick', 'Craft'), answer('Bed', 'Calm')] })).toEqual([]);
    expect(read({ ...good, answers: [{ label: 'Bake', change: { kind: 'quest', title: 'Walnut cake for Wren' } }, answer('Bed', 'Calm')] })).toEqual([]);
    expect(read({ ...good, ask: 'Why are you so lonely?' })).toEqual([]);
  });

  it('never lets an answer remove, reword or do nothing', () => {
    expect(read({ ...good, answers: [{ label: 'Drop it', change: { kind: 'remove', name: 'Honesty' } }, { label: 'Hit', change: { kind: 'hit', name: 'x', amount: 9 } }] })).toEqual([]);
    expect(read({ ...good, answers: [answer('Honesty'), answer('Bed', 'Calm')] }), 'one is there already, so only one is left').toEqual([]);
    expect(read(null, 'x', { mood: 'steam', ask: 'What?' }, { mood: 'air' })).toEqual([]);
  });

  it('asks Google only when turned on, running low and not lately', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    const four = (['water', 'fire', 'earth', 'air'] as const).flatMap((mode) => [1, 2].map((i): Question & { mode: typeof mode } => ({ id: mode + i, mode, ask: '' })));
    expect(wantsWriting(NEW_MEMORY, now)).toBe(false);
    expect(wantsWriting({ seen: {}, forMe: true }, now)).toBe(true);
    const full: CompassMemory = withWriting({ seen: {}, forMe: true }, four, '2026-12-23T01:00:00Z');
    expect(wantsWriting(full, now)).toBe(false);
    const used = { ...full, seen: { fire1: at } };
    expect(wantsWriting(used, now)).toBe(true);
    expect(wantsWriting({ ...used, writtenAt: '2026-12-23T11:00:00Z' }, now)).toBe(false);
    expect(unasked(withWriting(used, [{ id: 'new', mode: 'air', ask: '' }], at))).toHaveLength(8);
  });
});
