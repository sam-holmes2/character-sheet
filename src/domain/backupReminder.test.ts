import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { backupDue, backupWords, countRows, isHardDay, type BackupMark } from './backupReminder';

const DAY = 86_400_000;
const now = new Date('2026-06-20T12:00:00');
const nowMs = now.getTime();
const mark = (days: number, saved = true, more: Partial<BackupMark> = {}): BackupMark => ({ sinceMs: nowMs - days * DAY, saved, held: { sheet: 100, rest: 100 }, ...more });
const checkedIn = (date: string, value: number, low = value) => {
  const sheet = createBlankSheet('2026-06-20');
  sheet.checkInHistory = [{ date, measures: { clarity: value, energy: value, mindset: value, connection: low } as never }];
  return sheet;
};

describe('when to suggest a backup', () => {
  it('needs both time and changes', () => {
    expect(backupDue(mark(14), { sheet: 120, rest: 105 }, false, nowMs)).toBe(true);
    expect(backupDue(mark(13), { sheet: 220, rest: 105 }, false, nowMs)).toBe(false);
    expect(backupDue(mark(30), { sheet: 104, rest: 105 }, false, nowMs)).toBe(false);
    expect(backupDue(mark(42), { sheet: 104, rest: 105 }, false, nowMs)).toBe(true);
    expect(backupDue(mark(400), { sheet: 100, rest: 100 }, false, nowMs)).toBe(false);
  });
  it('comes sooner with no backup at all', () => {
    expect(backupDue({ sinceMs: nowMs - 7 * DAY, saved: false }, { sheet: 30, rest: 0 }, false, nowMs)).toBe(true);
  });
  it('counts only what Drive does not hold when the sheet is in Drive', () => {
    expect(backupDue(mark(20), { sheet: 300, rest: 100 }, true, nowMs)).toBe(false);
    expect(backupDue(mark(20), { sheet: 100, rest: 130 }, true, nowMs)).toBe(true);
  });
  it('stays away after Not now', () => {
    const held = { sheet: 300, rest: 100 };
    expect(backupDue(mark(30, true, { quietUntilMs: nowMs + 1 }), held, false, nowMs)).toBe(false);
    expect(backupDue(mark(30, true, { quietUntilMs: nowMs }), held, false, nowMs)).toBe(true);
  });
  it('says what would be lost', () => {
    expect(backupWords(mark(22), false, 'phone', nowMs)).toBe('Your last one was 3 weeks ago. If you lose this phone, your sheet and chats go with it.');
    expect(backupWords(mark(9, false), true, 'device', nowMs)).toBe('You don’t have one yet. If you lose this device, your chats go with it.');
  });
  it('counts entries at any depth', () => {
    expect(countRows({ a: [1, { b: [2, 3] }], c: { d: ['x'] }, e: 'words' })).toBe(5);
  });
});

describe('a hard day', () => {
  it('is a low latest Check-in, today or yesterday', () => {
    expect(isHardDay(checkedIn('2026-06-20', 40), now)).toBe(true);
    expect(isHardDay(checkedIn('2026-06-19', 40), now)).toBe(true);
    expect(isHardDay(checkedIn('2026-06-18', 40), now)).toBe(false);
    expect(isHardDay(checkedIn('2026-06-20', 70, 20), now)).toBe(true);
    expect(isHardDay(checkedIn('2026-06-20', 60), now)).toBe(false);
    expect(isHardDay(createBlankSheet('2026-06-20'), now)).toBe(false);
  });
});
