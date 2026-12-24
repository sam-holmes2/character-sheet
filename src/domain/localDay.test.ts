import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { buildBackup } from '../adapters/deviceBackup';
import { nextDailyReset } from '../adapters/gemini';
import { syncAllQuestReminders } from '../adapters/notify';
import { mergeSheetWritingIntoDailyCounts } from '../adapters/wordCount';
import { agoLabel, hoverDateLabel } from '../ui/story/timelineWords';
import { isHardDay } from './backupReminder';
import { createBlankSheet } from './blankSheet';
import { dayOf, msToMidnight } from './localDay';
import { periodActivity } from './periodActivity';
import { openThreads } from './recall';
import type { Quest, SheetV2 } from './types';
import { lastActiveDay } from './welcomeBack';

/** A day is the person's own day: in the evening in New York, and just after midnight in a London summer. */
const HOME = process.env.TZ;
const inZone = (zone: string) => { process.env.TZ = zone; };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
afterAll(() => { if (HOME === undefined) delete process.env.TZ; else process.env.TZ = HOME; });
const blank = createBlankSheet();
const NEW_YEARS_EVE = '2027-01-01T02:00:00.000Z'; // 9pm on 31 December in New York

it('a saved time is the day it was where they are, and a plain day is left alone', () => {
  inZone('America/New_York');
  expect([dayOf(NEW_YEARS_EVE), dayOf('2026-12-31'), dayOf('2026-12-31T23:30:00')]).toEqual(['2026-12-31', '2026-12-31', '2026-12-31']);
  inZone('Europe/London');
  expect(dayOf('2026-06-30T23:30:00.000Z')).toBe('2026-07-01');
  expect(dayOf('')).toBe('');
});

it('midnight comes on time, on the days the clocks change too', () => {
  inZone('Europe/London');
  expect(msToMidnight(new Date(2026, 11, 31, 23, 50))).toBe(10 * 60_000);
  expect(msToMidnight(new Date(2026, 9, 25, 0, 0))).toBe(25 * 3_600_000);
});

it('evening rest, words and check-ins count on the day they happened', () => {
  inZone('America/New_York');
  const sheet = { ...blank, lastCheckInAt: NEW_YEARS_EVE, restLog: [{ kind: 'rest', startedAt: NEW_YEARS_EVE, minutes: 20 }], rawLog: [{ id: 'r', at: NEW_YEARS_EVE, text: 'three small words', status: 'pending' }] } as unknown as SheetV2;
  expect(periodActivity(sheet, '2026-12-01', '2026-12-31').objective.restMinutes).toBe(20);
  expect(lastActiveDay(sheet)).toBe('2026-12-31');
  expect(mergeSheetWritingIntoDailyCounts([{ date: '2026-12-31', total: 0, byHarness: {} }], sheet)[0].total).toBe(3);
});

it('a day the clocks change is a whole day of mode time', () => {
  inZone('Europe/London');
  const sheet = { ...blank, modeLog: [{ mode: 'Work', startedAt: '2026-10-25T23:30:00.000Z' }] } as unknown as SheetV2;
  const minutes = periodActivity(sheet, '2026-10-25', '2026-10-25', Date.parse('2026-10-27T12:00:00Z')).objective.modeMinutes;
  expect(minutes).toEqual([{ mode: 'Work', minutes: 30 }]);
});

it('a hard day counts today and yesterday by the calendar', () => {
  inZone('Europe/London');
  const low = (date: string) => ({ ...blank, checkInHistory: [{ date, measures: { health: 10 } }] }) as unknown as SheetV2;
  expect(isHardDay(low('2026-10-24'), new Date('2026-10-25T23:30:00Z'))).toBe(true);
  expect(isHardDay(low('2026-03-28'), new Date('2026-03-29T23:30:00Z'))).toBe(false);
});

it('a backup is named for the day it was made', () => {
  inZone('America/New_York');
  expect(buildBackup(blank, {} as never, {}, new Date('2027-01-01T03:00:00Z')).filename).toContain('2026-12-31');
});

it('the timeline names the day under the pointer, and counts whole months', () => {
  inZone('America/New_York');
  expect(hoverDateLabel(Date.UTC(2026, 0, 1))).toMatch(/1 Jan 2026/);
  expect(agoLabel(Date.UTC(2026, 1, 1), Date.UTC(2026, 2, 1))).toBe('1 month ago');
});

it('Google’s daily limit resets at midnight Pacific, on the days the clocks change too', () => {
  expect(nextDailyReset(new Date('2026-11-01T07:30:00Z')).toISOString()).toBe('2026-11-02T08:00:00.000Z');
  expect(nextDailyReset(new Date('2026-03-08T08:30:00Z')).toISOString()).toBe('2026-03-09T07:00:00.000Z');
  expect(nextDailyReset(new Date('2026-12-23T20:00:00Z')).toISOString()).toBe('2026-12-24T08:00:00.000Z');
});

it('a plan told in the evening is asked about on the right day', () => {
  inZone('America/New_York');
  const plan = { id: 'f', kind: 'plan', text: 'Interview', said: '', at: '2026-05-01T12:00:00Z', big: true, asks: 1, askedAt: '2026-05-11T02:00:00.000Z' } as never;
  expect(openThreads([plan], '2026-05-13', '20:00').due).toHaveLength(1);
});

const quest = (over: Partial<Quest>) => ({ id: 'q', title: 'Q', kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, dueTime: '15:00', ...over }) as Quest;
const weekly = (...weekdays: number[]) => ({ kind: 'regular' as const, nextDue: '2026-12-23', recurrence: { freq: 'weekly' as const, interval: 1, weekdays, anchor: '2026-12-21' } });
it.each<[string, Partial<Quest>, number]>([
  ['due today', { dueDate: '2026-12-23' }, 1],
  ['due next week', { dueDate: '2026-12-30' }, 0],
  ['a habit on this day', weekly(3), 1],
  ['a habit on another day', { ...weekly(1), nextDue: '2026-12-28' }, 0],
  ['done already', { ...weekly(3), completedDates: ['2026-12-23'] }, 0],
  ['at another time on this day', { ...weekly(3), dueTime: '08:00', dueTimeByWeekday: { 3: '16:00' } }, 1],
])('the browser reminds about a Quest %s: %#', (_, over, count) => {
  inZone('Europe/London');
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  expect(syncAllQuestReminders([quest(over)], () => false, new Date(2026, 11, 23, 9, 0))).toBe(count);
  syncAllQuestReminders([], () => false);
});

it('no saved time is cut to its first ten letters, which is the day in Greenwich', () => {
  const root = join(import.meta.dirname, '..');
  const cut = /(?:\bat|\w+At|\bstartIso|\bnow\.toISOString\(\)|\bnew Date\(\)\.toISOString\(\))\)?\.slice\(0, ?10\)/;
  const found = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^dev\//.test(f))
    .flatMap((f) => readFileSync(join(root, f), 'utf8').split('\n').flatMap((line, i) => (cut.test(line) ? [`${f}:${i + 1} use dayOf() from domain/localDay`] : [])));
  expect(found).toEqual([]);
});
