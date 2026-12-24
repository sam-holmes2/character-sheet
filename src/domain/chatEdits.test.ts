import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { asTapped, cardsSoFar, describeOffer, mayEdit, offerIsOnSheet, onlyAdds, readOffers, stillDoing, takesAway, waitsForYes, yesToAdding } from './chatChanges';
import { buildTurn, NEW_COMPANION } from './companion';
import { limitOffers, rememberOffers } from './offerLimit';
import { isCs28QuestScheduledOn, splitDoNowUpcoming } from './questSchedule';
import { applyRevert, inverseOf } from './revert';
import { describeSheetOperation } from '../adapters/ai';
import { makeRecord } from './opLog';
import { normalizeV2 } from './importV1';
import { parseShard, serialiseForShard } from '../adapters/opSync';
import type { Quest, SheetOperation, SheetV2 } from './types';

/** A Tuesday. */
const DAY = '2026-12-22';
const apply = (sheet: SheetV2, ops: SheetOperation[]) => applySheetOperations(sheet, ops, DAY).sheet;
const offer = (sheet: SheetV2, ...changes: unknown[]) => readOffers(changes, sheet, DAY);
const says = (sheet: SheetV2, ...changes: unknown[]) => { const ops = offer(sheet, ...changes); return ops.map((op) => describeOffer(op, ops, sheet)); };
const tap = (sheet: SheetV2, ...changes: unknown[]) => apply(sheet, offer(sheet, ...changes).map((op) => asTapped(op, sheet, `${DAY}T12:00:00Z`)));
const quest = (sheet: SheetV2, title: string): Quest => sheet.quests.find((q) => q.title === title)!;

/** Odette is made up. */
const odette = () => {
  const start = tap(createBlankSheet(),
    { kind: 'quest', title: 'Paint the shed' }, { kind: 'quest', title: 'Renew the passport', date: '2026-12-28', time: '10:00' },
    { kind: 'habit', title: 'Water the ferns', days: [2, 5] },
    { kind: 'enemy', custom: true, name: 'The Fog', creature: 'wraith' }, { kind: 'skill', class: 'bard', name: 'Fiddle' },
    { kind: 'ally', name: 'Bruno', person: true }, { kind: 'value', name: 'Quiet mornings' },
    { kind: 'achievement', title: 'Swam the lake' }, { kind: 'period', name: 'The bakery years', date: '2019' });
  return tap(start, { kind: 'change', name: 'Water the ferns', repeat: 'every 3 days' });
};

