import { describe, expect, it } from 'vitest';
import { describeSheetOperation } from '../adapters/ai';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { describeOffer } from './chatChanges';
import { changesFor, COMPASS_MODES, fill, NEW_MEMORY, nextRound, usable, type Change, type Question, type Step } from './compass';
import { builtIn } from './compassQuestions';
import { createDemoSheet } from './demoSheet';
import { isSensitive } from './recall';
import type { SheetV2 } from './types';

const DAY = '2026-12-23';
const NOW = Date.parse(`${DAY}T12:00:00Z`);
const steve = () => createDemoSheet(DAY);
const said = (add: Change[], sheet: SheetV2) => { const ops = changesFor(add, sheet, DAY); return ops.map((op) => describeOffer(op, ops, sheet) ?? describeSheetOperation(op, sheet)); };

/** Every way through a question, with the words typed along the way. */
function endings(step: Step, words: string[] = ['the blue kite', '2019']): Change[][] {
  const own = step.own;
  const typed = own ? [...(own.add ? [fill(own.add, own.slot, own.slot === '$2' ? words[1] : words[0])] : []), ...(own.then ? endings(fill(own.then, own.slot, words[0]), words) : [])] : [];
  return [...(step.choices ?? []).flatMap((c) => (c.then ? endings(c.then, words) : c.add ? [c.add] : [])), ...typed];
}
const askedIn = (step: Step): string[] => [step.ask, ...(step.choices ?? []).flatMap((c) => [c.label, c.say ?? '', ...(c.then ? askedIn(c.then) : [])]), step.own?.hint ?? '', ...(step.own?.then ? askedIn(step.own.then) : [])];

describe('the built-in questions', () => {
  it('puts the picture they tapped on the sheet, for every ally in every mood', () => {
    const allies = (step: Step): Change[] => [...(step.choices ?? []).flatMap((c) => [...(c.add ?? []), ...(c.then ? allies(c.then) : [])]), ...(step.own?.add ?? [])].filter((c) => c.kind === 'ally');
    const all = COMPASS_MODES.flatMap((m) => builtIn(m, createBlankSheet(), DAY).flatMap(allies));
    expect(all.length).toBeGreaterThan(10);
    for (const c of all) expect(changesFor([fill(c, '$1', 'Biscuit')], createBlankSheet(), DAY)).toMatchObject([{ ally: { artKey: c.picture } }]);
  });

  it('lets every sidekick be named, or keep its general name, as an ally with its own picture', () => {
    const sidekick = builtIn('water', createBlankSheet(), DAY).find((q) => q.id === 'w-sidekick')!;
    for (const c of sidekick.choices!) for (const name of ['Biscuit', c.then!.own!.plain!]) {
      const ops = changesFor(fill(c.then!.own!.add!, '$1', name), createBlankSheet(), DAY);
      expect(ops).toMatchObject([{ type: 'upsertAlly', ally: { name, artKey: c.picture!.picture } }]);
    }
  });

  for (const [name, sheet] of [['a blank sheet', createBlankSheet()], ['a full one', steve()]] as const) {
    it(`every answer really changes ${name}, in words with no gaps left in them`, () => {
      for (const mode of COMPASS_MODES) for (const raw of builtIn(mode, sheet, DAY)) {
        // Too many answers are cut to a few by chance, so look several times.
        for (const chance of [0, 0.3, 0.6, 0.99]) {
        const q = usable(raw, sheet, DAY, () => chance);
        for (const add of q ? endings(q) : []) {
          const lines = said(add, sheet);
          expect(lines.length, `${q!.id} ${JSON.stringify(add)}`).toBeGreaterThan(0);
          expect(lines.join(' '), q!.id).not.toMatch(/\$\d|undefined|already gone/);
          expect(applySheetOperations(sheet, changesFor(add, sheet, DAY), DAY).sheet, `${q!.id} ${lines}`).not.toEqual(sheet);
        }
        }
      }
    });
  }

  it('fill at least two rounds of every mood on a blank sheet, and one gentle round on a hard day', () => {
    for (const mode of COMPASS_MODES) {
      const all = builtIn(mode, createBlankSheet(), DAY);
      expect(new Set(all.map((q) => q.id)).size).toBe(all.length);
      expect(all.length).toBeGreaterThanOrEqual(10);
      expect(all.filter((q) => q.soft).length, mode).toBeGreaterThanOrEqual(3);
    }
  });

  it('never bring up anything sensitive', () => {
    for (const mode of COMPASS_MODES) for (const q of builtIn(mode, steve(), DAY)) for (const t of askedIn(q)) if (!t.includes('“')) expect(isSensitive(t), t).toBe(false);
  });
});

describe('a round', () => {
  const round = (mode: 'water' | 'fire', sheet: SheetV2, more: Partial<Parameters<typeof nextRound>[1]> = {}) =>
    nextRound(builtIn(mode, sheet, DAY), { sheet, memory: NEW_MEMORY, mode, hardDay: false, todayIso: DAY, nowMs: NOW, ...more });

  it('does not ask again what was just answered', () => {
    const first = round('water', createBlankSheet());
    expect(first).toHaveLength(5);
    const seen = Object.fromEntries(first.map((q) => [q.id, new Date(NOW - 60_000).toISOString()]));
    const next = round('water', createBlankSheet(), { memory: { seen } });
    expect(next.filter((q) => seen[q.id])).toEqual([]);
    expect(next.length).toBeGreaterThanOrEqual(3);
  });

  it('still has something to ask when everything has been answered', () => {
    const sheet = createBlankSheet();
    const seen = Object.fromEntries(builtIn('fire', sheet, DAY).map((q) => [q.id, new Date(NOW - 60_000).toISOString()]));
    expect(round('fire', sheet, { memory: { seen } })).toHaveLength(3);
  });

  it('only asks gentle things on a hard day, and fewer of them', () => {
    const written: (Question & { mode: 'fire' })[] = [{ id: 'c1', mode: 'fire', ask: 'Why did you stop?', own: { hint: '', slot: '$1', add: [{ kind: 'quest', title: '$1' }] } }];
    const asked = round('fire', steve(), { hardDay: true, memory: { seen: {}, forMe: true, written } });
    expect(asked.length).toBe(3);
    expect(asked.every((q) => q.soft)).toBe(true);
  });

  it('never offers what is on the sheet already', () => {
    const sheet = createBlankSheet();
    const q: Question = { id: 'x', ask: '', choices: ['Honesty', 'Hope', 'Calm'].map((name) => ({ label: name, add: [{ kind: 'value', name }] })) };
    const next = applySheetOperations(sheet, changesFor([{ kind: 'value', name: 'Hope' }], sheet, DAY), DAY).sheet;
    expect(usable(q, next, DAY)?.choices?.map((c) => c.label)).toEqual(['Honesty', 'Calm']);
  });

  it('leaves out private quests and enemies', () => {
    const sheet = steve();
    const hidden = { ...sheet, quests: sheet.quests.map((x) => ({ ...x, sensitive: true })), enemies: sheet.enemies.map((x) => ({ ...x, sensitive: true })) };
    expect(builtIn('fire', hidden, DAY).filter((q) => /^f-(waiting|top)/.test(q.id))).toEqual([]);
  });
});

it('puts their words in, whatever is in them, and leaves the next gap alone', () => {
  const step: Step = { ask: 'When?', own: { hint: '', slot: '$2', add: [{ kind: 'event', title: 'Met $1', date: '$2' }] } };
  expect(fill(step, '$1', 'Al "$2" $& B').own).toMatchObject({ slot: '$2', add: [{ title: 'Met Al "$2" $& B' }] });
});
