import { describe, expect, it } from 'vitest';
import { addQuest, applySheetOperations } from '../domain/actions';
import { toSyncPayload } from '../domain/egress';
import { inverseOf } from '../domain/revert';
import { createStarterSheet } from '../domain/seedSheet';
import type { SheetOperation, SheetV2 } from '../domain/types';
import { MemoryDriveOpTransport, MemoryOpSyncStore, OpSyncEngine } from './opSync';

const DAY = '2026-12-13';
const AT = '2026-12-13T09:00:00.000Z';

function baseline(): SheetV2 {
  return addQuest(createStarterSheet(DAY), { id: 'q-bins', kind: 'regular', title: 'Put the bins out', xpReward: 20 }).sheet;
}

function synced(sheet: SheetV2): unknown {
  return JSON.parse(JSON.stringify(toSyncPayload(sheet)));
}

async function engine(drive = new MemoryDriveOpTransport(), base = baseline()) {
  return OpSyncEngine.open(new MemoryOpSyncStore(), drive, base);
}

/** The store's own calls, as ops (one per UI method). */
function uiOps(sheet: SheetV2): SheetOperation[] {
  return [
    { type: 'checkIn', patch: { energy: 70 } as never, note: 'ok', dateIso: DAY },
    { type: 'toggleQuestDone', questId: 'q-bins', dateIso: DAY },
    { type: 'toggleQuestDone', questId: 'q-bins', dateIso: DAY },
    { type: 'setQuestOutcome', questId: 'q-bins', outcome: 'late', dateIso: DAY },
    { type: 'addQuest', quest: { kind: 'side', title: 'Fix the gate' } },
    { type: 'adjustSkillMastery', skillId: sheet.skills[0].id, mastery: 55 },
    { type: 'hitEnemy', enemyId: sheet.enemies[0].id, deltaHp: -5 },
    { type: 'appendInboxEntry', text: 'Ring the plumber' },
    { type: 'submitInboxOutline', nodes: [{ text: 'Plan', depth: 0 }, { text: 'Step', depth: 1 }] as never },
    { type: 'upsertAlly', ally: { name: 'Ally', kind: 'friend', artKey: 'x', description: 'd' } as never },
    { type: 'addJournalEntry', entry: { date: DAY, text: 'A day', kind: 'note' } as never },
  ];
}

describe('one funnel for every sheet change', () => {
  it('gives the same notices, XP and shape as applying the actions directly', async () => {
    const e = await engine();
    let viaEngine = baseline();
    let direct = baseline();
    for (const op of uiOps(baseline())) {
      const a = e.recordAll(viaEngine, [op], AT, DAY);
      const b = applySheetOperations(direct, [op], DAY);
      expect(a.notice).toBe(b.notice);
      expect(a.xpGained).toBe(b.xpGained);
      expect(a.leveledUp).toBe(b.leveledUp);
      viaEngine = a.sheet;
      direct = b.sheet;
    }
    expect(viaEngine.xpTotal).toBe(direct.xpTotal);
    expect(viaEngine.quests.map((q) => [q.title, q.completedDates])).toEqual(direct.quests.map((q) => [q.title, q.completedDates]));
    expect(viaEngine.inbox.map((i) => [i.text, !!i.parentId])).toEqual(direct.inbox.map((i) => [i.text, !!i.parentId]));
    expect(viaEngine.allies.length).toBe(direct.allies.length);
    // Every synced op landed in the outbox (the two toggles as absolute ticks).
    expect(e.pendingPush).toBe(uiOps(baseline()).length);
  });
});

