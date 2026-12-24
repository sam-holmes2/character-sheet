import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { asked, cardUp, isWin, lineFor, mayAsk, mayThank, newMark, opened, thanked, thanksUp, type FeedbackMark } from './feedbackAsk';

const at = (iso: string) => new Date(iso);
const noon = at('2026-06-20T12:00:00');
const ready = (more: Partial<FeedbackMark> = {}): FeedbackMark => ({ ...newMark(), days: ['a', 'b', 'c'], wonMs: noon.getTime() - 60_000, ...more });

describe('when the feedback card may appear', () => {
  it('waits for the third day of use and a win just before', () => {
    expect(mayAsk(ready(), false, noon)).toBe(true);
    expect(mayAsk(ready({ days: ['a', 'b'] }), false, noon)).toBe(false);
    expect(mayAsk(ready({ wonMs: undefined }), false, noon)).toBe(false);
    expect(mayAsk(ready({ wonMs: noon.getTime() - 31 * 60_000 }), false, noon)).toBe(false);
  });
  it('never on a hard day or late at night', () => {
    expect(mayAsk(ready(), true, noon)).toBe(false);
    for (const hour of ['21:30', '02:00', '07:59']) {
      const now = at(`2026-06-20T${hour}:00`);
      expect(mayAsk(ready({ wonMs: now.getTime() }), false, now)).toBe(false);
    }
    const up = asked(ready(), noon.getTime());
    expect(cardUp(up, true, noon)).toBe(false);
    expect(cardUp(up, false, at('2026-06-20T21:05:00'))).toBe(false);
  });
  it('waits 30 days, asks three times at most, and stops for good when told to', () => {
    let mark = ready();
    const shown: string[] = [];
    // A year of finishing something every day at noon.
    for (let d = 0; d < 365; d++) {
      const now = new Date(noon.getTime() + d * 86_400_000);
      mark = { ...mark, wonMs: now.getTime() };
      if (!mayAsk(mark, false, now)) continue;
      shown.push(String(d));
      mark = { ...asked(mark, now.getTime()), open: false };
    }
    expect(shown).toEqual(['0', '30', '60']);
    expect(mayAsk(ready({ stopped: true }), false, noon)).toBe(false);
  });
  it('is gone the next day if nobody answers it', () => {
    const up = asked(ready(), noon.getTime());
    expect(cardUp(up, false, at('2026-06-20T18:00:00'))).toBe(true);
    expect(cardUp(up, false, at('2026-06-21T09:00:00'))).toBe(false);
  });
});

describe('a win', () => {
  const sheet = createBlankSheet('2026-06-20');
  const row = (id: string, sourceType: 'quest' | 'checkin', date = '2026-06-20') => ({ id, date, amount: 10, reason: '', sourceType, sourceId: id });
  it('is a Quest finished today or a new level', () => {
    expect(isWin(sheet, { ...sheet, xpLog: [row('1', 'quest')] }, '2026-06-20')).toBe(true);
    expect(isWin(sheet, { ...sheet, xpLog: [row('1', 'checkin')] }, '2026-06-20')).toBe(false);
    expect(isWin(sheet, { ...sheet, level: 2, xpLog: [row('1', 'checkin')] }, '2026-06-20')).toBe(true);
    expect(isWin(sheet, { ...sheet, xpLog: [row('1', 'quest', '2026-06-19')] }, '2026-06-20')).toBe(false);
  });
  it('is not a restored or replaced sheet', () => {
    expect(isWin(sheet, { ...sheet, xpLog: ['1', '2', '3', '4'].map((id) => row(id, 'quest')) }, '2026-06-20')).toBe(false);
    expect(isWin(sheet, { ...sheet, name: 'Moss', xpLog: [row('1', 'quest')] }, '2026-06-20')).toBe(false);
  });
});

describe('the small line', () => {
  it('shows on the day of setup, or of an update, until it is closed', () => {
    const today = '2026-06-20';
    expect(lineFor({ ...newMark(), setUpOn: today }, false, today, noon)).toBe('setup');
    expect(lineFor({ ...newMark(), setUpOn: today }, true, today, noon)).toBeNull();
    expect(lineFor({ ...newMark(), setUpOn: today, lineClosedOn: today }, false, today, noon)).toBeNull();
    expect(lineFor({ ...newMark(), setUpOn: '2026-06-19' }, false, today, noon)).toBeNull();
  });
  it('tells an update from a first install, and counts each day once', () => {
    const first = opened(newMark(), '2026-06-19', '2.0.4');
    expect(first.updatedOn).toBeUndefined();
    const again = opened(opened(first, '2026-06-20', '2.0.5'), '2026-06-20', '2.0.5');
    expect(again).toMatchObject({ version: '2.0.5', updatedOn: '2026-06-20', days: ['2026-06-19', '2026-06-20'] });
    expect(lineFor(again, false, '2026-06-20', noon)).toBe('update');
  });
});

describe('when the donation card may appear', () => {
  const ten = Array.from({ length: 10 }, (_, i) => String(i));
  const fan = (more: Partial<FeedbackMark> = {}) => ready({ days: ten, levelMs: noon.getTime() - 60_000, ...more });
  it('waits for the tenth day of use and a level just gained', () => {
    expect(mayThank(fan(), false, noon)).toBe(true);
    expect(mayThank(fan({ days: ten.slice(1) }), false, noon)).toBe(false);
    expect(mayThank(fan({ levelMs: undefined }), false, noon)).toBe(false);
  });
  it('counts ten days of use, not three', () => {
    let mark = newMark();
    for (let d = 1; d <= 12; d++) mark = opened(mark, `2026-06-${String(d).padStart(2, '0')}`);
    expect(mark.days).toHaveLength(10);
  });
  it('never on a hard day, at night or once told to stop', () => {
    expect(mayThank(fan(), true, noon)).toBe(false);
    const night = at('2026-06-20T22:30:00');
    expect(mayThank(fan({ levelMs: night.getTime() }), false, night)).toBe(false);
    expect(mayThank(fan({ thanksStopped: true }), false, noon)).toBe(false);
    expect(thanksUp(thanked(fan(), noon.getTime()), true, noon)).toBe(false);
  });
  it('twice a year at most, and never within a month of a feedback card', () => {
    let mark = fan();
    const thanks: number[] = [];
    const asks: number[] = [];
    // Two years of gaining a level every single day.
    for (let d = 0; d < 730; d++) {
      const now = new Date(noon.getTime() + d * 86_400_000);
      mark = { ...mark, wonMs: now.getTime(), levelMs: now.getTime() };
      if (mayAsk(mark, false, now)) { asks.push(d); mark = { ...asked(mark, now.getTime()), open: false }; }
      if (mayThank(mark, false, now)) { thanks.push(d); mark = { ...thanked(mark, now.getTime()), thanksOpen: false }; }
    }
    expect(thanks.length).toBeGreaterThan(2);
    for (const d of thanks) {
      expect(thanks.filter((x) => x > d - 365 && x <= d).length).toBeLessThanOrEqual(2);
      for (const a of asks) expect(Math.abs(a - d)).toBeGreaterThanOrEqual(30);
    }
  });
});
