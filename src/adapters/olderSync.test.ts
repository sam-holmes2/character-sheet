import { describe, expect, it } from 'vitest';
import { toSyncPayload } from '../domain/egress';
import { createStarterSheet } from '../domain/seedSheet';
import type { SheetOperation, SheetV2 } from '../domain/types';
import { MemoryDriveOpTransport, MemoryOpSyncStore, OpSyncEngine } from './opSync';
// @ts-expect-error The released v2.0.4, bundled as plain JavaScript.
import * as v204 from '../../tests/fixtures/sync-v2.0.4.mjs';

const DAY = '2026-12-13';
let minute = 0;
const now = () => `${DAY}T10:${String((minute += 1)).padStart(2, '0')}:00.000Z`;

/** A device on this version or on v2.0.4, sharing one Drive. */
class Device {
  private constructor(private readonly engine: OpSyncEngine, public sheet: SheetV2) {}
  static async open(drive: MemoryDriveOpTransport, version: 'new' | 'v2.0.4', sheet = createStarterSheet(DAY)): Promise<Device> {
    const engine = version === 'new'
      ? await OpSyncEngine.open(new MemoryOpSyncStore(), drive, sheet)
      : ((await v204.OpSyncEngine.open(new v204.MemoryOpSyncStore(), drive, sheet)) as OpSyncEngine);
    const device = new Device(engine, sheet);
    await device.sync();
    return device;
  }
  do(op: SheetOperation): void { this.sheet = this.engine.record(this.sheet, op, now(), DAY).sheet; }
  replace(sheet: SheetV2): void { this.engine.rebase(sheet); this.sheet = sheet; }
  async sync(): Promise<void> { this.sheet = (await this.engine.sync(this.sheet)).sheet; }
  get bin(): string[] { return (this.sheet.questBin ?? []).map((b) => b.id).sort(); }
  has(questId: string): boolean { return this.sheet.quests.some((q) => q.id === questId); }
}
const quest = (id: string): SheetOperation => ({ type: 'addQuest', quest: { id, kind: 'side', title: `Quest ${id}` } });
const sharedSheet = async (drive: MemoryDriveOpTransport) => JSON.parse((await drive.readCheckpoint())!.text).payload.sheet as Partial<SheetV2>;

