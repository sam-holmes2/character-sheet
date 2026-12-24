import { describe, expect, it } from 'vitest';
import { applySheetOperations } from '../domain/actions';
import { inverseOf } from '../domain/revert';
import { createStarterSheet } from '../domain/seedSheet';
import type { SheetOperation, SheetV2 } from '../domain/types';
import { withWorkout, patchWorkoutPlan, type SavedWorkout } from '../domain/workout';
import { driveWords } from './driveWords';
import { MemoryDriveOpTransport, MemoryOpSyncStore, OpSyncEngine } from './opSync';
// @ts-expect-error The released v2.0.4, bundled as plain JavaScript.
import * as v204 from '../../tests/fixtures/sync-v2.0.4.mjs';

const DAY = '2026-12-13';
const at = (minute: number) => `${DAY}T10:${String(minute).padStart(2, '0')}:00.000Z`;
const quest = (id: string, title = id): SheetOperation => ({ type: 'addQuest', quest: { id, kind: 'side', title } });

class Device {
  private constructor(readonly engine: OpSyncEngine, public sheet: SheetV2) {}
  static async open(drive: MemoryDriveOpTransport): Promise<Device> {
    const sheet = createStarterSheet(DAY);
    const device = new Device(await OpSyncEngine.open(new MemoryOpSyncStore(), drive, sheet), sheet);
    await device.sync();
    return device;
  }
  do(op: SheetOperation, minute: number): void { this.sheet = this.engine.record(this.sheet, op, at(minute), DAY).sheet; }
  replace(sheet: SheetV2): void { this.engine.rebase(sheet); this.sheet = sheet; }
  async sync() {
    const result = await this.engine.sync(this.sheet);
    this.sheet = this.engine.rebuild(this.sheet);
    return result;
  }
  ids(): string[] { return this.sheet.quests.map((q) => q.id); }
}
async function pair() {
  const drive = new MemoryDriveOpTransport();
  return { drive, a: await Device.open(drive), b: await Device.open(drive) };
}

