import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { NEW_COMPANION, readSheetReply, type Companion } from './companion';
import { addFollowUps, addRecap, applyAsk, buildOutreachPrompt, LAST_WORDS, NEW_OUTREACH, nextSlots, nextTimes, outreachId, readOutreach, readShown, shouldWrite, skipSoon, stillWanted, rest, subjects, VAGUE, withFresh, withPrefs, wording, type Outreach } from './outreach';
import type { SheetOperation, SheetV2 } from './types';

const NOW = new Date(2026, 11, 22, 9, 0).getTime();
const DAY = '2026-12-22';
const QUIET = { quietStart: '22:30', quietEnd: '08:00' };
const often: Outreach = { ...NEW_OUTREACH, asked: true, startedMs: NOW };
const on: Outreach = { ...often, prefs: { ...often.prefs, everyDays: 1 } };
const sheetWith = (...ops: SheetOperation[]): SheetV2 => applySheetOperations(createBlankSheet(), ops, DAY).sheet;
const quest = (id: string, title: string, extra = {}): SheetOperation => ({ type: 'addQuest', quest: { id, kind: 'side', title, ...extra } });
const mine: Companion = { ...NEW_COMPANION, facts: [{ id: 'f1', text: 'Misses sea swimming', at: '2026-12-20T10:00:00Z', chatId: 'c', said: 'x' }] };
const write = (sheet: SheetV2, abouts: string[], state = on) => {
  const slots = nextTimes(state, QUIET, NOW).map((atMs) => ({ atMs }));
  return readOutreach({ messages: abouts.map((about, i) => ({ when: i + 1, about, text: `On ${about}` })) }, slots, sheet, mine, state.prefs, () => crypto.randomUUID());
};

