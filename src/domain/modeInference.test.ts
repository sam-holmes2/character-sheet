import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_END_HOLD_MINS,
  AUTO_REFRESH_MS,
  WORKOUT_HOLD_MINS,
  isOutOfHours,
  latestManualEntry,
  latestModeEntry,
  outOfHoursMinutes,
  pickSessionMode, shownModes, shownMoveSubs,
  MODE_ENTRY_KEYS,
  appendModeEntry,
  inferMode,
  sanitizeModeEntry,
} from './modeInference';

describe('CS-33 mode inference', () => {
  it('prefers manual correction, then body events, then live session, then night rest', () => {
    const noon = new Date(2026, 11, 13, 12, 0);
    const base = { now: noon, recentSessionMode: 'Studio' as const, calendarNowTitles: [] };
    expect(inferMode(base)).toEqual({ mode: 'Studio', source: 'auto' });
    expect(inferMode({ ...base, calendarNowTitles: ['Sport fundamentals'] })?.mode).toBe('Move');
    const manual = { mode: 'Admin' as const, startedAt: new Date(2026, 11, 13, 11, 0).toISOString(), source: 'manual' as const };
    expect(inferMode({ ...base, lastManual: manual })).toEqual({ mode: 'Admin', source: 'manual' });
    const stale = { ...manual, startedAt: new Date(2026, 11, 13, 9, 0).toISOString() };
    expect(inferMode({ ...base, lastManual: stale })?.mode).toBe('Studio');
    expect(inferMode({ now: new Date(2026, 11, 14, 2, 0), recentSessionMode: null, calendarNowTitles: [] })?.mode).toBe('Sleep');
    expect(inferMode({ ...base, recentSessionMode: null })).toBeNull();
  });

  it('guesses Rest only from the wind-down this player chose, never from a built-in bedtime', () => {
    const at = (h: number, m: number, windDownStart?: string) =>
      inferMode({ now: new Date(2026, 11, 13, h, m), recentSessionMode: null, calendarNowTitles: [], windDownStart })?.mode ?? null;
    expect([at(21, 0), at(23, 59), at(0, 0), at(5, 59), at(6, 0)]).toEqual([null, null, 'Sleep', 'Sleep', null]);
    expect([at(20, 59, '21:00'), at(21, 0, '21:00'), at(22, 0, '21:00'), at(3, 0, '21:00'), at(6, 0, '21:00')]).toEqual([null, 'Rest', 'Sleep', 'Sleep', null]);
    expect([at(0, 15, '00:30'), at(0, 45, '00:30'), at(1, 30, '00:30')]).toEqual([null, 'Rest', 'Sleep']);
  });

  it('only ever stores allowlisted keys, dropping any signal data that rides along', () => {
    const leaky = {
      mode: 'Work',
      startedAt: '2026-12-13T12:00:00.000Z',
      source: 'auto',
      folder: '-Users-me-work-client-acme',
      windowTitle: 'Acme incident review',
    };
    const clean = sanitizeModeEntry(leaky);
    expect(Object.keys(clean ?? {}).sort()).toEqual(['mode', 'source', 'startedAt']);
    expect(Object.keys(clean ?? {}).every((k) => (MODE_ENTRY_KEYS as readonly string[]).includes(k))).toBe(true);
    expect(JSON.stringify(appendModeEntry([], leaky as never))).not.toMatch(/acme|client/i);
    expect(sanitizeModeEntry({ mode: 'Hacking', startedAt: 'x' })).toBeNull();
  });

  it('logs transitions only when the mode changes', () => {
    const a = { mode: 'Studio' as const, startedAt: '2026-12-13T10:00:00.000Z', source: 'auto' as const };
    const log1 = appendModeEntry([], a);
    expect(appendModeEntry(log1, { ...a, startedAt: '2026-12-13T10:05:00.000Z' })).toHaveLength(1);
    expect(appendModeEntry(log1, { ...a, mode: 'Write' as const })).toHaveLength(2);
  });

  it('counts Work only while active at the Mac, most recent lane first', () => {
    expect(pickSessionMode(['Work', 'Studio'], 600)).toBe('Studio');
    expect(pickSessionMode(['Work'], null)).toBeNull();
    expect(pickSessionMode(['Work', 'Studio'], 20)).toBe('Work');
    expect(pickSessionMode(['Studio', 'Work'], 20)).toBe('Studio');
  });

  it('pauses Studio and Write after 10 minutes without Mac input', () => {
    expect(pickSessionMode(['Studio'], 601)).toBeNull();
    expect(pickSessionMode(['Write'], null)).toBeNull();
    expect(pickSessionMode(['Write', 'Studio'], 300)).toBe('Write');
    expect(pickSessionMode(['Studio', 'Gaming'], 3600)).toBe('Gaming');
  });

  it('measures out-of-hours Work time from the mode log', () => {
    expect(isOutOfHours(new Date('2026-12-13T11:00:00'))).toBe(true); // Sunday
    expect(isOutOfHours(new Date('2026-12-14T17:29:00'))).toBe(false);
    expect(isOutOfHours(new Date('2026-12-14T17:30:00'))).toBe(true);
    expect(isOutOfHours(new Date('2026-12-14T18:10:00'), '18:30')).toBe(false);
    const log = [
      { mode: 'Work' as const, startedAt: new Date('2026-12-14T17:00:00').toISOString(), source: 'auto' as const },
      { mode: 'Rest' as const, startedAt: new Date('2026-12-14T18:00:00').toISOString(), source: 'auto' as const },
    ];
    const from = Date.parse(new Date('2026-12-14T00:00:00').toISOString());
    const to = Date.parse(new Date('2026-12-15T00:00:00').toISOString());
    expect(outOfHoursMinutes(log, 'Work', from, to)).toBe(30);
  });
});