describe('Quests changed from the chat', () => {
  it('moves, clears, repeats and sorts one, and says so', () => {
    const sheet = odette();
    expect(quest(tap(sheet, { kind: 'change', name: 'paint the shed', date: '2026-12-30', time: '9:30', priority: 2 }), 'Paint the shed')).toMatchObject({ dueDate: '2026-12-30', dueTime: '09:30', priority: 2 });
    const bare = quest(tap(sheet, { kind: 'change', name: 'Renew the passport', clear: ['date', 'time'] }), 'Renew the passport');
    expect([bare.dueDate, bare.dueTime || undefined]).toEqual([undefined, undefined]);
    const weekly = quest(tap(sheet, { kind: 'change', name: 'Paint the shed', repeat: 'every other week' }), 'Paint the shed');
    expect(weekly).toMatchObject({ kind: 'regular', recurrence: { freq: 'weekly', interval: 2 }, nextDue: DAY });
    const once = quest(tap(sheet, { kind: 'change', name: 'Water the ferns', clear: ['repeat'] }), 'Water the ferns');
    expect([once.recurrence, once.nextDue, once.daysOfWeek]).toEqual([undefined, undefined, undefined]);
    expect(says(sheet, { kind: 'change', name: 'Paint the shed', date: '2026-12-30' })[0]).toContain('30 Dec');
    expect(says(sheet, { kind: 'change', name: 'Renew the passport', clear: ['date'] })[0]).toContain('no date');
  });

  it('takes back, misses and skips one', () => {
    const sheet = tap(odette(), { kind: 'quest_done', name: 'Paint the shed' }, { kind: 'quest_done', name: 'Water the ferns' });
    expect(quest(sheet, 'Water the ferns').completedDates).toEqual([DAY]);
    const undone = tap(sheet, { kind: 'quest_undone', name: 'Paint the shed' }, { kind: 'quest_undone', name: 'Water the ferns' });
    expect(undone.quests.flatMap((q) => q.completedDates)).toEqual([]);
    expect(quest(undone, 'Water the ferns').nextDue).toBe(DAY);
    const skipped = offer(odette(), { kind: 'skip_quest', name: 'Water the ferns' });
    expect(skipped).toEqual([expect.objectContaining({ type: 'shiftQuestOccurrence', toDateIso: 'skip' })]);
    expect(quest(apply(odette(), []), 'Water the ferns').nextDue).toBe(DAY);
    expect(quest(tap(odette(), { kind: 'quest_missed', name: 'Water the ferns' }), 'Water the ferns').completionStatus).toEqual({ [DAY]: 'missed' });
    expect(quest(tap(odette(), { kind: 'quest_done', name: 'Paint the shed', date: '2026-12-20' }), 'Paint the shed').completedDates).toEqual(['2026-12-20']);
    expect(offer(odette(), { kind: 'quest_done', name: 'Paint the shed', date: '2026-12-29' })).toEqual([]);
  });

  it('adds and ticks small steps without losing ones added since the card was shown', () => {
    const sheet = tap(odette(), { kind: 'step', name: 'Paint the shed', title: 'Buy brushes' });
    const card = offer(sheet, { kind: 'step_done', name: 'Paint the shed', title: 'buy brushes' });
    const later = tap(sheet, { kind: 'step', name: 'Paint the shed', title: 'Sand it' });
    const next = apply(later, card.map((op) => asTapped(op, later, DAY)));
    expect(quest(next, 'Paint the shed').steps?.map((s) => [s.text, s.done])).toEqual([['Buy brushes', true], ['Sand it', false]]);
    expect(offer(sheet, { kind: 'step_done', name: 'Paint the shed', title: 'Buy a ladder' })).toEqual([]);
  });

  it('brings back one they removed', () => {
    const gone = tap(odette(), { kind: 'remove', name: 'Paint the shed' });
    expect(quest(gone, 'Paint the shed')).toBeUndefined();
    expect(quest(tap(gone, { kind: 'restore', name: 'paint the shed' }), 'Paint the shed')).toBeDefined();
  });
});

