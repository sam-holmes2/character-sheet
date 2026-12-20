import { describe, expect, it } from 'vitest';
import { addQuest } from '../domain/actions';
import { toSyncPayload } from '../domain/egress';
import { materialise, pendingRecords, type OpRecord } from '../domain/opLog';
import { createStarterSheet } from '../domain/seedSheet';
import type { SheetOperation, SheetV2 } from '../domain/types';
import {
  MemoryDriveOpTransport,
  MemoryOpSyncStore,
  OpSyncEngine,
  parseShard,
  serialiseForShard,
} from './opSync';

const DAY = '2026-12-13';

function baseline(): SheetV2 {
  const starter = createStarterSheet(DAY);
  return addQuest(starter, { id: 'q-bins', kind: 'regular', title: 'Put the bins out', xpReward: 20 }).sheet;
}

/** A device: its engine plus the sheet its UI would show. */
class Device {
  sheet: SheetV2;
  private constructor(
    readonly engine: OpSyncEngine,
    sheet: SheetV2,
  ) {
    this.sheet = sheet;
  }

  static async open(drive: MemoryDriveOpTransport, base: SheetV2 = baseline()): Promise<Device> {
    return new Device(await OpSyncEngine.open(new MemoryOpSyncStore(), drive, base), base);
  }

  async do(op: SheetOperation, at: string): Promise<void> {
    this.sheet = (await this.engine.record(this.sheet, op, at, DAY)).sheet;
  }

  async sync(): Promise<void> {
    this.sheet = (await this.engine.sync(this.sheet)).sheet;
  }
}

function synced(sheet: SheetV2): unknown {
  return JSON.parse(JSON.stringify(toSyncPayload(sheet)));
}