describe('the sheet messaging first', () => {
  it('plans one a day inside the chosen hours and keeps the same times when it rewrites', () => {
    const times = nextTimes(on, QUIET, NOW);
    expect(times.map((t) => new Date(t).getDate())).toEqual([23, 24, 25]);
    for (const t of times) {
      expect(new Date(t).getHours()).toBeGreaterThanOrEqual(10);
      expect(new Date(t).getHours()).toBeLessThan(19);
    }
    expect(nextTimes(on, QUIET, NOW + 3 * 3_600_000)).toEqual(times);
  });

  it('starts at two or three a day, well apart, each with its own notification', () => {
    const times = nextTimes(often, QUIET, NOW);
    expect(times).toHaveLength(6);
    const perDay = new Map<number, number>();
    times.forEach((t, i) => {
      const at = new Date(t);
      perDay.set(at.getDate(), (perDay.get(at.getDate()) ?? 0) + 1);
      expect(at.getHours()).toBeGreaterThanOrEqual(10);
      expect(at.getHours()).toBeLessThan(19);
      if (i) expect(t - times[i - 1]).toBeGreaterThanOrEqual(2 * 3_600_000);
    });
    for (const n of [...perDay.values()].slice(0, -1)) expect([2, 3]).toContain(n);
    expect(new Set(times.map(outreachId)).size).toBe(6);
    // Read the first: the rest keep their times.
    expect(nextTimes({ ...often, lastSentMs: times[0] }, QUIET, times[0] + 60_000).slice(0, 5)).toEqual(times.slice(1));
    // Two hours cannot hold three.
    const short = nextTimes({ ...often, prefs: { ...often.prefs, from: '17:00', to: '19:00' } }, QUIET, NOW);
    expect(new Set(short.map((t) => new Date(t).getDate())).size).toBe(6);
  });

  it('skips one that would land while they are already talking, and asks Google for nothing', () => {
    const planned = write(sheetWith(quest('a', 'A'), quest('b', 'B')), ['quest:a', 'quest:b'], often);
    const now = planned[0].atMs - 30 * 60_000;
    const next = skipSoon({ ...often, planned, writtenMs: now - 3_600_000 }, now);
    expect(next.planned).toEqual([planned[1]]);
    expect(shouldWrite(next, false, now)).toBe(false);
    expect(nextTimes({ ...next, planned: [] }, QUIET, now)[0]).toBeGreaterThanOrEqual(now + 2 * 3_600_000);
  });

  it('never writes about hidden, finished or already-reminded quests, or topics switched off', () => {
    const sheet = sheetWith(quest('a', 'Post a letter'), quest('b', 'Hidden errand'), quest('c', 'Done thing'), quest('d', 'Stretch', { dueTime: '08:00' }),
      { type: 'toggleSensitive', targetKind: 'quest', id: 'b' }, { type: 'setQuestDone', questId: 'c', dateIso: DAY, done: true });
    expect([...subjects(sheet, mine, on.prefs.about, DAY).keys()].filter((k) => k !== 'main' && k !== 'open')).toEqual(['quest:a', 'fact:f1']);
    expect(buildOutreachPrompt(sheet, mine, on.prefs, [{ atMs: NOW }], NOW)).not.toContain('Hidden errand');
    for (const no of ['quest:b', 'quest:c', 'made-up']) expect(write(sheet, [no, 'quest:a']).map((m) => m.about)).toEqual(['quest:a']);
    expect(subjects(sheet, mine, { quests: true, talks: false, recaps: false }, DAY).has('fact:f1')).toBe(false);
  });

  it('drops a waiting message once its quest is done or its note is forgotten', () => {
    const sheet = sheetWith(quest('a', 'Post a letter'));
    const state = { ...on, planned: write(sheet, ['quest:a', 'fact:f1']) };
    expect(stillWanted(state, sheet, mine, NOW)).toHaveLength(2);
    const done = applySheetOperations(sheet, [{ type: 'setQuestDone', questId: 'a', dateIso: DAY, done: true }], DAY).sheet;
    expect(stillWanted(state, done, mine, NOW).map((m) => m.about)).toEqual(['fact:f1']);
    expect(stillWanted(state, sheet, NEW_COMPANION, NOW).map((m) => m.about)).toEqual(['quest:a']);
  });

  it('says it will stop on the third with no answer, then waits to be told', () => {
    const planned = write(sheetWith(quest('a', 'A'), quest('b', 'B')), ['quest:a', 'quest:b', 'fact:f1']);
    expect(wording({ ...on, planned }, planned[1])).not.toContain(LAST_WORDS);
    expect(wording({ ...on, planned }, planned[2])).toContain(LAST_WORDS);
    const later = planned[2].atMs + 1;
    expect(shouldWrite({ ...on, planned }, true, later)).toBe(false);
    expect(readShown({ ...on, planned }, later).next.paused).toBe(true);
    expect(readShown({ ...on, planned, tapped: true }, later).next.paused).toBe(false);
    const first = readShown({ ...on, planned }, planned[0].atMs + 1);
    expect(first.shown).toHaveLength(1);
    expect(first.next).toMatchObject({ paused: false, lastSentMs: planned[0].atMs });
    expect(first.next.planned).toHaveLength(2);
  });

  const planned = (extra: object): Companion => ({ ...mine, facts: [...mine.facts, { ...mine.facts[0], id: 'p1', text: 'Has an interview', kind: 'plan', ...extra } as Companion['facts'][number]] });
  const hour = (m: { atMs: number } | undefined) => m && new Date(m.atMs).toString().slice(8, 21);

  it('asks how something went the same day, in the words the chat wrote, without another request', () => {
    const add = (extra: object, state = often, now = NOW) => addFollowUps(state, createBlankSheet(), planned({ ask: 'so how did it go??', ...extra }), QUIET, now, () => 'x');
    const today = add({ day: DAY, time: '14:00' });
    expect(today.planned.map((m) => [hour(m), m.text])).toEqual([['22 2026 16:00', 'so how did it go??']]);
    expect(hour(add({ day: '2026-12-24' }).planned[0])).toBe('24 2026 18:00');
    // Their day ends first, so sooner after it. If there is no time left that day, never.
    expect(hour(add({ day: DAY, time: '19:00' }).planned[0])).toBe('22 2026 20:00');
    expect(add({ day: DAY, time: '19:45' }).planned).toEqual([]);
    expect(add({ day: DAY, time: '08:00' }, often, NOW + 9 * 3_600_000).planned).toEqual([]);
    expect(add({ day: '2026-12-21' }).planned).toEqual([]);
    expect(add({ day: DAY, settled: 'x' }).planned).toEqual([]);
    // Sent or deleted, it does not come back. Moved to another day, it does.
    expect(add({ day: DAY, time: '14:00' }, { ...today, planned: [] }).planned).toEqual([]);
    expect(add({ day: '2026-12-23', time: '14:00' }, { ...today, planned: [] }).planned).toHaveLength(1);
    // Talking just beforehand does not lose it.
    expect(skipSoon(today, today.planned[0].atMs - 60_000).planned).toHaveLength(1);
  });

  it('does not let something big go: the next morning, and once more days later, until they talk about it', () => {
    const big = (extra: object) => planned({ ask: 'how did it go??', big: true, ...extra });
    const tries = (who: Companion, now = NOW, state = often) => addFollowUps(state, createBlankSheet(), who, QUIET, now, () => 'x');
    const both = tries(big({ day: DAY, time: '14:00' }));
    expect(both.planned.map((m) => [hour(m), m.text])).toEqual([['22 2026 16:00', 'how did it go??'], ['25 2026 11:00', 'No rush, but I’m still wondering: how did it go??']]);
    expect(tries(big({ day: DAY, time: '19:45' })).planned.map(hour)).toEqual(['23 2026 11:00', '26 2026 11:00']);
    // The phone was off all day, and nothing was on it yet.
    expect(tries(big({ day: DAY, time: '14:00' }), NOW + 30 * 3_600_000).planned.map(hour)).toEqual(['24 2026 11:00', '27 2026 11:00']);
    // Two at most, and none once they have talked about it.
    expect(tries(big({ day: DAY, time: '14:00' }), NOW, { ...both, planned: [] }).planned).toEqual([]);
    for (const over of [{ settled: 'x' }, { asks: 1 }]) expect(stillWanted(both, createBlankSheet(), big({ day: DAY, time: '14:00', ...over }), NOW)).toEqual([]);
    // Someone who wants a message a week still gets asked about it.
    const weekly = { ...often, prefs: { ...often.prefs, everyDays: 7 }, lastSentMs: NOW - 24 * 3_600_000 };
    expect(tries(big({ day: DAY, time: '14:00' }), NOW, weekly).planned).toHaveLength(2);
    expect(tries(planned({ day: DAY, time: '14:00', ask: 'fun?' }), NOW, weekly).planned).toEqual([]);
  });

  it('stays vague on the phone about something sensitive, and never raises what they asked it not to', () => {
    const who = planned({ day: DAY, time: '14:00', ask: 'how was the scan?', big: true, sensitive: true });
    const [first] = addFollowUps(often, createBlankSheet(), who, QUIET, NOW, () => 'x').planned;
    expect(first).toMatchObject({ text: 'how was the scan?', phone: VAGUE });
    expect(buildOutreachPrompt(createBlankSheet(), who, often.prefs, [{ atMs: NOW }], NOW)).not.toContain('Has an interview');
    expect(subjects(createBlankSheet(), planned({ kind: 'avoid' }), often.prefs.about, DAY).has('fact:p1')).toBe(false);
  });

  it('sends nothing for a day after they sounded at risk, follow-ups and edited ones included', () => {
    const who = planned({ day: DAY, time: '14:00', ask: 'how did it go??', big: true });
    const waiting = addFollowUps(often, createBlankSheet(), who, QUIET, NOW, () => 'x');
    const resting = rest({ ...waiting, planned: waiting.planned.map((m) => ({ ...m, edited: true })) }, NOW);
    expect(resting.planned.every((m) => m.atMs >= NOW + 24 * 3_600_000)).toBe(true);
    const later = [...addFollowUps({ ...resting, planned: [], followed: [] }, createBlankSheet(), who, QUIET, NOW, () => 'x').planned, ...nextSlots(resting, NEW_COMPANION, QUIET, NOW)];
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((m) => m.atMs >= NOW + 24 * 3_600_000)).toBe(true);
  });

  it('still asks about something big after a change of settings or a quiet day clears what was coming', () => {
    const who = planned({ day: DAY, time: '14:00', ask: 'how did it go??', big: true });
    const again = (state: Outreach, now = NOW) => addFollowUps(state, createBlankSheet(), who, QUIET, now, () => 'x').planned.map(hour);
    const waiting = addFollowUps(often, createBlankSheet(), who, QUIET, NOW, () => 'x');
    expect(again(withPrefs(waiting, { ...waiting.prefs, to: '21:00' }, NOW))).toEqual(waiting.planned.map(hour));
    expect(again(rest(waiting, NOW))[0]).toBe('23 2026 11:00');
    // One that was already shown stays counted.
    expect(again(withPrefs(waiting, waiting.prefs, NOW + 9 * 3_600_000), NOW + 9 * 3_600_000)).toEqual(['22 2026 16:00', '25 2026 11:00']);
  });

  it('makes room for a follow-up, and never goes over three a day', () => {
    const sheet = sheetWith(...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => quest(id, id)));
    const full = { ...often, planned: write(sheet, ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => `quest:${id}`), often) };
    const next = addFollowUps(full, sheet, planned({ day: '2026-12-23', time: '13:00', ask: 'how was it?' }), QUIET, NOW, () => 'x').planned;
    expect(next.filter((m) => m.followUp)).toHaveLength(1);
    expect(next.length).toBeLessThanOrEqual(6);
    next.forEach((m, i) => i && expect(m.atMs - next[i - 1].atMs).toBeGreaterThanOrEqual(2 * 3_600_000));
    for (const d of [23, 24, 25]) expect(next.filter((m) => new Date(m.atMs).getDate() === d).length).toBeLessThanOrEqual(3);
  });

  it('has Google word a follow-up the chat did not, and never raises a plan before it happens', () => {
    const who = planned({ day: '2026-12-23', time: '13:00' });
    const slots = nextSlots(often, who, QUIET, NOW);
    const at = slots.findIndex((s) => s.about === 'fact:p1');
    expect(hour(slots[at])).toBe('23 2026 15:00');
    expect(buildOutreachPrompt(createBlankSheet(), who, often.prefs, slots, NOW)).toContain('ask how this went earlier that day: fact:p1');
    const other = slots.findIndex((s) => !s.about);
    const got = readOutreach({ messages: [{ when: other + 1, about: 'fact:p1', text: 'too soon' }, { when: at + 1, about: 'fact:p1', text: 'how was it?' }, { when: 99, about: 'open', text: 'no such time' }] }, slots, createBlankSheet(), who, often.prefs, () => 'x');
    expect(got.map((m) => m.text)).toEqual(['how was it?']);
    expect(buildOutreachPrompt(createBlankSheet(), who, often.prefs, [{ atMs: NOW }], NOW)).not.toContain('Has an interview');
  });

  it('asks Google at most once an hour, and about once a day', () => {
    expect(shouldWrite({ ...on, triedMs: NOW - 60_000 }, true, NOW)).toBe(false);
    expect(shouldWrite({ ...on, triedMs: NOW - 2 * 3_600_000, writtenMs: NOW - 2 * 3_600_000 }, false, NOW)).toBe(false);
    expect(shouldWrite({ ...on, writtenMs: NOW - 21 * 3_600_000 }, false, NOW)).toBe(true);
  });

  it('follows "message me less", named hours and "stop" from chat', () => {
    expect(applyAsk(often, { change: 'less' }, NOW).prefs.everyDays).toBe(1);
    expect(applyAsk(on, { change: 'less' }, NOW).prefs.everyDays).toBe(2);
    expect(applyAsk(on, { change: 'more' }, NOW).prefs.everyDays).toBe(0);
    expect(applyAsk(on, { change: 'none', everyDays: 0 }, NOW).prefs.everyDays).toBe(0);
    expect(applyAsk(on, { change: 'none', everyDays: 7, from: '17:00', to: '20:00' }, NOW).prefs).toMatchObject({ everyDays: 7, from: '17:00', to: '20:00' });
    const off = applyAsk(on, { change: 'off' }, NOW);
    expect(off.prefs.on).toBe(false);
    expect(applyAsk(off, { change: 'on' }, NOW)).toMatchObject({ asked: false, prefs: { on: true } });
    expect(applyAsk({ ...on, asked: false }, { change: 'more' }, NOW).asked).toBe(false);
  });
});