describe('the rest of the sheet changed from the chat', () => {
  const EACH: [unknown, (s: SheetV2) => unknown, unknown][] = [
    [{ kind: 'hp', name: 'The Fog', amount: 40 }, (s) => s.enemies[0].hp, 40],
    [{ kind: 'importance', name: 'Fiddle', amount: 90 }, (s) => s.skills[0].importance, 90],
    [{ kind: 'private', name: 'The Fog' }, (s) => s.enemies[0].sensitive, true],
    [{ kind: 'change', name: 'Quiet mornings', to: 'need' }, (s) => s.inventory[0].kind, 'essential'],
    [{ kind: 'change', name: 'The bakery years', endDate: '2023' }, (s) => s.story.lifePeriods[0].endDate, '2023'],
    [{ kind: 'title', name: 'Lake Swimmer' }, (s) => s.earnedTitles?.map((t) => t.name), ['Lake Swimmer']],
    [{ kind: 'feature', name: 'Swam the lake' }, (s) => s.achievements[0].featured, true],
    [{ kind: 'note', why: 'Look up kiln prices' }, (s) => s.inbox.map((e) => e.text), ['Look up kiln prices']],
    [{ kind: 'show', name: 'The Fog' }, (s) => s.headerConfig.headerEnemyId === s.enemies[0].id, true],
    [{ kind: 'setting', name: 'background', to: 'castle' }, (s) => s.headerConfig.backdropTheme, 'castle'],
    [{ kind: 'setting', name: 'check-in reminder', to: '4 hours' }, (s) => s.headerConfig.checkInCadenceHours, 4],
    [{ kind: 'setting', name: 'clock', to: 'off' }, (s) => s.headerConfig.showTimer, false],
  ];
  it.each(EACH)('%j changes it, says what will change, syncs, and is not offered again', (change, read, want) => {
    const sheet = apply(odette(), [{ type: 'updateHeaderConfig', patch: { showTimer: true, checkInCadenceHours: 2, backdropTheme: 'forest' } }]);
    const ops = offer(sheet, change);
    expect(ops).toHaveLength(1);
    expect(describeOffer(ops[0], ops, sheet)).toBeTruthy();
    const sent = serialiseForShard({ id: 'phone:1', deviceId: 'phone', seq: 1, at: `${DAY}T12:00:00.000Z`, day: DAY, op: ops[0] });
    expect(parseShard(sent)[0]?.op).toEqual(ops[0]);
    const next = apply(sheet, ops);
    expect(read(next)).toEqual(want);
    expect(offerIsOnSheet(ops[0], next) || ops[0].type === 'hitEnemy').toBe(true);
    expect(offer(next, change)).toEqual([]);
  });

  it('drops what is unknown, unclear or already so', () => {
    const sheet = odette();
    for (const change of [
      { kind: 'hp', name: 'Nobody', amount: 40 }, { kind: 'hp', name: 'The Fog' }, { kind: 'importance', name: 'Fiddle', amount: 400 },
      { kind: 'setting', name: 'background', to: 'spaceship' }, { kind: 'setting', name: 'api key', to: 'on' }, { kind: 'unpin', name: 'Bruno' },
      { kind: 'wear_title', name: 'none' }, { kind: 'restore', name: 'Paint the shed' }, { kind: 'change', name: 'Paint the shed', date: '2026-02-31' },
      { kind: 'change', name: 'Paint the shed', repeat: 'whenever' }, { kind: 'skip_quest', name: 'Paint the shed' }, { kind: 'activity', title: 'Rowing', date: '2027-01-01' },
    ]) expect([change, offer(sheet, change)]).toEqual([change, []]);
  });

  it('counts a title being removed as taking away', () => {
    const sheet = tap(odette(), { kind: 'title', name: 'Lake Swimmer' });
    const ops = offer(sheet, { kind: 'remove', name: 'Lake Swimmer' });
    expect(ops).toEqual([expect.objectContaining({ type: 'removeRow', targetKind: 'title' })]);
    expect(ops.some((op) => takesAway(op))).toBe(true);
  });
});