describe('manual hold per entry', () => {
  it('a finished activity hands back to auto-detection after its short hold', () => {
    const at = new Date('2026-12-13T16:00:00Z');
    const entry = { mode: 'Move' as const, startedAt: at.toISOString(), source: 'manual' as const, holdMins: ACTIVITY_END_HOLD_MINS };
    const soon = inferMode({ now: new Date(at.getTime() + 5 * 60_000), recentSessionMode: 'Studio', calendarNowTitles: [], lastManual: entry });
    const later = inferMode({ now: new Date(at.getTime() + 15 * 60_000), recentSessionMode: 'Studio', calendarNowTitles: [], lastManual: entry });
    expect(soon?.mode).toBe('Move');
    expect(later).toEqual({ mode: 'Studio', source: 'auto' });
  });
  it('keeps holdMins through sanitizing and drops junk', () => {
    expect(sanitizeModeEntry({ mode: 'Move', startedAt: '2026-12-13T16:00:00Z', source: 'manual', holdMins: 10 })?.holdMins).toBe(10);
    expect(sanitizeModeEntry({ mode: 'Move', startedAt: '2026-12-13T16:00:00Z', source: 'manual', holdMins: 'x' })?.holdMins).toBeUndefined();
  });
});

import { minutesByMode, modeSegments, setModeSpan } from './modeInference';

describe('time split and corrections', () => {
  const t = (hm: string) => Date.parse(`2026-12-13T${hm}:00Z`);
  const log: ModeEntry[] = [
    { mode: 'Studio' as const, startedAt: new Date(t('14:00')).toISOString(), source: 'auto' as const },
    { mode: 'Move' as const, startedAt: new Date(t('16:00')).toISOString(), source: 'manual' as const },
  ];
  it('splits the day and caps a forgotten mode at 3h', () => {
    const segs = modeSegments(log, t('00:00'), t('23:00'));
    expect(minutesByMode(segs)).toEqual({ Studio: 120, Move: 180 });
  });
  it('a correction replaces the span and resumes the earlier mode after it', () => {
    const fixed = setModeSpan(log, t('15:00'), t('16:00'), 'Gaming');
    expect(minutesByMode(modeSegments(fixed, t('00:00'), t('17:00')))).toEqual({ Studio: 60, Gaming: 60, Move: 60 });
    const inner = setModeSpan(log, t('14:30'), t('15:00'), 'Gaming');
    expect(minutesByMode(modeSegments(inner, t('00:00'), t('16:00')))).toEqual({ Studio: 90, Gaming: 30 });
    expect(inner.find((e) => e.mode === 'Gaming')?.holdMins).toBe(0);
  });
});

import { applySheetOperations as applyForXp } from './actions';
import { modeXpEarned } from './modeInference';
import { createStarterSheet } from './seedSheet';

