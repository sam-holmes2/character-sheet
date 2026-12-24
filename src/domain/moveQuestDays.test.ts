import { expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { openDates, splitDoNowUpcoming } from './questSchedule';
import type { Quest, SheetOperation, SheetV2 } from './types';

/** Gym is Monday, Wednesday and Friday. Moving one of them leaves every other one where it was. */
const [WED, THU, FRI, SAT, MON, TUE] = ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28', '2026-12-29'];
const gym: SheetV2 = {
  ...createBlankSheet(),
  quests: [{ id: 'gym', title: 'Gym', kind: 'regular', priority: 2, completedDates: [], xpReward: 10, progress: 0, nextDue: WED, recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], anchor: WED } } as Quest],
};
const run = (s: SheetV2, day: string, ...ops: SheetOperation[]) => applySheetOperations(s, ops, day).sheet;
const move = (s: SheetV2, from: string, to: string, today = WED) => run(s, today, { type: 'shiftQuestOccurrence', questId: 'gym', fromDateIso: from, toDateIso: to });
const tick = (s: SheetV2, day: string) => run(s, day, { type: 'setQuestDone', questId: 'gym', done: true, dateIso: day });
const wake = (s: SheetV2, day: string) => run(s, day, { type: 'rollForwardQuests', todayIso: day });
const next = (s: SheetV2) => s.quests[0].nextDue;
const open = (s: SheetV2, today = WED) => openDates(s.quests[0], today, 5);

it('Wednesday moved to Saturday: Friday is still on, then Saturday, then Monday', () => {
  const moved = move(gym, WED, SAT);
  expect(open(moved)).toEqual([FRI, SAT, MON]);
  expect(next(moved)).toBe(FRI);
  expect(splitDoNowUpcoming(moved.quests, `${WED}T23:00`).doNow).toEqual([]);
  expect(next(tick(moved, FRI))).toBe(SAT);
  expect(open(tick(moved, FRI), FRI)).toEqual([SAT, MON, '2026-12-30']);
  expect(next(tick(tick(moved, FRI), SAT))).toBe(MON);
});

it('a Friday missed while Saturday waits is logged as missed', () => {
  const missed = wake(move(gym, WED, SAT), SAT).quests[0];
  expect([missed.completionStatus?.[FRI], missed.nextDue]).toEqual(['missed', SAT]);
});

it('"Tomorrow" three times moves the one Wednesday, and Friday stays', () => {
  const thrice = move(move(move(gym, WED, THU), THU, FRI), FRI, SAT);
  expect(open(thrice)).toEqual([FRI, SAT, MON]);
});

it('on the day two of them meet, moving takes both off today', () => {
  const met = move(move(gym, WED, FRI), FRI, SAT, FRI);
  expect(open(met, FRI)).toEqual([SAT, MON, '2026-12-30']);
  expect(next(met)).toBe(SAT);
});

it.each([[THU], [FRI], [SAT]])('moved to %s and back is as it was', (there) => {
  const back = move(move(gym, WED, there), there, WED);
  expect(open(back)).toEqual([WED, FRI, MON]);
  expect(next(tick(back, WED))).toBe(FRI);
  expect(back.quests[0].dateOverrides ?? {}).toEqual({});
});

it('Friday can be moved while the moved Wednesday waits', () => {
  expect(open(move(move(gym, WED, SAT), FRI, TUE))).toEqual([SAT, MON]);
  expect(next(move(move(gym, WED, SAT), FRI, THU))).toBe(THU);
});

it('skipping the moved one keeps the rest', () => {
  const skipped = run(move(gym, WED, SAT), WED, { type: 'shiftQuestOccurrence', questId: 'gym', fromDateIso: SAT, toDateIso: 'skip' });
  expect(open(skipped)).toEqual([FRI, MON]);
});

it('asked on a day it is not on, it moves the next one', () => {
  const done = tick(gym, WED);
  expect(open(move(done, THU, SAT, THU), THU)).toEqual([SAT, MON]);
});

it('one that repeats after it is done has just the one, on its new day', () => {
  const after = { ...gym, quests: [{ ...gym.quests[0], recurrence: { freq: 'daily', interval: 2, anchor: WED, afterCompletion: true } } as Quest] };
  const moved = move(after, WED, MON);
  expect(next(moved)).toBe(MON);
  expect(next(tick(moved, MON))).toBe('2026-12-30');
});

it('any run of moves changes only the days it names', () => {
  // The same made-up order every time.
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const day = (n: number) => new Date(Date.UTC(2026, 11, 23 + n, 12)).toISOString().slice(0, 10);
  const far = (s: SheetV2, today: string) => openDates(s.quests[0], today, 40).filter((d) => d <= day(35));
  const byWeekday = { ...gym, quests: [{ ...gym.quests[0], recurrence: undefined, nextDue: undefined, daysOfWeek: [1, 3, 5] } as Quest] };
  for (let turn = 0; turn < 40; turn += 1) {
    let sheet = turn % 2 ? gym : byWeekday;
    for (let i = 0; i < 6; i += 1) {
      const before = far(sheet, WED);
      const from = before[pick(6)];
      const free = Array.from({ length: 30 }, (_, n) => day(n)).filter((d) => !before.includes(d));
      const to = pick(5) ? free[pick(free.length)] : 'skip';
      sheet = move(sheet, from, to);
      const want = [...before.filter((d) => d !== from), ...(to === 'skip' ? [] : [to])].sort();
      expect(far(sheet, WED)).toEqual(want);
      if (turn % 2) expect(next(sheet)).toBe(want[0]);
    }
  }
}, 60_000);