describe('what chat got wrong without saying so', () => {
  const swam = () => apply(odette(), [{ type: 'upsertJournalEntry', entry: { id: 'j1', date: DAY, text: 'Swam in the cold lake before breakfast', kind: 'reflection' } }]);

  it('says a hit or a check-in is done only once it was tapped', () => {
    const sheet = odette();
    const offered = offer(sheet, { kind: 'hit', name: 'The Fog', amount: 10 });
    expect(offered).toHaveLength(1);
    const next = apply(sheet, offered);
    expect(cardsSoFar([{ offered }], next)).toContain('Not added');
    expect(cardsSoFar([{ offered, tapped: true }], next)).toContain('On the sheet now');
  });

  it('does not put a one-off finished yesterday back under Now', () => {
    const nowOn = (sheet: SheetV2) => splitDoNowUpcoming(sheet.quests, `${DAY}T12:00`).doNow.map((i) => i.quest.title);
    expect(nowOn(odette())).toContain('Paint the shed');
    expect(nowOn(tap(odette(), { kind: 'quest_done', name: 'Paint the shed', date: '2026-12-21' }))).not.toContain('Paint the shed');
  });

  it('still calls an ally or a value new once it is added', () => {
    const sheet = odette();
    const ops = offer(sheet, { kind: 'ally', name: 'Ines', person: true }, { kind: 'value', name: 'Honesty' });
    const next = apply(sheet, ops);
    expect(ops.map((op) => describeOffer(op, ops, next))).toEqual(['Ally: Ines', 'Value: Honesty']);
  });

  it('keeps the time of a habit with no days, as every day', () => {
    expect(quest(tap(odette(), { kind: 'habit', title: 'Stretch', time: '8:00' }), 'Stretch')).toMatchObject({ kind: 'regular', dueTime: '08:00', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] });
  });

  it('keeps the end of a time in their life that ended today', () => {
    expect(tap(odette(), { kind: 'period', name: 'The cafe job', date: '2024-03-01', endDate: DAY }).story.lifePeriods.at(-1)?.endDate).toBe(DAY);
  });

  it('adds to the notes on a Quest, never over them', () => {
    const sheet = tap(odette(), { kind: 'change', name: 'Paint the shed', notes: 'Two coats' });
    const card = offer(sheet, { kind: 'change', name: 'Paint the shed', notes: 'Green, not blue' });
    const later = tap(sheet, { kind: 'change', name: 'Paint the shed', notes: 'Ask Bruno' });
    const next = apply(later, card.map((op) => asTapped(op, later, DAY)));
    expect(quest(next, 'Paint the shed').notes).toBe('Two coats\nAsk Bruno\nGreen, not blue');
    expect(offerIsOnSheet(card[0], next)).toBe(true);
  });

  it('rewords and removes a journal entry, showing the whole of it', () => {
    const sheet = swam();
    const change = { kind: 'change', name: 'cold lake', why: 'Swam in the lake at noon' };
    expect(says(sheet, change)[0]).toContain('Swam in the cold lake before breakfast');
    expect(tap(sheet, change).story.journal).toEqual([expect.objectContaining({ id: 'j1', date: DAY, text: 'Swam in the lake at noon' })]);
    const removing = offer(sheet, { kind: 'remove', name: 'cold lake' });
    expect(removing.every(takesAway)).toBe(true);
    expect(apply(sheet, removing).story.journal).toEqual([]);
    const two = apply(sheet, [{ type: 'upsertJournalEntry', entry: { id: 'j2', date: DAY, text: 'The cold lake again', kind: 'reflection' } }]);
    expect(offer(two, { kind: 'remove', name: 'cold lake' })).toEqual([]);
  });

  it('checks in for an earlier day with a note, and moves a value up', () => {
    const checked = tap(odette(), { kind: 'check_in', measure: 'energy', amount: 30, date: '2026-12-21', why: 'Slept badly' });
    expect(checked.checkInHistory).toEqual([expect.objectContaining({ date: '2026-12-21', measures: { energy: 30 }, note: 'Slept badly' })]);
    expect(offer(odette(), { kind: 'check_in', measure: 'energy', amount: 30, date: '2026-12-29' })).toEqual([]);
    const sheet = tap(odette(), { kind: 'value', name: 'Honesty' });
    expect(offer(sheet, { kind: 'change', name: 'Honesty', to: 'up' })).toEqual([{ type: 'reorderInventoryItem', itemId: sheet.inventory.find((i) => i.name === 'Honesty')!.id, direction: 'up' }]);
  });

  it('never says it will message first where it cannot', () => {
    const ask = [{ from: 'me' as const, text: 'can you message me every morning', at: `${DAY}T09:00:00.000Z` }];
    const system = (can: boolean) => buildTurn(odette(), NEW_COMPANION, DAY, ask, '09:00', null, can).system;
    expect(system(true)).not.toContain('cannot message them first here');
    expect(system(false)).toContain('cannot message them first here');
    expect(system(false)).not.toMatch(/^"(messaging|popUps)"/m);
  });
});