describe('a recap of what it has learned', () => {
  const AT = new Date(NOW - 48 * 3_600_000).toISOString();
  const HOURS = 3_600_000;
  const learned = (extra: Partial<Companion> = {}, text = 'You light up about the sea.'): Companion => ({ ...mine, recap: { text, at: AT }, ...extra });
  const sheet = sheetWith(...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => quest(id, id)));
  const full = (state = often) => ({ ...state, planned: write(sheet, ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => `quest:${id}`), state) });
  const add = (state: Outreach, who = learned(), now = NOW) => addRecap(state, sheet, who, QUIET, now, () => 'r');
  const recaps = (s: Outreach) => s.planned.filter((m) => m.about === 'recap');

  it('takes one ordinary time, so there are never more than three a day, and goes once', () => {
    const before = full();
    const next = add(before);
    expect(recaps(next).map((m) => m.text)).toEqual(['You light up about the sea.']);
    expect(before.planned.map((m) => m.atMs)).toContain(recaps(next)[0].atMs);
    expect(next.planned.length).toBeLessThanOrEqual(before.planned.length);
    expect(add(next)).toBe(next);
    // Not on the heels of the chat it came from.
    const justNow = learned({ recap: { text: 'Mornings suit you.', at: new Date(NOW).toISOString() } });
    expect(recaps(add(often, justNow))[0].atMs).toBeGreaterThanOrEqual(NOW + 48 * HOURS);
    // A note it came from was forgotten or corrected, which empties it.
    expect(recaps({ ...next, planned: stillWanted(next, sheet, learned({ recap: { text: '', at: AT } }), NOW) })).toEqual([]);
    // Deleted in Settings, or already read: that one never comes back.
    expect(recaps(add({ ...next, planned: [] }))).toEqual([]);
  });

  it('leaves about a week between recaps, and drops one that has gone stale or is switched off', () => {
    const next = add(often);
    const { atMs } = recaps(next)[0];
    const read = readShown(next, atMs).next;
    const later = (days: number) => atMs + days * 24 * HOURS;
    const newer = (days: number) => learned({ recap: { text: 'Mornings suit you.', at: new Date(later(days - 2)).toISOString() } });
    const soon = add(read, newer(1), later(1));
    expect(recaps(soon)).toEqual([]);
    expect(recaps(add({ ...read, lastSentMs: later(6) }, newer(6), later(6)))).toHaveLength(1);
    expect(recaps(add(often, learned(), NOW + 8 * 24 * HOURS))).toEqual([]);
    const off = { ...often.prefs, about: { ...often.prefs.about, recaps: false } };
    expect(recaps(add({ ...often, prefs: off }))).toEqual([]);
    expect(stillWanted({ ...next, prefs: off }, sheet, learned(), NOW)).toEqual([]);
  });

  it('is planned again after a quiet day, new settings, or giving way to a follow-up', () => {
    const next = add(often);
    expect(recaps(add(withPrefs(next, next.prefs, NOW)))).toHaveLength(1);
    const quiet = add(rest(next, NOW));
    expect(recaps(quiet)).toHaveLength(1);
    expect(recaps(quiet)[0].atMs).toBeGreaterThanOrEqual(NOW + 24 * HOURS);
    const time = new Date(recaps(next)[0].atMs - 2 * HOURS).toTimeString().slice(0, 5);
    const day = '2026-12-23';
    const who = learned({ facts: [{ id: 'p1', text: 'Has an interview', at: AT, chatId: 'c', said: 'x', kind: 'plan', day, time, ask: 'how did it go??', big: true }] });
    const gave = addFollowUps(next, sheet, who, QUIET, NOW, () => 'f');
    expect(gave.planned.some((m) => m.followUp)).toBe(true);
    expect(recaps(gave)).toEqual([]);
    expect(recaps(add(gave, who))).toHaveLength(1);
  });

  it('is never written by Google, and survives the next batch of messages unless there is no room', () => {
    const next = add(often);
    const [recap] = recaps(next);
    const slots = nextSlots(next, learned(), QUIET, NOW);
    expect(slots.some((s) => s.about === 'recap' || Math.abs(s.atMs - recap.atMs) < 2 * HOURS)).toBe(false);
    expect(buildOutreachPrompt(sheet, learned(), next.prefs, slots, NOW)).not.toContain('light up');
    expect(readOutreach({ messages: [{ when: 1, about: 'recap', text: 'made up' }] }, slots, sheet, learned(), next.prefs, () => 'x')).toEqual([]);
    expect(recaps(withFresh(next, [], NOW))).toEqual([recap]);
    const clash = withFresh(next, [{ ...recap, id: 'n', about: 'quest:a' }], NOW);
    expect(recaps(clash)).toEqual([]);
    expect(recaps(add(clash))).toHaveLength(1);
  });
});