describe('undo as a reversing op', () => {
  it('restores the sheet exactly when nothing else changed', async () => {
    const e = await engine();
    for (const op of uiOps(baseline())) {
      const before = e.recordAll(baseline(), [], AT, DAY).sheet;
      const after = e.recordAll(before, [op], AT, DAY).sheet;
      const patches = inverseOf(before, after);
      if (!patches) continue;
      const undone = e.recordAll(after, [{ type: 'revert', patches }], AT, DAY).sheet;
      expect(synced(undone), op.type).toEqual(synced(before));
    }
  });

  it('restores an inventory reorder (priority swap)', async () => {
    const e = await engine();
    let s = baseline();
    s = e.recordAll(s, [{ type: 'upsertInventoryItem', item: { name: 'A', kind: 'tool', description: 'd', priority: 1 } as never }], AT, DAY).sheet;
    s = e.recordAll(s, [{ type: 'upsertInventoryItem', item: { name: 'B', kind: 'tool', description: 'd', priority: 1 } as never }], AT, DAY).sheet;
    const before = s;
    const b = before.inventory[before.inventory.length - 1];
    const after = e.recordAll(before, [{ type: 'reorderInventoryItem', itemId: b.id, direction: 'up' }], AT, DAY).sheet;
    expect(synced(after)).not.toEqual(synced(before));
    const undone = e.recordAll(after, [{ type: 'revert', patches: inverseOf(before, after)! }], AT, DAY).sheet;
    expect(synced(undone)).toEqual(synced(before));
  });

  it("keeps another device's edit made in between", async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await engine(drive);
    let macSheet = (await mac.sync(baseline())).sheet;
    const phone = await engine(drive);
    let phoneSheet = (await phone.sync(baseline())).sheet;

    const before = macSheet;
    macSheet = mac.record(macSheet, { type: 'addQuest', quest: { kind: 'side', title: 'Mac quest' } }, '2026-12-13T09:00:00.000Z', DAY).sheet;
    const after = macSheet;
    phoneSheet = phone.record(phoneSheet, { type: 'addQuest', quest: { kind: 'side', title: 'Phone quest' } }, '2026-12-13T09:01:00.000Z', DAY).sheet;
    await phone.sync(phoneSheet);
    macSheet = (await mac.sync(macSheet)).sheet;
    expect(macSheet.quests.map((q) => q.title)).toEqual(expect.arrayContaining(['Mac quest', 'Phone quest']));

    // Undo the Mac's add: the phone's quest must survive, everywhere.
    macSheet = mac.record(macSheet, { type: 'revert', patches: inverseOf(before, after)! }, '2026-12-13T09:02:00.000Z', DAY).sheet;
    macSheet = (await mac.sync(macSheet)).sheet;
    phoneSheet = (await phone.sync(phoneSheet)).sheet;
    for (const s of [macSheet, phoneSheet]) {
      const titles = s.quests.map((q) => q.title);
      expect(titles).toContain('Phone quest');
      expect(titles).not.toContain('Mac quest');
    }
    expect(synced(phoneSheet)).toEqual(synced(macSheet));
  });
});

describe('Import / Reset rebase', () => {
  it('replaces the shared checkpoint on every device', async () => {
    const drive = new MemoryDriveOpTransport();
    const mac = await engine(drive);
    let macSheet = (await mac.sync(baseline())).sheet;
    const phone = await engine(drive);
    let phoneSheet = (await phone.sync(baseline())).sheet;
    macSheet = mac.record(macSheet, { type: 'appendInboxEntry', text: 'before import' }, AT, DAY).sheet;
    macSheet = (await mac.sync(macSheet)).sheet;

    const imported: SheetV2 = { ...createStarterSheet(DAY), name: 'Imported hero' };
    mac.rebase(imported);
    macSheet = (await mac.sync(imported)).sheet;
    phoneSheet = (await phone.sync(phoneSheet)).sheet;

    expect(macSheet.name).toBe('Imported hero');
    expect(phoneSheet.name).toBe('Imported hero');
    expect(phoneSheet.inbox.map((i) => i.text)).not.toContain('before import');
    expect(synced(phoneSheet)).toEqual(synced(macSheet));

    // Ops after the rebase still flow.
    phoneSheet = phone.record(phoneSheet, { type: 'appendInboxEntry', text: 'after import' }, '2026-12-13T10:00:00.000Z', DAY).sheet;
    await phone.sync(phoneSheet);
    macSheet = (await mac.sync(macSheet)).sheet;
    expect(macSheet.inbox.map((i) => i.text)).toContain('after import');
  });
});
