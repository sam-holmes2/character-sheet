import { describe, expect, it } from 'vitest';
import { parseLogArgs, sanitizePendingOps } from './pendingOps';
import { backfillRest, restMinutesForDate, startRest } from './restTimers';

describe('chat backfill', () => {
  it('parses day-level log commands and rejects anything else', () => {
    expect(parseLogArgs(['rest', '45'], '2026-12-13')).toEqual({ type: 'logRest', kind: 'rest', date: '2026-12-13', minutes: 45 });
    expect(parseLogArgs(['rest', 'yin', '30', '--date', '2026-12-12'], '2026-12-13')).toEqual({ type: 'logRest', kind: 'rest', date: '2026-12-12', minutes: 30 });
    expect(parseLogArgs(['activity', 'Walk', '30', '--date', '2026-12-12'], '2026-12-13')).toEqual({ type: 'logActivity', title: 'Walk', date: '2026-12-12', minutes: 30 });
    expect(parseLogArgs(['rest', 'sleep'], '2026-12-13')).toBeNull();
    expect(parseLogArgs(['rest', 'nap', '-5'], '2026-12-13')).toBeNull();
  });

  it('keeps only allowlisted ops from the queue file', () => {
    const ops = sanitizePendingOps([
      { id: 'po_abc1234', queuedAt: 'x', op: { type: 'logRest', kind: 'rest', date: '2026-12-13', minutes: 25 } },
      { id: 'po_abc1235', op: { type: 'resetSheet' } },
      { id: 'bad id', op: { type: 'logRest', kind: 'nap', date: '2026-12-13', minutes: 25 } },
    ]);
    expect(ops.map((o) => o.id)).toEqual(['po_abc1234']);
  });

  it('backfills minutes into the day without breaking a running timer', () => {
    const running = startRest([], 'rest', new Date('2026-12-13T18:00:00'));
    const log = backfillRest([{ kind: 'yin', startedAt: '2026-12-13T09:00:00', endedAt: '2026-12-13T09:20:00', minutes: 20 }, ...running], 'rest', '2026-12-13', 25);
    expect(log.at(-1)!.endedAt).toBeUndefined();
    expect(restMinutesForDate(log, '2026-12-13', new Date('2026-12-13T18:10:00'))).toEqual({ rest: 55 });
  });
});

describe('CS-28 quest import queue', () => {
  it('keeps allowlisted quest fields and drops anything else', () => {
    const [op] = sanitizePendingOps([
      {
        id: 'po_abc123',
        op: {
          type: 'importQuests',
          batch: 'todoist-2026-12-13',
          quests: [
            {
              id: 'todoist-1', kind: 'regular', title: 'Put the bins out', priority: 1, secret: 'x',
              recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-16', weekdays: [3] },
              nextDue: '2026-12-16', labels: ['Home'], steps: [{ text: 'Recycling too' }],
            },
            { kind: 'bogus', title: 'nope' },
          ],
        },
      },
      { id: 'po_def456', op: { type: 'removeImportBatch', batch: 'todoist-2026-12-13' } },
    ]);
    expect(op.op.type).toBe('importQuests');
    if (op.op.type !== 'importQuests') return;
    expect(op.op.quests).toHaveLength(1);
    expect(op.op.quests[0]).not.toHaveProperty('secret');
    expect(op.op.quests[0].recurrence?.weekdays).toEqual([3]);
    expect(op.op.quests[0].steps?.[0]).toEqual({ id: 'step-1', text: 'Recycling too', done: false });
  });
});

import { collectUnapplied as collectUnappliedForTest } from './pendingOps';