describe('what a second look found', () => {
  const AT = `${DAY}T12:00:00.000Z`;

  it('changes the days of a habit without leaving an older app an empty date', () => {
    const sheet = tap(odette(), { kind: 'habit', title: 'Gym', days: [1, 3] });
    const [op] = offer(sheet, { kind: 'change', name: 'Gym', days: [2, 4] });
    const sent = JSON.parse(serialiseForShard(makeRecord('phone', 1, op, sheet, AT, DAY)));
    expect(JSON.stringify(sent)).not.toContain('null');
    // By hand too: a form that empties a date it never had.
    const byHand = makeRecord('phone', 2, { type: 'updateQuest', questId: quest(sheet, 'Gym').id, patch: { dueDate: undefined, priority: 2 } }, sheet, AT, DAY);
    expect(Object.keys((byHand.op as { patch: object }).patch)).toEqual(['priority']);
    // What an older app left behind is put right when it is read, ticked once and a week on.
    const left = { ...quest(sheet, 'Gym'), daysOfWeek: [2, 4], dueDate: null, nextDue: null, recurrence: null, completedDates: [DAY] } as unknown as Quest;
    expect(isCs28QuestScheduledOn(left, '2026-12-29')).toBeUndefined();
    const read = normalizeV2({ ...sheet, quests: [left] } as unknown as Record<string, unknown>).quests[0];
    expect(Object.values(read)).not.toContain(null);
    expect(read.daysOfWeek).toEqual([2, 4]);
  });

  it.each([{ kind: 'change', name: 'Renew the passport', days: [2] }, { kind: 'reminder', title: 'Renew the passport', time: '09:00', days: [2] }])('a dated Quest given days repeats on them, on an older app too: %j', (change) => {
    const sheet = odette();
    const [op] = offer(sheet, change);
    expect(describeOffer(op, [op], sheet)).toMatch(/tue/i);
    // Read as the older app does, nulls and all.
    const { patch } = JSON.parse(serialiseForShard(makeRecord('phone', 1, op, sheet, AT, DAY))).payload.op as { patch: Partial<Quest> };
    expect(patch).toMatchObject({ kind: 'regular', recurrence: { freq: 'weekly', weekdays: [2] }, nextDue: DAY });
    expect(patch.daysOfWeek ?? undefined).toBeUndefined();
    const old = { ...sheet, quests: sheet.quests.map((q) => (q.title === 'Renew the passport' ? { ...q, ...patch } : q)) };
    const id = quest(old, 'Renew the passport').id;
    const ticked = quest(apply(old, [{ type: 'setQuestDone', questId: id, dateIso: DAY, done: true }]), 'Renew the passport');
    expect(ticked.recurrence).toBeTruthy();
    expect(ticked.nextDue).toBe('2026-12-29');
  });

  it('still clears a date it does have, on the other device too', () => {
    const sheet = odette();
    const [op] = offer(sheet, { kind: 'change', name: 'Renew the passport', clear: ['date'] });
    const got = parseShard(serialiseForShard(makeRecord('phone', 1, op, sheet, AT, DAY)))[0];
    expect(quest(apply(sheet, [got.op]), 'Renew the passport').dueDate).toBeUndefined();
  });

  it('stays private when two devices both make it private', () => {
    const sheet = odette();
    const ops = offer(sheet, { kind: 'private', name: 'The Fog' }).map((op) => asTapped(op, sheet, AT));
    expect(apply(apply(sheet, ops), ops).enemies[0].sensitive).toBe(true);
  });

  it.each([
    [{ kind: 'change', name: 'Paint the shed', date: '2026-12-30' }], [{ kind: 'quest_done', name: 'Paint the shed' }], [{ kind: 'pin', name: 'Paint the shed' }],
    [{ kind: 'private', name: 'Paint the shed' }], [{ kind: 'step', name: 'Paint the shed', title: 'Sand it' }], [{ kind: 'remove', name: 'Paint the shed' }],
    [{ kind: 'hp', name: 'The Fog', amount: 40 }], [{ kind: 'level', name: 'The Fog', amount: 3 }], [{ kind: 'importance', name: 'Fiddle', amount: 90 }],
    [{ kind: 'mastery', name: 'Fiddle', amount: 40 }], [{ kind: 'change', name: 'Bruno', newName: 'Bruno B' }], [{ kind: 'change', name: 'Swam the lake', why: 'Cold' }],
    [{ kind: 'feature', name: 'Swam the lake' }], [{ kind: 'wear_title', name: 'Lake Swimmer' }], [{ kind: 'skip_quest', name: 'Water the ferns' }],
  ])('%j does nothing once its row has gone, and a card can tell', (change) => {
    const sheet = tap(odette(), { kind: 'title', name: 'Lake Swimmer' });
    const ops = offer(sheet, change);
    expect(ops.length).toBeGreaterThan(0);
    expect(stillDoing(ops, sheet, DAY)).toEqual(ops);
    const gone = { ...sheet, quests: [], enemies: [], skills: [], allies: [], achievements: [], earnedTitles: [] };
    expect(stillDoing(ops, gone, DAY)).toEqual([]);
    const added = offer(gone, { kind: 'quest', title: 'Call Ines' });
    expect(stillDoing([...ops, ...added], gone, DAY)).toEqual(added);
  });

  it('names what it stops hiding, and needs a tap for it', () => {
    const sheet = tap(odette(), { kind: 'private', name: 'Paint the shed' });
    const ops = offer(sheet, { kind: 'not_private', name: 'Paint the shed' });
    expect(says(sheet, { kind: 'not_private', name: 'Paint the shed' })[0]).toContain('Paint the shed');
    expect(says(odette(), { kind: 'private', name: 'Paint the shed' })[0]).toContain('Paint the shed');
    expect(onlyAdds(ops, sheet)).toBe(false);
    expect(yesToAdding([{ text: 'Shall I add that?' }], 'yes', ops, false, sheet)).toBe(false);
    expect(yesToAdding([{ text: 'Here it is.' }], 'yes', ops, false, sheet)).toBe(false);
  });

  it('never treats replacing their words as adding', () => {
    const sheet = apply(odette(), [{ type: 'upsertJournalEntry', entry: { id: 'j1', date: DAY, text: 'Swam in the cold lake', kind: 'reflection' } }]);
    const ops = offer(sheet, { kind: 'change', name: 'cold lake', why: 'Swam at noon' });
    expect(ops).toHaveLength(1);
    expect(onlyAdds(ops, sheet)).toBe(false);
    expect(waitsForYes(ops, { personal: false }, sheet, 'apply')).toBe(true);
    expect(yesToAdding([{ text: 'Shall I add that?' }], 'yes', ops, false, sheet)).toBe(false);
    expect(yesToAdding([{ text: 'Shall I change it?' }], 'yes', ops, false, sheet)).toBe(true);
    const fresh = offer(sheet, { kind: 'journal', why: 'A new day' });
    expect(onlyAdds(fresh, sheet) && onlyAdds(fresh, apply(sheet, fresh))).toBe(true);
  });

  it('says what else goes with a Quest', () => {
    const sheet = odette();
    const shed = quest(sheet, 'Paint the shed').id;
    const with2 = { ...sheet, quests: sheet.quests.map((q) => (q.id === shed ? q : { ...q, parentId: shed })) };
    expect(describeSheetOperation({ type: 'removeQuest', questId: shed }, with2, DAY)).toBe('Remove "Paint the shed", with the 2 smaller Quests under it');
    expect(describeSheetOperation({ type: 'removeQuest', questId: shed }, sheet, DAY)).toBe('Remove "Paint the shed"');
  });

  it('says it when a reminder goes, even as the time moves', () => {
    expect(says(odette(), { kind: 'change', name: 'Renew the passport', time: '15:00', clear: ['reminder'] })[0]).toMatch(/at 15:00.*no reminder/);
  });
});