describe('sync never loses or changes what someone entered', () => {
  it('a restore is not partly undone by changes already in the shared copy', async () => {
    const { a, b } = await pair();
    b.do(quest('kite'), 1);
    await b.sync();
    a.replace({ ...createStarterSheet(DAY), name: 'Mira' });
    for (const d of [a, b, a]) await d.sync();
    for (const d of [a, b]) {
      expect(d.sheet.name).toBe('Mira');
      expect(d.ids()).not.toContain('kite');
    }
  });

  it('a restore replaces what other devices had synced, and still gets what they had not, as the message before it says', async () => {
    const { drive, a, b } = await pair();
    const c = await Device.open(drive);
    b.do(quest('ribbon'), 1); // synced, though the restoring device never saw it
    await b.sync();
    b.do(quest('kite'), 2); // never sent before the restore
    drive.writeCheckpoint = async () => false; // a sync cut off partway: sent, but not in the shared copy
    c.do(quest('string'), 3);
    await c.sync();
    drive.writeCheckpoint = MemoryDriveOpTransport.prototype.writeCheckpoint;
    const kept: Partial<SheetV2>[] = [];
    a.engine.onReplacing = async (sheet) => void kept.push(sheet);
    a.replace({ ...createStarterSheet(DAY), name: 'Mira' });
    for (const d of [a, b, c, a, b, c]) await d.sync();
    expect(kept).toHaveLength(1); // the shared sheet this device never saw is kept, once
    expect(kept[0].quests?.map((q) => q.id)).toContain('ribbon');
    for (const d of [a, b, c]) {
      expect(d.sheet.name).toBe('Mira');
      expect(d.ids()).toEqual(expect.arrayContaining(['kite', 'string']));
      expect(d.ids()).not.toContain('ribbon');
    }
  });

  it('a restore made while a sync is running is kept, wherever the sync had got to', async () => {
    for (const step of ['readCheckpoint', 'listShards', 'readShard', 'writeCheckpoint'] as const) {
      const { drive, a, b } = await pair();
      b.do(quest('kite'), 1);
      const write = drive.writeCheckpoint.bind(drive);
      drive.writeCheckpoint = async () => false;
      await b.sync();
      drive.writeCheckpoint = write;
      const real = (drive[step] as (...args: unknown[]) => Promise<unknown>).bind(drive);
      let restored = false;
      (drive as unknown as Record<string, unknown>)[step] = async (...args: unknown[]) => {
        const out = await real(...args);
        if (!restored) {
          restored = true;
          a.replace({ ...createStarterSheet(DAY), name: 'Mira' });
        }
        return out;
      };
      await a.sync();
      expect(restored, step).toBe(true);
      expect(a.sheet.name, step).toBe('Mira');
      await a.sync();
      await b.sync();
      expect([a.sheet.name, b.sheet.name], step).toEqual(['Mira', 'Mira']);
    }
  });

  it('never takes in, or writes over, a sheet from a newer version', async () => {
    const { drive, a } = await pair();
    const held = JSON.parse((await drive.readCheckpoint())!.text) as { payload: { sheet: { version: number } } };
    held.payload.sheet.version = 3;
    await drive.writeCheckpoint(JSON.stringify(held), (await drive.readCheckpoint())!.etag);
    a.do(quest('kite'), 1);
    const result = await a.sync();
    expect(a.sheet.version).toBe(2);
    expect(a.ids()).toContain('kite');
    expect(driveWords(result.error, true, true)).toContain('Update the app here');
    a.replace(createStarterSheet(DAY));
    await a.sync();
    expect((await drive.readCheckpoint())!.text).toContain('"version":3');
  });

  const broken: [string, (text: string) => string][] = [
    ['is not JSON', (text) => text.slice(0, 200)],
    ['has no sheet', (text) => { const held = JSON.parse(text); delete held.payload.sheet; return JSON.stringify(held); }],
    ['has no sheet or counts', () => JSON.stringify({ v: 1, enc: 'none', payload: {} })],
  ];
  it.each(broken)('a restore mends a shared copy that %s', async (_name, damage) => {
    const { drive, a, b } = await pair();
    b.do(quest('kite'), 1);
    await b.sync();
    const held = (await drive.readCheckpoint())!;
    await drive.writeCheckpoint(damage(held.text), held.etag);
    expect((await a.sync()).status).toBe('saved-locally');
    a.replace({ ...createStarterSheet(DAY), name: 'Mira' });
    a.do(quest('string'), 2); // made after the restore, so it stays
    for (const d of [a, b, a]) expect((await d.sync()).status).toBe('synced');
    for (const d of [a, b]) {
      expect(d.sheet.name).toBe('Mira');
      expect(d.ids()).toContain('string');
      expect(d.ids()).not.toContain('kite');
    }
    b.do(quest('ribbon'), 3); // the other device is not shut out afterwards
    for (const d of [b, a]) await d.sync();
    expect(a.ids()).toContain('ribbon');
  });

  it('a restore never writes over a shared copy kept in a newer form', async () => {
    const { drive, a } = await pair();
    const held = (await drive.readCheckpoint())!;
    await drive.writeCheckpoint(held.text.replace('"v":1', '"v":2'), held.etag);
    a.replace(createStarterSheet(DAY));
    expect(driveWords((await a.sync()).error, true, true)).toContain('Update the app here');
    expect((await drive.readCheckpoint())!.text).toContain('"v":2');
  });

  it('one line it can never read does not make it read every later file again', async () => {
    const { drive, b } = await pair();
    b.do(quest('kite'), 1);
    await b.sync();
    const [name, file] = [...drive.files.entries()][0];
    await drive.appendShard('ops-before.jsonl', ['']);
    const early = drive.files.get('ops-before.jsonl')!;
    drive.files.set('ops-before.jsonl', { ...early, modified: '000000000000' });
    drive.files.set(name, { ...file, text: file.text + file.text.replace('"addQuest"', '"addMarvel"').replace(/"seq":\d+/, '"seq":99') });
    const read: string[] = [];
    const real = drive.readShard.bind(drive);
    drive.readShard = async (n) => { read.push(n); return real(n); };
    const c = await Device.open(drive);
    expect(read).toContain('ops-before.jsonl');
    read.length = 0;
    await c.sync();
    expect(read).toContain(name);
    expect(read).not.toContain('ops-before.jsonl');
  });

  it('reads a change it did not understand again, once it can', async () => {
    const { drive, a, b } = await pair();
    drive.writeCheckpoint = async () => false;
    b.do(quest('kite'), 1);
    b.do(quest('string'), 2);
    await b.sync();
    const [name, file] = [...drive.files.entries()][0];
    drive.files.set(name, { ...file, text: file.text.replace('"addQuest"', '"addMarvel"') });
    await a.sync();
    expect(a.ids()).not.toContain('string');
    drive.files.set(name, file); // the same file, as an updated app reads it
    await a.sync();
    expect(a.ids()).toEqual(expect.arrayContaining(['kite', 'string']));
  });

  it('two devices marking the same thing private, or pinning it, agree', async () => {
    const { a, b } = await pair();
    a.do(quest('kite'), 1);
    a.do({ type: 'upsertAlly', ally: { id: 'rowan', kind: 'ally', name: 'Rowan', artKey: 'FoxRed', description: '' } }, 2);
    await a.sync();
    await b.sync();
    for (const [d, m] of [[a, 3], [b, 4]] as const) {
      d.do({ type: 'toggleSensitive', targetKind: 'quest', id: 'kite' }, m);
      d.do({ type: 'togglePin', targetKind: 'quest', id: 'kite' }, m + 2);
      d.do({ type: 'togglePinAlly', allyId: 'rowan' }, m + 4);
    }
    for (const d of [a, b, a]) await d.sync();
    for (const d of [a, b]) {
      expect(d.sheet.quests.find((q) => q.id === 'kite')).toMatchObject({ sensitive: true, pinned: true });
      expect(d.sheet.allies.find((x) => x.id === 'rowan')?.pinnedToHeader).toBe(true);
    }
  });

  it('a change on a device whose clock is behind still comes after what it changed', async () => {
    const { a, b } = await pair();
    a.do(quest('kite'), 30);
    await a.sync();
    await b.sync();
    b.do({ type: 'updateQuest', questId: 'kite', patch: { title: 'Mended' } } as SheetOperation, 5);
    b.do({ type: 'removeQuest', questId: 'kite' }, 4);
    b.do(quest('string'), 3);
    b.do({ type: 'removeQuest', questId: 'string' }, 2);
    for (const d of [b, a, b]) await d.sync();
    const late = await Device.open(new MemoryDriveOpTransport());
    late.do(quest('spool'), 9);
    late.do({ type: 'removeQuest', questId: 'spool' }, 8);
    expect(late.engine.rebuild(late.sheet).quests.map((q) => q.id)).not.toContain('spool');
    for (const d of [a, b]) for (const id of ['kite', 'string']) expect(d.ids()).not.toContain(id);
  });

  it('a change that arrives late goes in its place, not on top of a newer one', async () => {
    const { drive, a, b } = await pair();
    a.do(quest('kite'), 1);
    await a.sync();
    await b.sync();
    b.do({ type: 'checkIn', patch: { energy: 20 }, dateIso: DAY, only: true }, 2);
    b.do({ type: 'setQuestDone', questId: 'kite', dateIso: DAY, done: true }, 3);
    a.do({ type: 'checkIn', patch: { energy: 80 }, dateIso: DAY, only: true }, 4);
    a.do({ type: 'removeQuest', questId: 'kite' }, 5);
    await a.sync(); // the shared copy now holds the later changes
    for (const d of [b, a]) await d.sync();
    for (const d of [a, b, await Device.open(drive)]) {
      expect(d.sheet.checkInHistory.find((h) => h.date === DAY)?.measures.energy).toBe(80);
      expect(d.sheet.questBin?.find((q) => q.id === 'kite')?.quest.completedDates).toEqual([DAY]);
    }
  });

  it('keeps only about two weeks of changes to put late ones in place', async () => {
    const { a, b } = await pair();
    const day = (n: number) => new Date(Date.UTC(2026, 9, 1 + n, 9)).toISOString();
    for (let n = 0; n < 60; n += 1) a.sheet = a.engine.record(a.sheet, quest(`q${n}`), day(n), DAY).sheet;
    await a.sync();
    await b.sync();
    expect((a.engine as unknown as { state: { known: unknown[] } }).state.known.length).toBeLessThan(20);
    expect(b.ids()).toEqual(a.ids());
    expect(b.ids()).toContain('q0');
  });

  it('undoing the first entry of a list keeps one added meanwhile', () => {
    const start = createStarterSheet(DAY);
    const { earnedTitles: _none, ...bare } = start;
    const title = (id: string): SheetOperation => ({ type: 'upsertTitle', title: { id, name: id, why: 'x', source: 'test', earnedAt: at(1) } });
    const added = applySheetOperations(bare as SheetV2, [title('t-1')], DAY).sheet;
    const undo = inverseOf(bare as SheetV2, added)!;
    const both = applySheetOperations(added, [title('t-2')], DAY).sheet;
    const after = applySheetOperations(both, [{ type: 'revert', patches: undo }], DAY).sheet;
    expect(after.earnedTitles?.map((t) => t.id)).toEqual(['t-2']);
  });

  it('a workout saved on a device with a fast clock can still be changed on another', () => {
    const w = (name: string, updatedAt: string) => ({ id: 'w-1', name, exercises: [], updatedAt }) as unknown as SavedWorkout;
    const plan = { workouts: [w('Legs', '2027-01-01T00:00:00.000Z')] };
    const next = patchWorkoutPlan(plan, { workouts: withWorkout(plan, w('Arms', '2026-12-13T00:00:00.000Z')) });
    expect(next.workouts?.[0].name).toBe('Arms');
  });
});