describe('queue reaches every browser intact', () => {
  it('merges all unapplied batches and ops into one apply, skipping ones this browser did', () => {
    const period = (id: string) => ({ type: 'upsertLifePeriod' as const, period: { id, name: id, startDate: '2026-01-01', category: 'foundation' as const } });
    const replays = [
      { id: 'rp_old-batch', label: 'old', ops: [period('a')] },
      { id: 'rp_new-one', label: 'n1', ops: [period('b')] },
      { id: 'rp_new-two', label: 'n2', ops: [period('c')] },
    ];
    const ops = [{ id: 'po_abcdef1', queuedAt: '', op: { type: 'logRest' as const, kind: 'rest' as const, date: '2026-12-13', minutes: 30 } }];
    const out = collectUnappliedForTest(replays as never, ops as never, new Set(['rp_old-batch']), new Set());
    expect(out.ops.map((o) => (o as { period?: { id: string } }).period?.id ?? o.type)).toEqual(['b', 'c', 'logRest']);
    expect(out.replayIds).toEqual(['rp_new-one', 'rp_new-two']);
    expect(out.opIds).toEqual(['po_abcdef1']);
  });
});

import { sanitizeReplays as sanitizeReplaysForTitles } from './pendingOps';
import { applySheetOperations as applyForTitles } from './actions';
import { createStarterSheet as seedForTitles } from './seedSheet';

describe('upsertTitle replay', () => {
  const title = { id: 'unyielding', name: 'the Unyielding', why: 'Back on the mats after every break since 2017', source: 'titles thread', earnedAt: '2026-12-13' };
  it('allowlists clean titles and drops junk', () => {
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-13-titles', label: 't', ops: [
      { type: 'upsertTitle', title },
      { type: 'upsertTitle', title: { ...title, id: 'bad id!' } },
      { type: 'upsertTitle', title: { ...title, id: 'x', name: '' } },
      { type: 'upsertTitle', title: { ...title, id: 'y', extra: 'leak' } },
    ] }]);
    expect(batch.ops).toHaveLength(2);
    expect(JSON.stringify(batch.ops)).not.toContain('leak');
  });
  it('is idempotent by id and wearable', () => {
    const op = { type: 'upsertTitle' as const, title };
    let sheet = applyForTitles(seedForTitles('2026-12-13'), [op, op, { ...op, title: { ...title, why: 'updated' } }], '2026-12-13').sheet;
    expect(sheet.earnedTitles).toHaveLength(1);
    expect(sheet.earnedTitles?.[0].why).toBe('updated');
    sheet = applyForTitles(sheet, [{ type: 'wearTitle', titleId: 'unyielding' }], '2026-12-13').sheet;
    expect(sheet.wornTitleId).toBe('unyielding');
  });
});

describe('skill and enemy wording from a card answer', () => {
  it('changes the words, never the scores', () => {
    const sheet = seedForTitles('2026-12-13');
    const skill = sheet.skills[0];
    const enemy = sheet.enemies[0];
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-14-answer', label: 'a', ops: [
      { type: 'updateSkillInfo', skillId: skill.id, patch: { description: 'New words', mastery: 100, dangers: ['Tired'] } },
      { type: 'updateEnemyInfo', enemyId: enemy.id, patch: { counter: 'Stop on time', hp: 0 } },
      { type: 'updateEnemyInfo', enemyId: enemy.id, patch: { hp: 0 } },
    ] }]);
    expect(batch.ops).toHaveLength(2);
    const after = applyForTitles(sheet, batch.ops, '2026-12-14').sheet;
    expect(after.skills[0]).toEqual({ ...skill, description: 'New words', dangers: ['Tired'] });
    expect(after.enemies[0]).toEqual({ ...enemy, counter: 'Stop on time' });
  });

  it('carries the player own skill name from a card answer, never scores', () => {
    const sheet = seedForTitles('2026-12-13');
    const skill = sheet.skills[0];
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-23-own-name', label: 'a', ops: [
      { type: 'editRosterText', targetKind: 'skill', id: skill.id, text: { name: '  Act on what you have learned ', mastery: 100 } },
      { type: 'editRosterText', targetKind: 'skill', id: skill.id, text: { name: '   ' } },
      { type: 'editRosterText', targetKind: 'quest', id: skill.id, text: { name: 'x' } },
    ] }]);
    expect(batch.ops).toHaveLength(1);
    const after = applyForTitles(sheet, batch.ops, '2026-12-14').sheet;
    expect(after.skills[0]).toEqual({ ...skill, playerText: { name: 'Act on what you have learned' } });
  });
});