describe('an offer is made once', () => {
  const chat = (said: string, more: object = {}) => ({ said, replies: [], sheet: odette(), earlier: [], outright: false, heard: false, interviewing: false, ...more });
  const yoga = () => offer(odette(), { kind: 'quest', title: 'Try yoga' });
  it('is not made again in another chat, unless they ask', () => {
    const before = rememberOffers([], yoga(), 'one');
    expect(before).toEqual([{ type: 'addQuest', name: 'Try yoga', chatId: 'one' }]);
    expect(rememberOffers(before, yoga(), 'two')).toBe(before);
    expect(limitOffers(yoga(), chat('my sister loves yoga')).offers).toHaveLength(1);
    expect(limitOffers(yoga(), chat('my sister loves yoga', { before })).offers).toEqual([]);
    expect(limitOffers(yoga(), chat('add yoga to my quests', { before, outright: true })).offers).toHaveLength(1);
  });
  it('never suggests how the sheet should look or score unless they ask or name it', () => {
    const sheet = odette();
    const fog = () => offer(sheet, { kind: 'hp', name: 'The Fog', amount: 40 });
    const castle = () => offer(sheet, { kind: 'setting', name: 'background', to: 'castle' });
    expect(limitOffers([...fog(), ...castle()], chat('good film last night', { sheet })).offers).toEqual([]);
    expect(limitOffers(fog(), chat('the fog is down to about 40 now', { sheet })).offers).toHaveLength(1);
    expect(limitOffers(castle(), chat('change it to the castle one', { heard: true, sheet })).offers).toHaveLength(1);
  });
  it('still comes back for a new day, or for one they took before', () => {
    const before = rememberOffers([], yoga(), 'one');
    expect(limitOffers(offer(odette(), { kind: 'quest', title: 'Try yoga', date: '2026-12-29' }), chat('yoga next Tuesday', { before })).offers).toHaveLength(1);
    const took = tap(odette(), { kind: 'quest', title: 'Try yoga' }, { kind: 'quest_done', name: 'Try yoga' });
    expect(limitOffers(yoga(), chat('yoga again?', { before, sheet: took })).offers).toHaveLength(1);
  });
});

