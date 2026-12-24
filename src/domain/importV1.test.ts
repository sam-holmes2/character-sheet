import { PlainError } from './plainError';
import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createDemoSheet } from './demoSheet';
import { importV1ToV2, normalizeV2 } from './importV1';
import { createStarterSheet } from './seedSheet';
import type { Quest } from './types';

const DAY = '2026-12-13';
const SAFE = { label: 'Guide', url: 'https://example.com/guide' };
const UNSAFE = { label: 'Click me', url: 'javascript:alert(1)' };

type Rec = Record<string, unknown>;

const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
/** An exported v2 file with some fields replaced by untrusted values. */
const file = (over: Rec = {}): Rec => ({ ...(plain(createStarterSheet(DAY)) as Rec), ...over });
const quest = (over: Rec = {}): Rec => ({
  id: 'q-kite',
  kind: 'side',
  title: 'Mend the kite',
  priority: 2,
  progress: 0,
  xpReward: 20,
  completedDates: [],
  ...over,
});
const importedQuest = (over: Rec): Quest => importV1ToV2(file({ quests: [quest(over)] })).quests[0];

describe('imported sheets are parsed at the boundary', () => {
  it('strips a javascript: link from a v2 file, wrapped or bare, and keeps the safe one', () => {
    const doc = file({ quests: [quest({ links: [UNSAFE, SAFE] }), quest({ id: 'q-2', links: [UNSAFE] })] });
    for (const raw of [doc, { 'cs-state-v1': doc }]) {
      const sheet = importV1ToV2(raw);
      expect(sheet.quests.map((q) => q.links)).toEqual([[SAFE], undefined]);
      expect(sheet.quests.map((q) => q.title)).toEqual(['Mend the kite', 'Mend the kite']);
      expect(JSON.stringify(sheet)).not.toContain('javascript:');
    }
    // The path a stored sheet and a Drive checkpoint take.
    expect(JSON.stringify(normalizeV2(doc))).not.toContain('javascript:');
  });

  it('sanitises links on every kind of v1 quest', () => {
    const links = [UNSAFE, SAFE];
    const sheet = importV1ToV2({
      name: 'Robin',
      mainQuest: { title: 'Build the boat', links },
      sideQuests: [{ id: 's1', title: 'Sand the hull', links }],
      activities: [{ id: 'a1', title: 'Row', links }],
    });
    for (const title of ['Build the boat', 'Sand the hull', 'Row']) {
      expect(sheet.quests.find((q) => q.title === title)?.links, title).toEqual([SAFE]);
    }
    expect(JSON.stringify(sheet)).not.toContain('javascript:');
  });

  it('leaves valid sheets exactly as they were', () => {
    for (const sheet of [createStarterSheet(DAY), createDemoSheet(DAY)]) {
      expect(plain(importV1ToV2(plain(sheet)))).toEqual(plain(sheet));
    }
    expect(importedQuest({ links: [] }).links).toEqual([]); // "no links" is a choice, not a missing value
  });

  it('repairs bad fields without losing the row or its neighbours', () => {
    const sheet = importV1ToV2(
      file({
        quests: [
          null,
          'not a quest',
          quest({ title: 42, priority: 99, progress: '35', xpReward: {}, completedDates: [DAY, 'yesterday', '2026-02-30'], nextDue: 'soon', labels: 'home' }),
          { title: 'No id' },
          quest({ id: 'q-ok' }),
        ],
        xpTotal: 'lots',
        inbox: 'nope',
      }),
    );
    expect(sheet.quests.map((q) => q.id)).toEqual(['q-kite', 'quest-row-4', 'q-ok']);
    expect(sheet.quests[0]).toEqual({
      id: 'q-kite', kind: 'side', title: '42', priority: 5, progress: 35, xpReward: 0, completedDates: [DAY],
    });
    expect(sheet.quests[1]).toMatchObject({ title: 'No id', kind: 'side', completedDates: [] });
    expect(sheet.quests[2]).toEqual(quest({ id: 'q-ok' }));
    expect(sheet.xpTotal).toBe(0);
    expect(sheet.inbox).toEqual([]);
  });

  it('drops a recurrence whose anchor would crash date maths, and the sheet still runs', () => {
    const sheet = importV1ToV2(
      file({ quests: [quest({ kind: 'regular', nextDue: DAY, recurrence: { freq: 'daily', interval: 1, anchor: 'not-a-date' } })] }),
    );
    expect(sheet.quests[0].recurrence).toBeUndefined();
    expect(() => applySheetOperations(sheet, [{ type: 'rollForwardQuests', todayIso: '2026-12-20' }], '2026-12-20')).not.toThrow();
  });

  it('keeps fields it does not know, so a newer export survives a round trip', () => {
    const sheet = importV1ToV2(file({ futureField: { a: 1 }, quests: [quest({ futureQuestField: 'kept' })] }));
    expect(sheet).toMatchObject({ futureField: { a: 1 }, quests: [{ futureQuestField: 'kept' }] });
  });

  it('fills in missing XP, so the next gain is a number', () => {
    const { xpTotal: _xp, xpToNext: _next, level: _level, ...old } = file({}) as Rec;
    const sheet = importV1ToV2(old);
    expect([sheet.level, sheet.xpTotal, sheet.xpToNext].every(Number.isFinite)).toBe(true);
    expect(Number.isFinite(applySheetOperations(sheet, [{ type: 'grantXp', awardId: 'w-1', date: DAY, amount: 10, reason: 'Test' }], DAY).sheet.xpTotal)).toBe(true);
  });

  it('keeps a first-version date that is only a year or a month', () => {
    const sheet = importV1ToV2({
      coreSkills: {}, achievements: [{ id: 'a-1', title: 'First step', dateUnlocked: '2019', importance: 1 }],
      lifeKeyEvents: [{ id: 'e-1', title: 'Moved', date: '2022-06' }], lifePeriods: [{ id: 'p-1', title: 'College', startDate: '2015', endDate: '2018-07' }, { id: 'p-2', title: 'Band', startDate: '2019-13' }],
    });
    const text = JSON.stringify([sheet.achievements, sheet.story]);
    for (const date of ['"2019"', '"2022-06"', '"2015"', '"2018-07"']) expect(text).toContain(date);
    expect(text).not.toContain('2019-13');
  });

  it('takes a quickstart reply that holds only some of the sheet', () => {
    expect(importV1ToV2({ name: 'Bramble', level: 1, skills: [], enemies: { bosses: [] }, allies: [] }).name).toBe('Bramble');
  });

  it('refuses a file that is not a sheet, so it can never replace one with a blank', () => {
    const { version: _version, ...noVersion } = file({ quests: [quest()] });
    for (const raw of [{}, { hello: 'there' }, { name: 'Mira', level: 3 }, { sheet: file({}) }, noVersion]) {
      expect(() => importV1ToV2(raw)).toThrow(PlainError);
    }
    expect(() => importV1ToV2({ ...file({}), version: 3 })).toThrow(/newer version of the app/);
  });

  it('refuses a file that would replace the sheet with an empty or broken one', () => {
    for (const raw of [null, 'text', 7]) expect(() => importV1ToV2(raw)).toThrow();
    expect(() => importV1ToV2({ version: 2 })).toThrow(/quests must be a list/);
    expect(() => importV1ToV2(file({ skills: {} }))).toThrow(/skills must be a list/);
    expect(() => importV1ToV2(file({ checkIn: [] }))).toThrow(/checkIn must be an object/);
  });

  it('does not alter the document it was given', () => {
    const doc = file({ quests: [quest({ links: [UNSAFE], priority: 99 })] });
    const before = plain(doc);
    importV1ToV2(doc);
    expect(doc).toEqual(before);
  });
});