describe('CS-86 user-approved score replay', () => {
  it('keeps whole-number scores only and applies them idempotently', () => {
    const sheet = seedForTitles('2026-12-13');
    const [a, b] = sheet.skills;
    const enemy = sheet.enemies[0];
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-cs86-test', label: 's', ops: [
      { type: 'setScores',
        skills: [{ skillId: a.id, mastery: 92, importance: 15, description: 'no' }, { skillId: b.id, mastery: 101 }, { skillId: '', importance: 50 }],
        enemies: [{ enemyId: enemy.id, rank: 2 }, { enemyId: 'x', rank: 6 }] },
      { type: 'setScores', skills: [], enemies: [] },
    ] }]);
    expect(batch.ops).toEqual([{ type: 'setScores', skills: [{ skillId: a.id, mastery: 92, importance: 15 }], enemies: [{ enemyId: enemy.id, rank: 2 }] }]);
    const once = applyForTitles(sheet, batch.ops, '2026-12-19').sheet;
    expect(once.skills[0]).toEqual({ ...a, mastery: 92, importance: 15, momentumDelta: 92 - a.mastery });
    expect(once.skills[1]).toEqual(b);
    expect(once.enemies[0]).toEqual({ ...enemy, rank: 2 });
    const twice = applyForTitles(once, batch.ops, '2026-12-19').sheet;
    expect(twice.skills).toEqual(once.skills);
    expect(twice.enemies).toEqual(once.enemies);
  });
});

