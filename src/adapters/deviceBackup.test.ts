import { describe, expect, it } from 'vitest';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { normalizeV2 } from '../domain/importV1';
import { DEFAULT_OUTREACH, NEW_OUTREACH, type Outreach } from '../domain/outreach';
import { buildBackup, mergeRecord, parseBackup, restoreRecord, sheetProblem, withSafetyCopy, type SafetyCopy } from './deviceBackup';

const sheet = (name: string) => ({ ...createBlankSheet('2026-12-22'), name });
const day = (n: number, hour = 9) => new Date(Date.UTC(2026, 11, n, hour));

describe('safety copies', () => {
  it('keeps the sheet an older build left behind, however many days the new build runs', () => {
    let copies: SafetyCopy[] = withSafetyCopy([], sheet('Old build'), 'a.js', day(1));
    copies = withSafetyCopy(copies, sheet('As the update found it'), 'b.js', day(2));
    for (let d = 3; d < 20; d += 1) copies = withSafetyCopy(copies, sheet(`Day ${d}`), 'b.js', day(d));
    const names = copies.map((c) => (c.sheet as { name: string }).name);
    expect(names).toContain('As the update found it');
    expect(names[0]).toBe('Day 19');
    expect(copies.length).toBeLessThanOrEqual(7);
  });

  it('one bad day cannot push out earlier days, but a replacement always gets its own copy', () => {
    let copies = withSafetyCopy([], sheet('Yesterday'), 'a.js', day(1));
    for (let h = 9; h < 20; h += 1) copies = withSafetyCopy(copies, sheet(`Hour ${h}`), 'a.js', day(2, h));
    expect(copies).toHaveLength(2);
    copies = withSafetyCopy(copies, sheet('Before restore'), 'a.js', day(2, 21), true);
    expect((copies[0].sheet as { name: string }).name).toBe('Before restore');
  });
});

describe('sheetProblem', () => {
  it('accepts a whole sheet and refuses one that opening would quietly empty', () => {
    expect(sheetProblem(sheet('Wren'))).toBeNull();
    for (const broken of [null, 'text', {}, { ...sheet('Wren'), version: 3 }, { ...sheet('Wren'), quests: 'broken' }, { ...sheet('Wren'), checkIn: undefined }]) {
      expect(sheetProblem(broken)).not.toBeNull();
    }
  });
});

describe('backup file', () => {
  const chat = { id: 'c1', source: 'app', startedAt: '2026-12-22T09:00:00Z', messages: [{ id: 'm1', from: 'me', text: 'I like climbing', at: '2026-12-22T09:00:00Z' }] };
  const file = () =>
    buildBackup(sheet('Wren'), {
      sheet: sheet('Stale'),
      pendingEdits: 4,
      settings: { geminiKey: 'SECRET-G', claudeKey: 'SECRET-C', provider: 'byo-gemini', pushRelayUrl: 'https://x/?t=SECRET-U', nested: { accessToken: 'SECRET-T', kept: 1 } },
      'chat:c1': chat,
    }, { 'cs-own-sheet': '1' }, day(22));

  it('carries sheet, chats and settings but no key, token or address', () => {
    const { json, filename } = file();
    expect(json).not.toContain('SECRET');
    expect(filename).toBe('character-sheet-backup-wren-2026-12-22.json');
    const back = parseBackup(JSON.parse(json));
    expect(back.sheet.name).toBe('Wren');
    expect(back.records['chat:c1']).toEqual(chat);
    expect(back.records.settings).toEqual({ provider: 'byo-gemini', nested: { kept: 1 } });
    expect(back.records).not.toHaveProperty('sheet');
    expect(back.prefs).toEqual({ 'cs-own-sheet': '1' });
  });

  it('brings back minions and a boss of their own, picture and all', () => {
    const { sheet: before } = applySheetOperations(sheet('Wren'), [
      { type: 'addEnemy', enemy: { id: 'enemy-hoarder', name: 'The Craft Hoarder', artKey: 'dragon' } },
      { type: 'upsertMinion', enemyId: 'enemy-hoarder', minion: { id: 'minion-glue', name: 'A third glue gun' } },
    ], '2026-12-22');
    const back = normalizeV2({ ...parseBackup(JSON.parse(buildBackup(before, {}, {}, day(22)).json)).sheet });
    expect(back.enemies).toEqual(before.enemies);
    expect(back.enemies[0]).toMatchObject({ name: 'The Craft Hoarder', artKey: 'dragon', minions: [{ id: 'minion-glue', name: 'A third glue gun' }] });
  });

  it('still reads a plain sheet file, and refuses a broken or newer backup', () => {
    expect(parseBackup(sheet('Plain')).sheet.name).toBe('Plain');
    expect(() => parseBackup({ ...JSON.parse(file().json), sheet: { version: 2 } })).toThrow();
    expect(() => parseBackup({ ...JSON.parse(file().json), version: 2 })).toThrow(/newer/);
  });

  it('what the sheet knows about its player comes back, even over a fresh start', () => {
    const fact = (id: string, at: string) => ({ id, text: `Fact ${id}`, at, chatId: 'c1', said: 'Their words' });
    const old = { style: 'Kind friend', facts: [fact('f1', '2026-12-01')], interview: 'done', chatId: 'c1' };
    expect(mergeRecord({ style: '', facts: [], interview: 'none' }, old)).toEqual(old);
    const mine = { style: 'Coach', facts: [fact('f2', '2026-12-20')], interview: 'active' };
    expect(mergeRecord(mine, old)).toEqual({ ...mine, facts: [fact('f1', '2026-12-01'), fact('f2', '2026-12-20')], chatId: 'c1' });
  });

  it('how often it messages comes back on a new phone, which is still asked before anything pops up', () => {
    const chosen = { ...DEFAULT_OUTREACH, everyDays: 2, from: '12:00' };
    const back = (existing: unknown, restored: unknown) => restoreRecord('outreach', existing, restored) as Outreach;
    expect(back(NEW_OUTREACH, { ...NEW_OUTREACH, asked: true, prefs: chosen })).toMatchObject({ asked: false, prefs: chosen });
    // They had turned messages off, so there is nothing to ask.
    expect(back(NEW_OUTREACH, { ...NEW_OUTREACH, asked: true, prefs: { ...chosen, on: false } })).toMatchObject({ asked: true, prefs: { on: false } });
    // An answer already given on this phone wins, and an older backup without the choice changes nothing.
    const mine = { ...NEW_OUTREACH, asked: true, prefs: { ...DEFAULT_OUTREACH, everyDays: 7 } };
    expect(back(mine, { ...NEW_OUTREACH, asked: true, prefs: chosen }).prefs.everyDays).toBe(7);
    expect(back(NEW_OUTREACH, {})).toEqual(NEW_OUTREACH);
  });

  it('restoring never removes a key or a message already on the device', () => {
    expect(mergeRecord({ geminiKey: 'mine', provider: 'a' }, { provider: 'b', extra: 1 })).toEqual({ geminiKey: 'mine', provider: 'a', extra: 1 });
    const newer = { ...chat, messages: [{ id: 'm2', from: 'ai', text: 'Hello', at: '2026-12-22T10:00:00Z' }] };
    expect((mergeRecord(newer, chat) as typeof chat).messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });
});