describe('time-in-mode XP (Social, Rest, Move only)', () => {
  const t = (hm: string) => Date.parse(`2026-12-13T${hm}:00Z`);
  const sheetWith = () => ({
    ...createStarterSheet('2026-12-13'),
    modeLog: [
      { mode: 'Work' as const, startedAt: new Date(t('09:00')).toISOString(), source: 'auto' as const },
      { mode: 'Move' as const, startedAt: new Date(t('12:00')).toISOString(), source: 'manual' as const },
      { mode: 'Studio' as const, startedAt: new Date(t('13:00')).toISOString(), source: 'auto' as const },
      { mode: 'Friends' as const, startedAt: new Date(t('19:00')).toISOString(), source: 'manual' as const },
    ],
  });
  const op = (to: string) => ({
    type: 'setModeXp' as const,
    dateIso: '2026-12-13',
    total: modeXpEarned(modeSegments(sheetWith().modeLog, t('00:00'), t(to))).total,
  });
  it('awards only earning modes, tops up idempotently and never double counts', () => {
    const s0 = sheetWith();
    const s1 = applyForXp(s0, [op('19:30')], '2026-12-13').sheet;
    expect(s1.xpTotal - s0.xpTotal).toBe(30); // Move 60 min + Friends 30 min = 90 / 3
    const s2 = applyForXp(s1, [op('19:30'), op('19:30')], '2026-12-13').sheet;
    expect(s2.xpTotal).toBe(s1.xpTotal);
    const s3 = applyForXp(s2, [op('20:00')], '2026-12-13').sheet;
    expect(s3.xpTotal - s0.xpTotal).toBe(40);
  });
});

describe('legacy mode renames', () => {
  it('reads Social as Friends and CP as Work', () => {
    expect(sanitizeModeEntry({ mode: 'Social', startedAt: '2026-12-13T19:00:00Z', source: 'manual' })?.mode).toBe('Friends');
    expect(sanitizeModeEntry({ mode: 'CP', startedAt: '2026-12-13T09:00:00Z', source: 'auto' })?.mode).toBe('Work');
  });
});

import { modeGaps } from './modeInference';

describe('unlogged time stays unlogged', () => {
  const t = (hm: string) => Date.parse(`2026-12-13T${hm}:00Z`);
  const log: ModeEntry[] = [
    { mode: 'Work' as const, startedAt: new Date(t('09:00')).toISOString(), source: 'auto' as const },
    { mode: 'Work' as const, startedAt: new Date(t('10:00')).toISOString(), source: 'auto' as const, gap: true as const },
    { mode: 'Studio' as const, startedAt: new Date(t('12:00')).toISOString(), source: 'auto' as const },
  ];
  it('a gap entry ends Work instead of letting it run on', () => {
    const segs = modeSegments(log, t('08:00'), t('13:00'));
    expect(minutesByMode(segs)).toEqual({ Work: 60, Studio: 60 });
    expect(modeGaps(segs, t('08:00'), t('13:00')).map((g) => (g.endMs - g.startMs) / 60_000)).toEqual([60, 120]);
  });
  it('filling a gap with Family keeps the following gap closed', () => {
    const fixed = setModeSpan(log, t('10:00'), t('11:00'), 'Family');
    expect(minutesByMode(modeSegments(fixed, t('08:00'), t('13:00')))).toEqual({ Work: 60, Family: 60, Studio: 60 });
  });
  it('never logs two gaps in a row', () => {
    const again = appendModeEntry(log.slice(0, 2), { mode: 'Work', startedAt: new Date(t('10:30')).toISOString(), source: 'auto', gap: true });
    expect(again).toHaveLength(2);
  });
});

import { minutesBySub, typicalDay, type ModeEntry } from './modeInference';

describe('typical day (CS-31)', () => {
  const at = (day: number, hm: string) => new Date(2026, 11, day, Number(hm.slice(0, 2)), Number(hm.slice(3))).toISOString();
  const today = new Date(2026, 11, 16).getTime();
  const log: ModeEntry[] = [
    { mode: 'Work' as const, startedAt: at(14, '09:00'), source: 'auto' as const },
    { mode: 'Write' as const, startedAt: at(14, '12:00'), source: 'manual' as const },
    { mode: 'Rest' as const, startedAt: at(14, '13:00'), source: 'manual' as const, gap: true as const },
    { mode: 'Work' as const, startedAt: at(15, '09:00'), source: 'auto' as const },
    { mode: 'Gaming' as const, startedAt: at(15, '10:00'), source: 'manual' as const },
    { mode: 'Rest' as const, startedAt: at(15, '11:00'), source: 'manual' as const, gap: true as const },
    // Today is still running and never counts.
    { mode: 'Move' as const, startedAt: at(16, '07:00'), source: 'manual' as const },
  ];

  it('averages minutes per mode over days with enough logged time', () => {
    expect(typicalDay(log, today)).toEqual({ mins: { Work: 120, Write: 30, Gaming: 30 }, subs: {}, days: 2 });
  });

  it('skips thin days and is empty with nothing logged', () => {
    expect(typicalDay(log.slice(4, 6), today).days).toBe(0);
    expect(typicalDay([], today)).toEqual({ mins: {}, subs: {}, days: 0 });
  });
});