describe('quest clean-up replays', () => {
  it('re-schedules a recurring quest only with a clean rule and next due date', () => {
    const rule = { freq: 'daily', interval: 5, anchor: '2026-12-18', text: 'every 5 days' };
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-resched', label: 'r', ops: [
      { type: 'updateQuest', questId: 'q1', patch: { recurrence: rule, nextDue: '2026-12-23' } },
      { type: 'updateQuest', questId: 'q2', patch: { nextDue: '2026-12-23' } },
      { type: 'updateQuest', questId: 'q3', patch: { recurrence: { freq: 'hourly', interval: 1, anchor: 'x' } } },
    ] }]);
    expect(batch.ops).toEqual([{ type: 'updateQuest', questId: 'q1', patch: { recurrence: rule, nextDue: '2026-12-23' } }]);
  });

  it('keeps removeQuest and the action fields of updateQuest', () => {
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-16-quests', label: 'q', ops: [
      { type: 'removeQuest', questId: 'a75ac01e' },
      { type: 'updateQuest', questId: 'x', patch: { title: 'Book a GP slot', nextStep: 'Open the app', doneWhen: 'Booked', priority: 1 } },
      { type: 'removeQuest' },
    ] }]);
    expect(batch.ops).toEqual([
      { type: 'removeQuest', questId: 'a75ac01e' },
      { type: 'updateQuest', questId: 'x', patch: { title: 'Book a GP slot', nextStep: 'Open the app', doneWhen: 'Booked' } },
    ]);
  });

  it('sanitizes dueTime and dueTimeByWeekday on updateQuest replays', () => {
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-sport-sat', label: 'sport', ops: [
      { type: 'updateQuest', questId: 'sport', patch: { dueTime: '18:00', dueTimeByWeekday: { 6: '09:45', 9: '10:00', 2: 'bad' } } },
    ] }]);
    expect(batch.ops).toEqual([
      { type: 'updateQuest', questId: 'sport', patch: { dueTime: '18:00', dueTimeByWeekday: { 6: '09:45' } } },
    ]);
  });

  it('sanitizes backfillQuestHistory and applies it idempotently with zero XP', () => {
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-habit-backfill', label: 'hist', ops: [
      { type: 'backfillQuestHistory', questId: 'quest-choir', dates: ['2026-11-10', 'bad-date', '2026-11-10', '2026-11-06'] },
      { type: 'backfillQuestHistory', questId: 'quest-choir', dates: ['not-a-day'] },
    ] }]);
    expect(batch.ops).toEqual([
      { type: 'backfillQuestHistory', questId: 'quest-choir', dates: ['2026-11-06', '2026-11-10'], outcome: 'on_time' },
    ]);
    const sheet = seedForTitles('2026-12-19');
    const beforeXp = sheet.xpTotal;
    const after1 = applyForTitles(sheet, batch.ops, '2026-12-19').sheet;
    const after2 = applyForTitles(after1, batch.ops, '2026-12-19').sheet;
    expect(after1.xpTotal).toBe(beforeXp);
    expect(after2).toEqual(after1);
    const q = after1.quests.find((x) => x.id === 'quest-choir')!;
    expect(q.completedDates).toContain('2026-11-06');
    expect(q.completedDates).toContain('2026-11-10');
  });

  it('sanitizes upsertJournalEntry and applies it idempotently', () => {
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-journal-test', label: 'j', ops: [
      { type: 'upsertJournalEntry', entry: { id: 'j-2022-w06', date: '2022-02-07', kind: 'reflection', chapter: '2022-W06', text: '  Week 6 summary  ' } },
      { type: 'upsertJournalEntry', entry: { id: 'bad id!', date: '2022-02-07', kind: 'reflection', text: 'skip' } },
      { type: 'upsertJournalEntry', entry: { id: 'j-empty', date: '2022-02-07', kind: 'reflection', text: '   ' } },
    ] }]);
    expect(batch.ops).toEqual([
      { type: 'upsertJournalEntry', entry: { id: 'j-2022-w06', date: '2022-02-07', kind: 'reflection', chapter: '2022-W06', text: 'Week 6 summary' } },
    ]);
    const sheet = seedForTitles('2026-12-19');
    const after1 = applyForTitles(sheet, batch.ops, '2026-12-19').sheet;
    const after2 = applyForTitles(after1, batch.ops, '2026-12-19').sheet;
    expect(after2).toEqual(after1);
    expect(after1.story.journal.filter((x) => x.id === 'j-2022-w06')).toHaveLength(1);
  });

  it('sanitizes removeJournalEntry to importer-made ids only', () => {
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-journal-rm', label: 'rm', ops: [
      { type: 'removeJournalEntry', entryId: 'imp-period-week-2026-W43-journal' },
      { type: 'removeJournalEntry', entryId: 'j-own-entry' },
    ] }]);
    expect(batch.ops).toEqual([{ type: 'removeJournalEntry', entryId: 'imp-period-week-2026-W43-journal' }]);
    const sheet = seedForTitles('2026-12-19');
    const seeded = applyForTitles(sheet, [
      { type: 'upsertJournalEntry', entry: { id: 'imp-period-week-2026-W43-journal', date: '2026-10-19', kind: 'reflection', text: 'dup' } },
      { type: 'upsertJournalEntry', entry: { id: 'j-own-entry', date: '2026-10-19', kind: 'reflection', text: 'keep' } },
    ], '2026-12-19').sheet;
    const after = applyForTitles(seeded, batch.ops, '2026-12-19').sheet;
    expect(after.story.journal.map((j) => j.id)).toContain('j-own-entry');
    expect(after.story.journal.map((j) => j.id)).not.toContain('imp-period-week-2026-W43-journal');
  });
});

import { createStarterSheet } from './seedSheet';
import { applySheetOperations as applyOpsForAlly } from './actions';