// Random work on three devices, some of it synced late or never written to the shared copy. A fixed list of runs, so it always does the same.
it.each(['new', 'v2.0.4'] as const)('random work with a third device on %s ends the same everywhere, with nothing lost', async (third) => {
  for (let run = 1; run <= 25; run += 1) {
    let x = run * 7919;
    const pick = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return (x >> 8) % n; };
    let clock = 0;
    const drive = new MemoryDriveOpTransport();
    const write = drive.writeCheckpoint.bind(drive);
    const open = async (old: boolean) => {
      const sheet = createStarterSheet(DAY);
      const engine = (await (old ? v204.OpSyncEngine.open(new v204.MemoryOpSyncStore(), drive, sheet) : OpSyncEngine.open(new MemoryOpSyncStore(), drive, sheet))) as OpSyncEngine;
      const d = {
        old, sheet,
        do: (op: SheetOperation) => { d.sheet = engine.record(d.sheet, op, new Date(Date.UTC(2026, 11, 13, 0, 0, (clock += 1))).toISOString(), DAY).sheet; },
        sync: async () => { d.sheet = (await engine.sync(d.sheet)).sheet; },
      };
      await d.sync();
      return d;
    };
    const devices = [await open(false), await open(false), await open(third === 'v2.0.4')];
    const made: string[] = [];
    const [binned, ticked] = [new Set<string>(), new Set<string>()];
    const scores = new Map<string, Record<string, number>>();
    for (let i = 0; i < 40; i += 1) {
      if (i === 25) devices.push(await open(false));
      const d = devices[pick(devices.length)];
      const what = pick(9);
      const here = made.filter((q) => !binned.has(q) && d.sheet.quests.some((y) => y.id === q));
      const id = here[pick(here.length || 1)];
      if (what < 2) { made.push(`r${made.length}`); d.do(quest(made[made.length - 1])); }
      else if (what === 2 && id && !d.old) { d.do({ type: 'removeQuest', questId: id }); binned.add(id); }
      else if (what === 3 && !d.old && binned.has(d.sheet.questBin?.[0]?.id ?? '')) { const back = d.sheet.questBin![0].id; d.do({ type: 'restoreQuest', questId: back }); binned.delete(back); }
      else if (what === 4 && id) { d.do({ type: 'setQuestDone', questId: id, dateIso: DAY, done: true }); ticked.add(id); }
      else if (what === 5 && !d.old) {
        const [date, bar, score] = [`2025-03-1${pick(3)}`, ['clarity', 'energy'][pick(2)], pick(100)];
        d.do({ type: 'checkIn', patch: { [bar]: score }, dateIso: date, only: true });
        scores.set(date, { ...scores.get(date), [bar]: score });
      } else {
        if (pick(3) === 0) drive.writeCheckpoint = async () => false;
        await d.sync();
        drive.writeCheckpoint = write;
      }
    }
    for (let i = 0; i < 5; i += 1) for (const d of devices) await d.sync();
    for (const d of devices.filter((y) => !y.old)) {
      for (const id of made) {
        const row = binned.has(id) ? d.sheet.questBin?.find((b) => b.id === id)?.quest : d.sheet.quests.find((q) => q.id === id);
        expect(row, `run ${run}: ${id}`).toBeTruthy();
        if (ticked.has(id)) expect(row!.completedDates, `run ${run}: ${id} ticked`).toEqual([DAY]);
      }
      for (const [date, given] of scores) expect(d.sheet.checkInHistory.find((h) => h.date === date)?.measures, `run ${run}: ${date}`).toEqual(given);
    }
  }
}, 60_000);