describe('sharing a sheet with a device still on v2.0.4', () => {
  it('a newer change arrives there, and so does everything after it', async () => {
    const drive = new MemoryDriveOpTransport();
    const mine = await Device.open(drive, 'new');
    const old = await Device.open(drive, 'v2.0.4');
    mine.do(quest('kite'));
    mine.do({ type: 'upsertTitle', title: { id: 't-1', name: 'Mender', why: 'Mended', source: 'test', earnedAt: `${DAY}T09:00:00.000Z` } });
    mine.do({ type: 'removeQuest', questId: 'kite' });
    mine.do({ type: 'restoreQuest', questId: 'kite' });
    mine.do({ type: 'removeRow', targetKind: 'title', id: 't-1' });
    mine.do(quest('string'));
    // Nobody folds the changes into the shared copy, so v2.0.4 has to read each one from the log.
    const write = drive.writeCheckpoint.bind(drive);
    drive.writeCheckpoint = async () => false;
    await mine.sync();
    await old.sync();
    drive.writeCheckpoint = write;
    expect(old.has('kite')).toBe(true);
    expect(old.has('string')).toBe(true);
    expect(old.sheet.earnedTitles ?? []).toEqual([]);
  });

  it('keeps removed Quests when v2.0.4 writes the shared copy without them', async () => {
    const drive = new MemoryDriveOpTransport();
    const mine = await Device.open(drive, 'new');
    const other = await Device.open(drive, 'new');
    const old = await Device.open(drive, 'v2.0.4');
    for (const id of ['kite', 'string']) mine.do(quest(id));
    await mine.sync();
    await other.sync();
    // Two devices each remove their first Quest, and neither has seen the other's.
    mine.do({ type: 'removeQuest', questId: 'kite' });
    other.do({ type: 'removeQuest', questId: 'string' });
    const write = drive.writeCheckpoint.bind(drive);
    drive.writeCheckpoint = async () => false;
    await mine.sync();
    await other.sync();
    drive.writeCheckpoint = write;
    old.do(quest('spool'));
    await old.sync();
    expect(await sharedSheet(drive), 'v2.0.4 left them out').not.toHaveProperty('questBin');

    const joining = await Device.open(drive, 'new');
    for (const device of [mine, other, joining]) {
      await device.sync();
      expect(device.bin).toEqual(['kite', 'string']);
      expect(device.has('spool')).toBe(true);
    }
    joining.do({ type: 'restoreQuest', questId: 'kite' });
    await joining.sync();
    old.do(quest('tail'));
    await old.sync();
    expect(old.has('kite')).toBe(true);
    for (const device of [mine, other, joining]) {
      await device.sync();
      expect(device.bin).toEqual(['string']);
      expect(device.has('kite')).toBe(true);
      expect(toSyncPayload(device.sheet)).toEqual(toSyncPayload(mine.sheet));
    }
  });

  it('keeps a tick made offline on a Quest someone else removes, in the bin and once restored', async () => {
    const ticks = (device: Device) =>
      (device.sheet.quests.find((q) => q.id === 'kite') ?? device.sheet.questBin?.find((b) => b.id === 'kite')?.quest)?.completedDates;
    for (const restored of [false, true]) {
      for (const rewritten of [false, true]) {
        const drive = new MemoryDriveOpTransport();
        const mine = await Device.open(drive, 'new');
        const other = await Device.open(drive, 'new');
        const old = await Device.open(drive, 'v2.0.4');
        mine.do(quest('kite'));
        await mine.sync();
        await other.sync();
        other.do({ type: 'setQuestDone', questId: 'kite', dateIso: DAY, done: true });
        mine.do({ type: 'removeQuest', questId: 'kite' });
        if (restored) mine.do({ type: 'restoreQuest', questId: 'kite' });
        const write = drive.writeCheckpoint.bind(drive);
        drive.writeCheckpoint = async () => false;
        await mine.sync();
        await other.sync();
        drive.writeCheckpoint = write;
        if (rewritten) await old.sync(); // v2.0.4 writes the shared copy before either has seen the other's change
        for (const device of [mine, other, mine]) await device.sync();
        const joining = await Device.open(drive, 'new');
        const name = `${restored ? 'restored' : 'in the bin'}${rewritten ? ', rewritten by v2.0.4' : ''}`;
        expect([mine, other, joining].map(ticks), name).toEqual([[DAY], [DAY], [DAY]]);
      }
    }
  });

  it('leaves out the scores v2.0.4 adds to a Check-in nobody gave', async () => {
    const drive = new MemoryDriveOpTransport();
    const mine = await Device.open(drive, 'new');
    const old = await Device.open(drive, 'v2.0.4');
    const write = drive.writeCheckpoint.bind(drive);
    drive.writeCheckpoint = async () => false;
    mine.do({ type: 'checkIn', patch: { energy: 40 }, dateIso: DAY, only: true });
    await mine.sync();
    drive.writeCheckpoint = write;
    old.do({ type: 'checkIn', patch: { clarity: 70 }, dateIso: '2026-12-12' });
    await old.sync();
    const day = (sheet: Partial<SheetV2>, date = DAY) => sheet.checkInHistory?.find((d) => d.date === date)?.measures;
    expect(Object.keys(day(await sharedSheet(drive))!).length, 'v2.0.4 filled the day').toBeGreaterThan(1);
    // Someone joins and writes the shared copy before the device that can check it does.
    const joining = await Device.open(drive, 'new');
    joining.do(quest('kite'));
    await joining.sync();
    for (const device of [mine, joining]) {
      await device.sync();
      expect(day(device.sheet)).toEqual({ energy: 40 });
      expect(day(device.sheet, '2026-12-12')).toMatchObject({ clarity: 70 });
      expect(device.has('kite')).toBe(true);
    }
  });

  it('keeps a sheet imported on v2.0.4 as it is', async () => {
    const drive = new MemoryDriveOpTransport();
    const mine = await Device.open(drive, 'new');
    const old = await Device.open(drive, 'v2.0.4');
    mine.do(quest('kite'));
    mine.do({ type: 'checkIn', patch: { energy: 40 }, dateIso: DAY, only: true });
    await mine.sync();
    await old.sync();
    old.replace({ ...createStarterSheet(DAY), name: 'Mira', checkInHistory: [{ date: DAY, measures: { energy: 10, clarity: 20 } }] });
    await old.sync();
    await mine.sync();
    expect(mine.sheet.name).toBe('Mira');
    expect(mine.has('kite')).toBe(false);
    expect(mine.sheet.checkInHistory).toEqual([{ date: DAY, measures: { energy: 10, clarity: 20 } }]);
  });

  it('shows a Quest a v2.0.4 backup brings back once, not in the bin as well', async () => {
    const drive = new MemoryDriveOpTransport();
    const mine = await Device.open(drive, 'new');
    const old = await Device.open(drive, 'v2.0.4');
    mine.do(quest('kite'));
    await mine.sync();
    await old.sync();
    const backup = old.sheet;
    mine.do({ type: 'removeQuest', questId: 'kite' });
    await mine.sync();
    await old.sync();
    old.replace(backup);
    await old.sync();
    const joining = await Device.open(drive, 'new');
    for (const device of [mine, joining, mine]) await device.sync();
    for (const device of [mine, joining]) expect([device.has('kite'), device.bin]).toEqual([true, []]);
  });

  it('keeps the removed Quests of an imported sheet, and of a first device', async () => {
    const binned = async () => {
      const alone = await Device.open(new MemoryDriveOpTransport(), 'new');
      alone.do(quest('kite'));
      alone.do({ type: 'removeQuest', questId: 'kite' });
      return alone.sheet;
    };
    for (const imported of [true, false]) {
      const drive = new MemoryDriveOpTransport();
      const mine = await Device.open(drive, 'new', imported ? undefined : await binned());
      if (imported) mine.replace(await binned());
      await mine.sync();
      const old = await Device.open(drive, 'v2.0.4');
      old.do(quest('spool'));
      await old.sync();
      expect(await sharedSheet(drive)).not.toHaveProperty('questBin');
      const joining = await Device.open(drive, 'new');
      await mine.sync();
      expect([mine.bin, joining.bin], imported ? 'imported' : 'first device').toEqual([['kite'], ['kite']]);
    }
  });
});