describe('Move sub-modes and Sleep (16 Dec 2026)', () => {
  it('keeps a sub only on Move, and splits Move time by sub', () => {
    expect(sanitizeModeEntry({ mode: 'Move', sub: 'Sport', startedAt: '2026-12-15T18:00:00Z', source: 'manual' })?.sub).toBe('Sport');
    expect(sanitizeModeEntry({ mode: 'Work', sub: 'Sport', startedAt: '2026-12-15T18:00:00Z', source: 'manual' })?.sub).toBeUndefined();
    expect(sanitizeModeEntry({ mode: 'Move', sub: '../invalid', startedAt: '2026-12-15T18:00:00Z', source: 'manual' })?.sub).toBeUndefined();
    const t = (hm: string) => new Date(`2026-12-15T${hm}:00Z`).getTime();
    const segs = modeSegments(
      [
        { mode: 'Move', sub: 'Sport', startedAt: '2026-12-15T18:00:00Z', source: 'manual' },
        { mode: 'Move', sub: 'Hiking', startedAt: '2026-12-15T19:30:00Z', source: 'manual' },
        { mode: 'Sleep', startedAt: '2026-12-15T20:00:00Z', source: 'auto' },
      ],
      t('00:00'),
      t('21:00'),
    );
    expect(minutesByMode(segs)).toEqual({ Move: 120, Sleep: 60 });
    expect(minutesBySub(segs)).toEqual({ Sport: 90, 'Hiking': 30 });
  });
});