it('is told how to change things when they name something on the sheet, and sees the Inbox only when they bring it up', () => {
  const sheet = tap(odette(), { kind: 'note', why: 'Look up kiln prices' });
  const may = (text: string) => mayEdit([{ text }], sheet);
  expect(['passport is now at 3pm', 'bin the shed quest', 'the fog is down to 30', 'make it every 3 days'].map(may)).toEqual(['sheet', 'sheet', 'sheet', 'sheet']);
  expect(['good film last night', 'my nan is unwell', 'I watched telly until late'].map(may)).toEqual([false, false, false]);
  const told = (text: string) => buildTurn(sheet, NEW_COMPANION, DAY, [{ from: 'me', text, at: DAY }], '18:00').system;
  expect(told('take the kiln thing out of my inbox')).toContain('Look up kiln prices');
  expect(told('rename the fog')).not.toContain('Look up kiln prices');
});

it('never tells the AI a name they marked private, wherever else it is written', () => {
  const bin = (id: string, title: string, sensitive?: boolean) => ({ id, removedAt: DAY, quest: { ...quest(odette(), 'Paint the shed'), id, title, ...(sensitive ? { sensitive } : {}) }, children: [] });
  let sheet = tap(odette(), { kind: 'title', name: 'Zephyr Slayer' }, { kind: 'title', name: 'Early Riser' }, { kind: 'note', why: 'Zephyr on Monday' }, { kind: 'note', why: 'Look up kilns' },
    { kind: 'step', name: 'Paint the shed', title: 'Hide the Zephyr box' }, { kind: 'step', name: 'Paint the shed', title: 'Buy brushes' });
  sheet = { ...sheet, quests: [...sheet.quests, { ...quest(sheet, 'Paint the shed'), id: 'z', title: 'Zephyr', steps: [], sensitive: true }], questBin: [bin('b1', 'Pack for Zephyr'), bin('b2', 'Descale the kettle')],
    allies: [...sheet.allies, ...['Zephyr Hall', 'Harbour'].map((name) => ({ ...sheet.allies[0], id: name, name, kind: 'scene' as const }))] };
  const { system } = buildTurn(sheet, NEW_COMPANION, DAY, [{ from: 'me', text: 'change my inbox', at: DAY }], '18:00');
  for (const plain of ['Early Riser', 'Look up kilns', 'Buy brushes', 'Descale the kettle', 'Harbour']) expect(system).toContain(plain);
  expect(system).not.toMatch(/zephyr/i);
});

it('every change can be undone', () => {
  const sheet = odette();
  for (const change of [{ kind: 'change', name: 'Water the ferns', clear: ['repeat'] }, { kind: 'change', name: 'Renew the passport', clear: ['date', 'time'] }, { kind: 'hp', name: 'The Fog', amount: 40 }, { kind: 'setting', name: 'background', to: 'castle' }]) {
    const next = tap(sheet, change);
    const back = applyRevert(next, inverseOf(sheet, next)!);
    expect(back.quests).toEqual(sheet.quests);
    expect(back.enemies).toEqual(sheet.enemies);
    expect(back.headerConfig).toEqual(sheet.headerConfig);
  }
});