describe('op-log sync', () => {
  it('converges two devices after conflicting offline edits', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.sync(); // seeds the shared checkpoint
    const phone = await Device.open(drive);
    await phone.sync();
    const skillId = mac.sheet.skills[0].id;

    // Both offline. Same quest ticked on both, main quest edited on both, different adds.
    await mac.do({ type: 'toggleQuestDone', questId: 'q-bins' }, '2026-12-13T09:00:00.000Z');
    await mac.do({ type: 'updateMainQuest', patch: { title: 'Mac title' } }, '2026-12-13T09:01:00.000Z');
    await mac.do({ type: 'addQuest', quest: { kind: 'side', title: 'From the Mac' } }, '2026-12-13T09:02:00.000Z');
    await phone.do({ type: 'toggleQuestDone', questId: 'q-bins' }, '2026-12-13T09:00:30.000Z');
    await phone.do({ type: 'updateMainQuest', patch: { title: 'Phone title' } }, '2026-12-13T09:05:00.000Z');
    await phone.do({ type: 'addQuest', quest: { kind: 'side', title: 'From the phone' } }, '2026-12-13T09:03:00.000Z');
    await phone.do({ type: 'adjustSkillMastery', skillId, mastery: 42 }, '2026-12-13T09:04:00.000Z');

    await mac.sync();
    await phone.sync();
    await mac.sync();

    expect(synced(phone.sheet)).toEqual(synced(mac.sheet));
    const s = mac.sheet;
    expect(s.mainQuest.title).toBe('Phone title'); // later edit wins per field
    expect(s.quests.find((q) => q.id === 'q-bins')!.completedDates).toEqual([DAY]); // ticked, not toggled back
    expect(s.xpLog.filter((e) => e.sourceId === 'q-bins')).toHaveLength(1); // no duplicate XP
    expect(s.quests.map((q) => q.title)).toEqual(expect.arrayContaining(['From the Mac', 'From the phone']));
    expect(s.skills.find((k) => k.id === skillId)!.mastery).toBe(42);
    // The added quests got the same ids on both devices.
    expect(phone.sheet.quests.map((q) => q.id)).toEqual(mac.sheet.quests.map((q) => q.id));
  });

  it('treats duplicate op delivery as a no-op', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.sync();
    await mac.do({ type: 'toggleQuestDone', questId: 'q-bins' }, '2026-12-13T09:00:00.000Z');
    await mac.do({ type: 'appendInboxEntry', text: 'Call the garage' }, '2026-12-13T09:01:00.000Z');
    await mac.sync();
    const once = synced(mac.sheet);

    // The same shard lines delivered again (retry after a timeout, a re-uploaded file).
    for (const [name, file] of [...drive.files]) {
      await drive.appendShard(name, file.text.trim().split('\n'));
    }
    const late = await Device.open(drive);
    await late.sync();
    await mac.sync();
    await mac.sync();
    expect(synced(mac.sheet)).toEqual(once);
    expect(synced(late.sheet)).toEqual(once);

    // And straight at the domain level: a record list with every record twice.
    const records = [...drive.files.values()].flatMap((f) => parseShard(f.text));
    const cp = { sheet: toSyncPayload(baseline()), opsCursor: {} };
    const single = materialise(cp, records.slice(0, records.length / 2), null).sheet;
    const doubled = materialise(cp, [...records, ...records], null).sheet;
    expect(synced(doubled)).toEqual(synced(single));
  });

  it('never writes a local-only field or op to Drive', async () => {
    const drive = new MemoryDriveOpTransport();
    const base: SheetV2 = {
      ...baseline(),
      rawLog: [{ id: 'raw-1', at: '2026-12-12T20:00:00.000Z', text: 'CANARY-RAWLOG private capture', status: 'pending' }],
      modeLog: [{ mode: 'Tinkering', startedAt: '2026-12-13T08:00:00.000Z', source: 'manual' }],
      calendarEvents: [{ id: 'cal-1', title: 'CANARY-CALENDAR dentist' } as never],
    };
    const mac = await Device.open(drive, base);
    await mac.sync();
    await mac.do({ type: 'logMode', entry: { mode: 'Rest', startedAt: '2026-12-13T09:00:00.000Z', source: 'manual' } }, '2026-12-13T09:00:00.000Z');
    await mac.do({ type: 'appendInboxEntry', text: 'Inbox text is synced' }, '2026-12-13T09:01:00.000Z');
    await mac.sync();

    const everything = drive.dump();
    expect(everything).toContain('Inbox text is synced');
    expect(everything).not.toContain('CANARY-RAWLOG');
    expect(everything).not.toContain('CANARY-CALENDAR');
    expect(everything).not.toContain('"modeLog"');
    expect(everything).not.toContain('"rawLog"');
    expect(everything).not.toContain('logMode');
    // Local-only data survives on the device itself.
    expect(mac.sheet.rawLog.map((r) => r.id)).toContain('raw-1');
    expect(mac.sheet.modeLog?.at(-1)?.mode).toBe('Rest');
    // And the shard writer refuses a local-only record outright.
    const bad: OpRecord = { id: 'd:1', deviceId: 'd', seq: 1, at: 'x', day: DAY, op: { type: 'setModeSpan', fromMs: 0, toMs: 1, mode: 'Rest' } as SheetOperation };
    expect(() => serialiseForShard(bad)).toThrow(/local-only/);
    expect(parseShard(JSON.stringify({ v: 1, enc: 'none', payload: bad }))).toEqual([]);
  });

  it('waits for a missing op rather than skipping past it', () => {
    const rec = (seq: number): OpRecord => ({ id: `d:${seq}`, deviceId: 'd', seq, at: `2026-12-13T09:0${seq}:00.000Z`, day: DAY, op: { type: 'appendInboxEntry', text: `n${seq}` } });
    expect(pendingRecords([rec(1), rec(3)], {}).map((r) => r.seq)).toEqual([1]);
    expect(pendingRecords([rec(1), rec(2), rec(3)], {}).map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(pendingRecords([rec(2), rec(3)], { d: 1 }).map((r) => r.seq)).toEqual([2, 3]);
  });

  it('keeps working offline and reports it truthfully', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.sync();
    drive.appendShard = async () => {
      throw new Error('offline');
    };
    await mac.do({ type: 'appendInboxEntry', text: 'Written on a train' }, '2026-12-13T09:00:00.000Z');
    const res = await mac.engine.sync(mac.sheet);
    expect(res.status).toBe('saved-locally');
    expect(res.sheet.inbox.map((e) => e.text)).toContain('Written on a train');
    expect(mac.engine.pendingPush).toBe(1);
  });

  it('drops a joining device\'s own history without blocking its later edits', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.sync();
    const other = await Device.open(drive);
    await other.do({ type: 'updateMainQuest', patch: { title: 'Old private edit' } }, '2026-12-13T08:00:00.000Z');
    other.engine.joinShared();
    await other.sync();
    expect(synced(other.sheet)).toEqual(synced(mac.sheet));
    await other.do({ type: 'updateMainQuest', patch: { title: 'New edit' } }, '2026-12-13T09:00:00.000Z');
    await other.sync();
    await mac.sync();
    expect(mac.sheet.mainQuest.title).toBe('New edit');
  });

  it('carries mode XP to a device that has no mode log, once', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.sync();
    const phone = await Device.open(drive);
    await phone.sync();
    const before = phone.sheet.xpTotal;
    await mac.do({ type: 'setModeXp', dateIso: DAY, total: 20 }, '2026-12-13T09:00:00.000Z');
    await mac.do({ type: 'setModeXp', dateIso: DAY, total: 30 }, '2026-12-13T10:00:00.000Z');
    await mac.sync();
    await phone.sync();
    expect(phone.sheet.xpTotal - before).toBe(30);
    expect(mac.sheet.xpTotal).toBe(phone.sheet.xpTotal);
  });

  it('keeps an edit made while a sync is in flight', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    const running = mac.engine.sync(mac.sheet);
    await mac.do({ type: 'updateMainQuest', patch: { title: 'Mid-sync' } }, '2026-12-13T09:00:00.000Z');
    await running;
    expect(mac.engine.rebuild(mac.sheet).mainQuest.title).toBe('Mid-sync');
  });
});