describe('CS-77 tracked-time accuracy regressions', () => {
  const t = (day: number, hm: string) => new Date(`2026-12-${String(day).padStart(2, '0')}T${hm}:00Z`).getTime();

  it('ignores gap entries when counting out-of-hours Work minutes', () => {
    const log: ModeEntry[] = [
      { mode: 'Work', startedAt: new Date('2026-12-14T17:00:00').toISOString(), source: 'auto' },
      { mode: 'Work', startedAt: new Date('2026-12-14T18:00:00').toISOString(), source: 'auto', gap: true },
    ];
    const from = new Date('2026-12-14T00:00:00').getTime();
    const to = new Date('2026-12-15T00:00:00').getTime();
    expect(outOfHoursMinutes(log, 'Work', from, to)).toBe(30);
  });

  it('lets Sleep span a full night (up to 12h) instead of chopping at 3h', () => {
    const log: ModeEntry[] = [
      { mode: 'Sleep', startedAt: new Date(t(17, '23:30')).toISOString(), source: 'auto' },
      { mode: 'Sleep', startedAt: new Date(t(18, '07:30')).toISOString(), source: 'auto', gap: true },
    ];
    const segs = modeSegments(log, t(17, '23:00'), t(18, '10:00'));
    expect(minutesByMode(segs)).toEqual({ Sleep: 480 });
  });

  it('caps explicit-hold manual entries (like 10m workout finish) if CS closes before a gap', () => {
    const log: ModeEntry[] = [
      { mode: 'Move', startedAt: new Date(t(18, '20:00')).toISOString(), source: 'manual', holdMins: ACTIVITY_END_HOLD_MINS },
    ];
    const segs = modeSegments(log, t(18, '00:00'), t(18, '23:59'));
    expect(minutesByMode(segs)).toEqual({ Move: ACTIVITY_END_HOLD_MINS });
  });

  it('records workout end holdMins and Move sub-mode switches instead of dropping same-mode transitions', () => {
    const s1 = appendModeEntry([], {
      mode: 'Move',
      sub: 'Push',
      holdMins: WORKOUT_HOLD_MINS,
      startedAt: new Date(t(18, '17:00')).toISOString(),
      source: 'manual',
    });
    const s2 = appendModeEntry(s1, {
      mode: 'Move',
      holdMins: ACTIVITY_END_HOLD_MINS,
      startedAt: new Date(t(18, '17:40')).toISOString(),
      source: 'manual',
    });
    expect(s2).toHaveLength(2);
    expect(s2[1]?.holdMins).toBe(ACTIVITY_END_HOLD_MINS);
    // Closing CS after finish still yields 40m + 10m = 50m, not 2h+.
    expect(minutesByMode(modeSegments(s2, t(18, '00:00'), t(18, '23:00')))).toEqual({ Move: 50 });

    const s3 = appendModeEntry(s1, {
      mode: 'Move',
      sub: 'Hiking',
      startedAt: new Date(t(18, '17:20')).toISOString(),
      source: 'manual',
    });
    expect(s3).toHaveLength(2);
    expect(minutesBySub(modeSegments(s3, t(18, '00:00'), t(18, '18:00')))).toEqual({ Push: 20, 'Hiking': 40 });
  });

  it('refreshes uninterrupted auto sessions after AUTO_REFRESH_MS so 4h+ work is not cut off at 3h', () => {
    const start = t(18, '09:00');
    const within = start + 60 * 60_000;
    const refresh = start + AUTO_REFRESH_MS;
    const end = start + 4 * 3_600_000;
    let log = appendModeEntry([], { mode: 'Studio', startedAt: new Date(start).toISOString(), source: 'auto' });
    log = appendModeEntry(log, { mode: 'Studio', startedAt: new Date(within).toISOString(), source: 'auto' });
    expect(log).toHaveLength(1);
    log = appendModeEntry(log, { mode: 'Studio', startedAt: new Date(refresh).toISOString(), source: 'auto' });
    expect(log).toHaveLength(2);
    expect(minutesByMode(modeSegments(log, t(18, '00:00'), end))).toEqual({ Studio: 240 });
  });

  it('keeps modeLog sorted and finds chronologically latest entries', () => {
    const log = appendModeEntry(
      [{ mode: 'Studio', startedAt: new Date(t(18, '14:00')).toISOString(), source: 'auto' }],
      { mode: 'Admin', startedAt: new Date(t(18, '10:00')).toISOString(), source: 'manual' },
    );
    expect(latestModeEntry(log)?.mode).toBe('Studio');
    expect(latestManualEntry(log)?.mode).toBe('Admin');
  });

  it('closes setModeSpan at toMs when filling inside a >3h gap or before the first entry', () => {
    const longGapLog: ModeEntry[] = [
      { mode: 'Work', startedAt: new Date(t(18, '09:00')).toISOString(), source: 'auto' },
      { mode: 'Work', startedAt: new Date(t(18, '10:00')).toISOString(), source: 'auto', gap: true },
      { mode: 'Studio', startedAt: new Date(t(18, '18:00')).toISOString(), source: 'auto' },
    ];
    const filled = setModeSpan(longGapLog, t(18, '14:00'), t(18, '15:00'), 'Family');
    expect(minutesByMode(modeSegments(filled, t(18, '00:00'), t(18, '19:00')))).toEqual({
      Work: 60,
      Family: 60,
      Studio: 60,
    });

    const beforeFirst = setModeSpan(
      [{ mode: 'Work', startedAt: new Date(t(18, '09:00')).toISOString(), source: 'auto' }],
      t(18, '07:00'),
      t(18, '08:00'),
      'Move',
    );
    expect(minutesByMode(modeSegments(beforeFirst, t(18, '00:00'), t(18, '10:00')))).toEqual({
      Move: 60,
      Work: 60,
    });
  });

  it('clamps modeGaps strictly to [fromMs, toMs) even when late-night Sleep exists', () => {
    const segs = modeSegments(
      [
        { mode: 'Work', startedAt: new Date(t(18, '21:00')).toISOString(), source: 'auto' },
        { mode: 'Work', startedAt: new Date(t(18, '22:00')).toISOString(), source: 'auto', gap: true },
        { mode: 'Sleep', startedAt: new Date(t(18, '23:30')).toISOString(), source: 'auto' },
      ],
      t(18, '00:00'),
      t(18, '23:59'),
    );
    const gaps = modeGaps(segs, t(18, '07:00'), t(18, '23:00'));
    expect(gaps).toEqual([
      { startMs: t(18, '07:00'), endMs: t(18, '21:00') },
      { startMs: t(18, '22:00'), endMs: t(18, '23:00') },
    ]);
    expect(modeGaps(segs, t(18, '23:00'), t(18, '07:00'))).toEqual([]);
  });
});

it('keeps custom labels only on the sheet that recorded them', () => {
  expect(shownModes([{ mode: 'Ceramics' }])).toContain('Ceramics');
  expect(shownModes([])).not.toContain('Ceramics');
  expect(shownMoveSubs([{ sub: 'Hiking' }])).toContain('Hiking');
  expect(shownMoveSubs([])).not.toContain('Hiking');
  for (const mode of ['constructor', '__proto__', '/tmp/private', 'x'.repeat(41)])
    expect(sanitizeModeEntry({ mode, startedAt: '2026-12-15T18:00:00Z' })).toBeNull();
});