describe('header ally replay', () => {
  const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-test-ally', label: 'x', ops: [
    { type: 'pinHeaderAlly', name: ' Buster ', fallback: { id: 'ally-buster', kind: 'familiar', artKey: 'Hound', description: 'Dog' } },
    { type: 'pinHeaderAlly', name: 'Buster', fallback: { id: '../evil', kind: 'scene', artKey: 'x', description: 'y' } },
    { type: 'pinHeaderAlly', name: '' },
  ] }]);

  it('keeps a clean pin op and drops a bad fallback or empty name', () => {
    expect(batch.ops).toEqual([
      { type: 'pinHeaderAlly', name: 'Buster', fallback: { id: 'ally-buster', kind: 'familiar', artKey: 'Hound', description: 'Dog' } },
      { type: 'pinHeaderAlly', name: 'Buster' },
    ]);
  });

  it('pins Buster once and unpins every other ally, however often it replays', () => {
    const start = createStarterSheet('2026-12-19');
    const seeded = { ...start, allies: [...start.allies.map((a) => ({ ...a, pinnedToHeader: a.kind !== 'scene' }))] };
    const once = applyOpsForAlly(seeded, [batch.ops[0]], '2026-12-19').sheet;
    const twice = applyOpsForAlly(once, batch.ops, '2026-12-19').sheet;
    for (const s of [once, twice]) {
      const pinned = s.allies.filter((a) => a.pinnedToHeader);
      expect(pinned.map((a) => a.name)).toEqual(['Buster']);
      expect(s.allies.filter((a) => a.name === 'Buster')).toHaveLength(1);
    }
  });
});

import { applySheetOperations as applyForOwner } from './actions';

describe('CS-99 quest owner (which harness picks it up)', () => {
  it('keeps a known owner, drops a quest with a misspelt one, and carries it onto the sheet', () => {
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-19-owner', label: 'o', ops: [
      { type: 'importQuests', batch: 'owners', quests: [
        { id: 'q_agy', kind: 'side', title: 'Paint the fence', owner: 'antigravity' },
        { id: 'q_typo', kind: 'side', title: 'Typo owner', owner: 'gemini' },
        { id: 'q_sam', kind: 'side', title: 'Call Mum' },
      ] },
      { type: 'updateQuest', questId: 'q_sam', patch: { owner: 'codex' } },
      { type: 'updateQuest', questId: 'q_agy', patch: { owner: 'nobody', title: 'Paint the fence well' } },
    ] }]);
    const [imp, good, bad] = batch.ops;
    if (imp.type !== 'importQuests') throw new Error('expected importQuests');
    expect(imp.quests.map((q) => [q.id, q.owner])).toEqual([['q_agy', 'antigravity'], ['q_sam', undefined]]);
    expect(good).toEqual({ type: 'updateQuest', questId: 'q_sam', patch: { owner: 'codex' } });
    expect(bad).toEqual({ type: 'updateQuest', questId: 'q_agy', patch: { title: 'Paint the fence well' } });
    const sheet = applyForOwner(createStarterSheet('2026-12-19'), batch.ops, '2026-12-19').sheet;
    const owners = Object.fromEntries(sheet.quests.filter((q) => q.importBatch === 'owners').map((q) => [q.id, q.owner]));
    expect(owners).toEqual({ q_agy: 'antigravity', q_sam: 'codex' });
  });
});

describe('CS-231 unscored roster replay boundary', () => {
  it('accepts a custom Skill or Enemy only as a replay, never from the chat queue', () => {
    const add = { type: 'addSkill', skill: { id: 'skill-fictional-knack', name: 'Fictional Knack' } };
    expect(sanitizePendingOps([{ id: 'po_cs231abc', op: add }])).toEqual([]);
    const [batch] = sanitizeReplaysForTitles([{ id: 'rp_2026-12-22-boundary', ops: [add, { ...add, skill: { ...add.skill, mastery: 1 } }] }]);
    expect(batch.ops).toEqual([{ type: 'addSkill', skill: { ...add.skill, unplaced: true } }]);
  });
});
