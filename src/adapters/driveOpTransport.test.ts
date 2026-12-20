import { beforeEach, describe, expect, it } from 'vitest';
import { addQuest } from '../domain/actions';
import { toSyncPayload } from '../domain/egress';
import { createStarterSheet } from '../domain/seedSheet';
import type { SheetV2 } from '../domain/types';
import { FakeDriveHttp } from '../dev/fakeDriveHttp';
import { GoogleDriveOpTransport } from './driveOpTransport';
import { MemoryOpSyncStore, OpSyncEngine } from './opSync';

const DAY = '2026-12-14';
const baseline = (): SheetV2 =>
  addQuest(createStarterSheet(DAY), { id: 'q-bins', kind: 'regular', title: 'Put the bins out', xpReward: 20 }).sheet;
const payload = (s: SheetV2): unknown => JSON.parse(JSON.stringify(toSyncPayload(s)));

describe('GoogleDriveOpTransport', () => {
  let http: FakeDriveHttp;
  const transport = (root?: string) => new GoogleDriveOpTransport({ getToken: () => 'tok', fetchImpl: http.fetch, root });
  beforeEach(() => {
    http = new FakeDriveHttp();
  });

  it('converges two devices through the HTTP layer', async () => {
    const mac = await OpSyncEngine.open(new MemoryOpSyncStore(), transport(), baseline());
    const phone = await OpSyncEngine.open(new MemoryOpSyncStore(), transport(), baseline());
    let a = (await mac.sync(baseline())).sheet;
    let b = (await phone.sync(baseline())).sheet;
    a = mac.record(a, { type: 'toggleQuestDone', questId: 'q-bins' }, '2026-12-14T09:00:00.000Z', DAY).sheet;
    b = phone.record(b, { type: 'toggleQuestDone', questId: 'q-bins' }, '2026-12-14T09:01:00.000Z', DAY).sheet;
    b = phone.record(b, { type: 'updateMainQuest', patch: { title: 'From phone' } }, '2026-12-14T09:02:00.000Z', DAY).sheet;
    for (let i = 0; i < 2; i += 1) {
      const ra = await mac.sync(a);
      const rb = await phone.sync(b);
      expect([ra.status, rb.status]).toEqual(['synced', 'synced']);
      [a, b] = [ra.sheet, rb.sheet];
    }
    expect(payload(a)).toEqual(payload(b));
    expect(a.mainQuest.title).toBe('From phone');
    expect(a.quests.find((q) => q.id === 'q-bins')?.completedDates).toEqual([DAY]);
  });

  it('adds nothing when a push is retried after its reply was lost', async () => {
    const t = transport();
    await t.appendShard('ops/d1/2026-12.jsonl', ['{"a":1}']);
    http.loseReplyTo = (m) => m === 'PATCH';
    await expect(t.appendShard('ops/d1/2026-12.jsonl', ['{"b":2}'])).rejects.toThrow();
    await t.appendShard('ops/d1/2026-12.jsonl', ['{"b":2}']);
    expect(await t.readShard('ops/d1/2026-12.jsonl')).toBe('{"a":1}\n{"b":2}\n');
  });

  it('refuses a stale checkpoint write and a second first checkpoint', async () => {
    const t = transport();
    expect(await t.writeCheckpoint('one', null)).toBe(true);
    expect(await t.writeCheckpoint('two', null)).toBe(false);
    expect(await t.probeConditionalWrites()).toBe(true);
  });

  it('keeps one checkpoint when two devices create the first at once', async () => {
    const results = await Promise.all([transport().writeCheckpoint('a', null), transport().writeCheckpoint('b', null)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(http.files.filter((f) => f.properties.csKind === 'checkpoint' && !f.trashed)).toHaveLength(1);
  });

  it('never sees another root', async () => {
    await transport('Test').writeCheckpoint('test', null);
    await transport('Test').appendShard('ops/d1/2026-12.jsonl', ['{}']);
    expect(await transport().readCheckpoint()).toBeNull();
    expect(await transport().listShards(null)).toEqual([]);
  });
});