describe('reminders asked for in chat', () => {
  const ask = (change: object, sheet = createBlankSheet(), now = '09:00') => readSheetReply({ reply: 'x', changes: [{ kind: 'reminder', ...change }] }, sheet, DAY, { offered: [], said: '', nowTime: now }).reminders;

  it('sets a new daily one, or a single one for today or tomorrow', () => {
    expect(ask({ title: 'Stretch', time: '8:00', days: [0, 1, 2, 3, 4, 5, 6] })).toMatchObject([{ type: 'addQuest', quest: { title: 'Stretch', kind: 'regular', dueTime: '08:00', daysOfWeek: [0, 1, 2, 3, 4, 5, 6] } }]);
    expect(ask({ title: 'Ring Jo', time: '08:00' })).toMatchObject([{ quest: { dueDate: '2026-12-23' } }]);
    expect(ask({ title: 'Ring Jo', time: '18:00' })).toMatchObject([{ quest: { kind: 'side', dueDate: DAY, dueTime: '18:00' } }]);
  });

  it('uses a matching quest and keeps its days', () => {
    const sheet = sheetWith({ type: 'addQuest', quest: { id: 'q', kind: 'regular', title: 'Stretch', daysOfWeek: [1, 3] } });
    const ops = ask({ title: 'stretch', time: '08:00' }, sheet);
    expect(ops).toEqual([{ type: 'updateQuest', questId: 'q', patch: { dueTime: '08:00', notifyReminder: true, dueTimeByWeekday: undefined } }]);
    expect(applySheetOperations(sheet, ops, DAY).sheet.quests[0]).toMatchObject({ daysOfWeek: [1, 3], dueTime: '08:00' });
  });

  it('ignores one with no real time', () => {
    expect(ask({ title: 'Stretch', time: '25:00' })).toEqual([]);
  });
});
