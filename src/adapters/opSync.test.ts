import { describe, expect, it } from 'vitest';
import { addQuest } from '../domain/actions';
import { toSyncPayload } from '../domain/egress';
import { materialise, OP_EGRESS, pendingRecords, type OpRecord, type OpType } from '../domain/opLog';
import { inverseOf, type RevertPatch } from '../domain/revert';
import { createStarterSheet } from '../domain/seedSheet';
import type { SheetOperation, SheetV2 } from '../domain/types';
import {
  freshState,
  MemoryDriveOpTransport,
  MemoryOpSyncStore,
  OpSyncEngine,
  parseShard,
  serialiseForShard,
  wrap,
} from './opSync';
// @ts-expect-error The released v2.0.4, bundled as plain JavaScript.
import * as v204 from '../../tests/fixtures/sync-v2.0.4.mjs';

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

  it('carries a cleared date to the other device', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.do({ type: 'addQuest', quest: { id: 'q-shed', kind: 'side', title: 'Paint the shed', dueDate: '2026-12-20' } }, '2026-12-13T09:00:00.000Z');
    await mac.sync();
    const phone = await Device.open(drive);
    await phone.sync();
    const due = (d: Device) => d.sheet.quests.find((q) => q.id === 'q-shed')!.dueDate;
    expect(due(phone)).toBe('2026-12-20');
    // As the Mac writes it, before anything folds it into the checkpoint.
    const cleared: OpRecord = { id: 'mac:1', deviceId: 'mac', seq: 1, at: '2026-12-13T09:05:00.000Z', day: DAY, op: { type: 'updateQuest', questId: 'q-shed', patch: { dueDate: undefined } } };
    await drive.appendShard('ops/mac/2026-12.jsonl', [serialiseForShard(cleared)]);
    await phone.sync();
    expect(due(phone)).toBeUndefined();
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
      modeLog: [{ mode: 'Studio', startedAt: '2026-12-13T08:00:00.000Z', source: 'manual' }],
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

describe('Drive op records are parsed at the boundary (CS-134)', () => {
  const SAFE = { label: 'Guide', url: 'https://example.com/guide' };
  const UNSAFE = { label: 'Click me', url: 'javascript:alert(1)' };
  const AT = '2026-12-13T09:00:00.000Z';
  const line = (op: unknown, seq = 1, over: Record<string, unknown> = {}): string =>
    JSON.stringify(wrap({ id: `peer:${seq}`, deviceId: 'peer', seq, at: AT, day: DAY, op, ...over }));
  const parsedOp = (op: unknown): unknown => parseShard(line(op))[0]?.op;
  const quest = { id: 'q-1', kind: 'side', title: 'Mend the kite', priority: 3, progress: 0, xpReward: 5, completedDates: [] };

  /** One valid example of every op that may sync. */
  const VALID: { [K in Exclude<OpType, 'logMode' | 'setModeSpan'>]: Extract<SheetOperation, { type: K }> } = {
    checkIn: { type: 'checkIn', patch: { energy: 60 }, note: 'Fine' },
    toggleQuestDone: { type: 'toggleQuestDone', questId: 'q-bins' },
    setQuestDone: { type: 'setQuestDone', questId: 'q-bins', dateIso: DAY, done: true },
    appendInboxEntry: { type: 'appendInboxEntry', text: 'Buy string' },
    revert: { type: 'revert', patches: [{ key: 'title', set: 'Kite Mender' }, { key: 'wornTitleId', set: null }] },
    submitInboxOutline: { type: 'submitInboxOutline', nodes: [{ id: 'n1', text: 'One', depth: 0 }], atIso: AT },
    setQuestOutcome: { type: 'setQuestOutcome', questId: 'q-bins', outcome: 'clear' },
    backfillQuestHistory: { type: 'backfillQuestHistory', questId: 'q-bins', dates: ['2026-12-01'], outcome: 'late' },
    addQuest: { type: 'addQuest', quest: { kind: 'side', title: 'Fly the kite', links: [SAFE] } },
    importQuests: { type: 'importQuests', batch: 'b1', quests: [{ kind: 'side', title: 'Wax the string' }] },
    removeImportBatch: { type: 'removeImportBatch', batch: 'b1' },
    mergeQuests: { type: 'mergeQuests', targetId: 'q-bins', sourceIds: ['q-2'] },
    removeQuest: { type: 'removeQuest', questId: 'q-2' },
    restoreQuest: { type: 'restoreQuest', questId: 'q-2' },
    updateQuest: {
      type: 'updateQuest',
      questId: 'q-bins',
      patch: { recurrence: { freq: 'weekly', interval: 1, anchor: DAY, weekdays: [0] }, nextDue: DAY, links: [] },
    },
    shiftQuestOccurrence: { type: 'shiftQuestOccurrence', questId: 'q-bins', fromDateIso: DAY, toDateIso: 'skip' },
    toggleQuestReminder: { type: 'toggleQuestReminder', questId: 'q-bins', enabled: true },
    adjustSkillMastery: { type: 'adjustSkillMastery', skillId: 's-1', mastery: 42 },
    updateSkillInfo: { type: 'updateSkillInfo', skillId: 's-1', patch: { motto: 'Steady', benefits: ['calm'] } },
    updateEnemyInfo: { type: 'updateEnemyInfo', enemyId: 'e-1', patch: { desc: 'Tangled' } },
    addSkill: { type: 'addSkill', skill: { name: 'Knots' } },
    addEnemy: { type: 'addEnemy', enemy: { name: 'Tangle' } },
    upsertMinion: { type: 'upsertMinion', enemyId: 'e-1', minion: { id: 'm-1', name: 'Leaving the string in a heap' } },
    removeMinion: { type: 'removeMinion', enemyId: 'e-1', minionId: 'm-1' },
    removeRow: { type: 'removeRow', targetKind: 'enemy', id: 'e-1' },
    editDetails: { type: 'editDetails', targetKind: 'ally', id: 'a-1', patch: { description: 'Holds the spool' } },
    editRosterText: { type: 'editRosterText', targetKind: 'skill', id: 's-1', text: { name: 'Ropework' } },
    setScores: { type: 'setScores', skills: [{ skillId: 's-1', mastery: 10 }], enemies: [{ enemyId: 'e-1', rank: 2 }] },
    hitEnemy: { type: 'hitEnemy', enemyId: 'e-1', deltaHp: -5 },
    updateMainQuest: { type: 'updateMainQuest', patch: { title: 'Fly higher', progress: 10 } },
    updateHeaderConfig: { type: 'updateHeaderConfig', patch: { sliderMode: 4, navMode: 'pages' } },
    resetLevel: { type: 'resetLevel', date: DAY },
    setTitle: { type: 'setTitle', title: 'Kite Mender' },
    upsertTitle: { type: 'upsertTitle', title: { id: 't-1', name: 'Mender', why: 'Mended', source: 'test', earnedAt: AT } },
    wearTitle: { type: 'wearTitle', titleId: null },
    togglePin: { type: 'togglePin', targetKind: 'quest', id: 'q-bins' },
    toggleSensitive: { type: 'toggleSensitive', targetKind: 'enemy', id: 'e-1' },
    markInboxStatus: { type: 'markInboxStatus', entryId: 'i-1', status: 'triaged' },
    removeInboxEntry: { type: 'removeInboxEntry', entryId: 'i-1' },
    setFeaturedAchievement: { type: 'setFeaturedAchievement', achievementId: 'a-1' },
    upsertAchievement: { type: 'upsertAchievement', achievement: { id: 'a-1', title: 'First flight', date: '2026' } },
    upsertAlly: { type: 'upsertAlly', ally: { name: 'Fox', kind: 'familiar', artKey: 'FoxRed', description: '' } },
    removeAlly: { type: 'removeAlly', allyId: 'al-1' },
    togglePinAlly: { type: 'togglePinAlly', allyId: 'al-1' },
    pinHeaderAlly: { type: 'pinHeaderAlly', name: 'Fox', fallback: { id: 'al-1', kind: 'familiar', artKey: 'FoxRed', description: '' } },
    equipHeaderScene: { type: 'equipHeaderScene', allyId: null },
    upsertInventoryItem: { type: 'upsertInventoryItem', item: { kind: 'loot', name: 'String', description: '', priority: 1 } },
    removeInventoryItem: { type: 'removeInventoryItem', itemId: 'it-1' },
    reorderInventoryItem: { type: 'reorderInventoryItem', itemId: 'it-1', direction: 'up' },
    addJournalEntry: { type: 'addJournalEntry', entry: { date: DAY, text: 'Windy', kind: 'experience' } },
    upsertJournalEntry: { type: 'upsertJournalEntry', entry: { id: 'j-1', date: DAY, text: 'Windy', kind: 'reflection' } },
    removeJournalEntry: { type: 'removeJournalEntry', entryId: 'j-1' },
    addTimelineEvent: { type: 'addTimelineEvent', event: { date: '2020-05', title: 'First kite', category: 'pursuits' } },
    upsertActivityMenu: {
      type: 'upsertActivityMenu',
      menu: { id: 'm-1', title: 'Evening', startTime: '18:00', endTime: '20:00', enabled: true, autoPopup: false, activities: [{ id: 'x', title: 'Read' }] },
    },
    removeActivityMenu: { type: 'removeActivityMenu', menuId: 'm-1' },
    logActivityChoice: { type: 'logActivityChoice', windowId: 'm-1', activityTitle: 'Read' },
    setModeXp: { type: 'setModeXp', dateIso: DAY, total: 20 },
    grantXp: { type: 'grantXp', awardId: 'g-1', date: DAY, amount: 10, reason: 'Brave' },
    rollForwardQuests: { type: 'rollForwardQuests', todayIso: DAY },
    saveWorkout: {
      type: 'saveWorkout',
      session: { id: 'w-1', day: 'pull', date: DAY, startedAt: AT, entries: [{ key: 'row', name: 'Row', section: 'main', done: true }] },
    },
    discardWorkout: { type: 'discardWorkout', sessionId: 'w-1' },
    setWorkoutPlan: { type: 'setWorkoutPlan', patch: { liftsPerWeek: 2, targets: { row: '20 kg' } } },
    startRest: { type: 'startRest', kind: 'rest', at: AT },
    stopRest: { type: 'stopRest', at: AT },
    logRest: { type: 'logRest', kind: 'rest', date: DAY, minutes: 15 },
    logActivity: { type: 'logActivity', title: 'Walk', date: DAY },
    upsertTimelineEvent: { type: 'upsertTimelineEvent', event: { id: 'tl-1', date: '2020', title: 'First kite', category: 'work' } },
    removeTimelineEvent: { type: 'removeTimelineEvent', eventId: 'tl-1' },
    upsertLifePeriod: { type: 'upsertLifePeriod', period: { id: 'lp-1', name: 'By the sea', startDate: '2019', category: 'foundation' } },
    removeLifePeriod: { type: 'removeLifePeriod', periodId: 'lp-1' },
  };

  it('passes a valid op of every synced type through unchanged', () => {
    const synced = Object.entries(OP_EGRESS).filter(([, e]) => e === 'sync').map(([t]) => t);
    expect(Object.keys(VALID).sort()).toEqual(synced.sort());
    for (const op of Object.values(VALID)) expect(parsedOp(op), op.type).toEqual(op);
  });

  it('logs every kind of change in a form v2.0.4 accepts', async () => {
    for (const op of [...Object.values(VALID), { type: 'removeRow', targetKind: 'title', id: 't-1' } as const]) {
      const drive = new MemoryDriveOpTransport();
      const device = await Device.open(drive);
      await device.do(op, AT);
      await device.sync();
      const text = [...drive.files.values()].map((f) => f.text).join('');
      expect(v204.parseShard(text).length, op.type).toBe(text.trim().split('\n').length);
    }
  });

  it('refuses every op type once its payload is missing or the wrong kind of value', () => {
    for (const op of Object.values(VALID)) {
      const fields = Object.keys(op).filter((k) => k !== 'type');
      expect(parsedOp({ type: op.type }), op.type).toBeUndefined();
      for (const key of fields) expect(parsedOp({ ...op, [key]: [[]] }), `${op.type}.${key}`).toBeUndefined();
    }
  });

  it('refuses malformed records and values that would throw or corrupt the sheet on replay', () => {
    const inbox = { type: 'appendInboxEntry', text: 'Hi' };
    for (const over of [
      { id: 'other:1' }, { seq: 0, id: 'peer:0' }, { seq: 1.5, id: 'peer:1.5' }, { at: 'x' }, { at: '2026-99-99T00:00:00Z' },
      { day: 'today' }, { day: '2026-02-30' }, { deviceId: '__proto__', id: '__proto__:1' }, { deviceId: '../ops', id: '../ops:1' }, { op: null }, { op: [] },
    ]) {
      expect(parseShard(line(inbox, 1, over)), JSON.stringify(over)).toEqual([]);
    }
    for (const op of [
      { type: 'constructor' },
      { type: 'appendInboxEntry', text: null },
      { type: 'adjustSkillMastery', skillId: 's-1', mastery: null },
      { type: 'addQuest', quest: { kind: 'side' } },
      { type: 'updateQuest', questId: 'q-bins', patch: { completedDates: 'all' } },
      { type: 'updateQuest', questId: 'q-bins', patch: { title: null } },
      { type: 'updateQuest', questId: 'q-bins', patch: { recurrence: { freq: 'daily', interval: 1, anchor: 'whenever' } } },
      { type: 'revert', patches: [{ key: 'quests', set: 'gone' }] },
      { type: 'revert', patches: [{ key: 'quests', set: null }] },
      { type: 'revert', patches: [{ key: 'checkIn', upsert: [], remove: [] }] },
      { type: 'revert', patches: [{ key: 'quests', upsert: [{ index: 0, value: 'x' }], remove: [] }] },
      { type: 'revert', patches: [{ key: 'quests', upsert: [] }] },
    ]) {
      expect(parsedOp(op), JSON.stringify(op)).toBeUndefined();
    }
    expect(parsedOp({ type: 'updateQuest', questId: 'q-bins', patch: { id: 'q-other', title: 'New' } })).toEqual({
      type: 'updateQuest', questId: 'q-bins', patch: { title: 'New' },
    });
  });

  it('strips unsafe links from every op that can carry them', () => {
    const links = [UNSAFE, SAFE];
    const patches = (value: unknown) => [
      { key: 'quests', set: [value] },
      { key: 'quests', upsert: [{ index: 0, value }], remove: [] },
    ];
    expect(parsedOp({ type: 'addQuest', quest: { kind: 'side', title: 'A', links } })).toEqual({ type: 'addQuest', quest: { kind: 'side', title: 'A', links: [SAFE] } });
    expect(parsedOp({ type: 'importQuests', batch: 'b', quests: [{ kind: 'side', title: 'A', links }] })).toEqual({
      type: 'importQuests', batch: 'b', quests: [{ kind: 'side', title: 'A', links: [SAFE] }],
    });
    expect(parsedOp({ type: 'revert', patches: patches({ ...quest, links }) })).toEqual({ type: 'revert', patches: patches({ ...quest, links: [SAFE] }) });
    // All unsafe: the key goes, so the quest keeps the links it had. An empty list still clears them.
    expect(parsedOp({ type: 'updateQuest', questId: 'q-1', patch: { title: 'B', links: [UNSAFE] } })).toEqual({ type: 'updateQuest', questId: 'q-1', patch: { title: 'B' } });
    expect(parsedOp({ type: 'updateQuest', questId: 'q-1', patch: { links: [] } })).toEqual({ type: 'updateQuest', questId: 'q-1', patch: { links: [] } });
  });

  it('accepts the undo the app itself writes', () => {
    const before = baseline();
    const after = addQuest(before, { kind: 'side', title: 'Oops', links: [SAFE] }).sheet;
    for (const patches of [inverseOf(before, after), inverseOf(after, before)] as RevertPatch[][]) {
      const op = JSON.parse(JSON.stringify({ type: 'revert', patches }));
      expect(parsedOp(op)).toEqual(op);
    }
  });

  it('a malformed op leaves the sheet untouched and still holds back that device alone', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.sync();
    const before = synced(mac.sheet);

    await drive.appendShard('ops/peer/2026-12.jsonl', [
      line({ type: 'updateQuest', questId: 'q-bins', patch: { completedDates: 'all', links: [UNSAFE] } }, 1),
      line({ type: 'appendInboxEntry', text: 'After the gap' }, 2),
    ]);
    const res = await mac.engine.sync(mac.sheet);
    expect(res).toMatchObject({ status: 'synced' });
    expect(res.error).toBeUndefined();
    expect(synced(res.sheet)).toEqual(before);

    await drive.appendShard('ops/tablet/2026-12.jsonl', [line({ type: 'appendInboxEntry', text: 'Unaffected' }, 1, { id: 'tablet:1', deviceId: 'tablet' })]);
    await mac.sync();
    expect(mac.sheet.inbox.map((e) => e.text)).toContain('Unaffected');
    expect(mac.sheet.inbox.map((e) => e.text)).not.toContain('After the gap');
  });

  it('never lets an unsafe link reach a sheet through a peer, this device or a checkpoint', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await Device.open(drive);
    await mac.sync();
    await mac.do({ type: 'addQuest', quest: { kind: 'side', title: 'Local', links: [UNSAFE, SAFE] } }, AT);
    expect(mac.sheet.quests.find((q) => q.title === 'Local')?.links).toEqual([SAFE]);
    await drive.appendShard('ops/peer/2026-12.jsonl', [line({ type: 'addQuest', quest: { kind: 'side', title: 'Remote', links: [UNSAFE] } })]);
    await mac.sync();
    expect(mac.sheet.quests.find((q) => q.title === 'Remote')).toBeDefined();
    expect(JSON.stringify(mac.sheet)).not.toContain('javascript:');

    const { etag, text } = (await drive.readCheckpoint())!;
    const cp = JSON.parse(text).payload;
    cp.sheet.quests[0].links = [UNSAFE];
    await drive.writeCheckpoint(JSON.stringify(wrap(cp)), etag);
    await mac.sync();
    expect(mac.sheet.quests.length).toBe(cp.sheet.quests.length);
    expect(JSON.stringify(mac.sheet)).not.toContain('javascript:');
  });

  it('refuses a broken checkpoint, says so, and keeps the sheet', async () => {
    const good = { sheet: toSyncPayload(baseline()), opsCursor: {} };
    for (const bad of [null, {}, { sheet: {}, opsCursor: {} }, { ...good, sheet: { ...good.sheet, quests: 'gone' } }, { ...good, opsCursor: { peer: -1 } }, { ...good, opsCursor: 'x' }]) {
      const drive = new MemoryDriveOpTransport();
      const mac = await Device.open(drive);
      await mac.sync();
      const before = synced(mac.sheet);
      await drive.writeCheckpoint(JSON.stringify(wrap(bad)), (await drive.readCheckpoint())!.etag);
      const res = await mac.engine.sync(mac.sheet);
      expect(res.status, JSON.stringify(bad)?.slice(0, 60)).toBe('saved-locally');
      expect(res.error).toMatch(/checkpoint refused/);
      expect(synced(res.sheet)).toEqual(before);
    }
  });

  it('re-checks records an older build already stored, keeping this device\'s own', async () => {
    const rec = (deviceId: string, op: unknown): OpRecord => ({ id: `${deviceId}:1`, deviceId, seq: 1, at: AT, day: DAY, op: op as SheetOperation });
    const mine = rec('mine', { type: 'addQuest', quest: { kind: 'side', title: 'Mine', links: [UNSAFE] } });
    const store = new MemoryOpSyncStore();
    await store.save({
      ...freshState(baseline(), 'mine'),
      seq: 1,
      outbox: [mine],
      known: [mine, rec('peer', { type: 'updateQuest', questId: 'q-bins', patch: { completedDates: 'all' } })],
    });
    const engine = await OpSyncEngine.open(store, new MemoryDriveOpTransport(), baseline());
    expect(engine.pendingPush).toBe(1);
    const sheet = engine.rebuild(baseline());
    expect(sheet.quests.find((q) => q.title === 'Mine')).toBeDefined();
    expect(sheet.quests.find((q) => q.id === 'q-bins')!.completedDates).toEqual([]);
    expect(JSON.stringify(sheet)).not.toContain('javascript:');
  });
});
