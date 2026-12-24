import { parseHHMM } from './activityMenu.ts';
import { extraSport } from './sportSettings.ts';
/**
 * CS-33: on-device "current mode" inference.
 *
 * Privacy contract: the only thing that may leave this module (or the Mac) is a
 * ModeEntry, i.e. `{ mode, startedAt, source }`. Signals such as session folder
 * names are classified here and then discarded; they are never stored or synced.
 */

/** Modes every sheet offers. Any custom label is kept for sheets that already logged it, and is
 * only offered on a sheet whose own history uses it (see shownModes), so no one's personal modes show by default. */
export const CORE_MODES = ['Work', 'Create', 'Move', 'Family', 'Friends', 'Gaming', 'Driving', 'Admin', 'Rest', 'Sleep'] as const;
export type ModeId = string;
export const MODES: readonly ModeId[] = CORE_MODES;

// Keep labels supplied by a sheet, never raw paths, signal objects or inherited object keys.
export function validModeLabel(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{L}][\p{L}\p{N} '&-]{0,39}$/u.test(value)
    && value.trim() === value && !(value in Object.prototype);
}

export const MODE_META: Record<ModeId, { glyph: string; hint: string }> = {
  Work: { glyph: '☸', hint: 'Day job or focused work' },
  Move: { glyph: '🏋', hint: 'Strength, cardio, sport, mobility or any workout' },
  Create: { glyph: '✎', hint: 'Making things: art, music, writing, crafts or projects' },
  Gaming: { glyph: '🖱', hint: 'PC or console games' },
  Family: { glyph: '🏡', hint: 'Time with family or a partner' },
  Friends: { glyph: '🎲', hint: 'Friends and other social time' },
  Driving: { glyph: '🚗', hint: 'Driving and errands' },
  Admin: { glyph: '✉', hint: 'Life admin and chores' },
  Rest: { glyph: '☾', hint: 'Wind-down, meditation, naps and quiet time' },
  Sleep: { glyph: '☽', hint: 'Night sleep' },
};

/** Sub-modes under Move. The pie shows Move; its legend and tile drill in. */
export const CORE_MOVE_SUBS = ['Strength', 'Cardio', 'Mobility', 'Walk', 'Sport'] as const;
export type MoveSub = string;
export const MOVE_SUBS: readonly MoveSub[] = CORE_MOVE_SUBS;

/** Core modes, plus any other mode this sheet has already logged. */
export function shownModes(log: readonly { mode: ModeId }[] | undefined): ModeId[] {
  return [...new Set([...MODES, ...(log ?? []).map(e => e.mode).filter(validModeLabel)])];
}

/** Core kinds of movement, plus any other this sheet has already logged. */
export function shownMoveSubs(log: readonly { sub?: MoveSub }[] | undefined): MoveSub[] {
  return [...new Set([...MOVE_SUBS, ...(log ?? []).map(e => e.sub).filter(validModeLabel)])];
}

export interface ModeEntry {
  mode: ModeId;
  startedAt: string;
  source: 'auto' | 'manual';
  /** How long a manual entry holds before auto-detection takes over again (default MANUAL_HOLD_MINS). */
  holdMins?: number;
  /** Nothing detected from here on (Mac idle, no session): ends the previous stretch as unlogged. */
  gap?: true;
  /** Only on Move: what kind of movement. */
  sub?: MoveSub;
}

/** The ONLY keys a stored or synced mode entry may carry. */
export const MODE_ENTRY_KEYS = ['mode', 'startedAt', 'source', 'holdMins', 'gap', 'sub'] as const;

/** A finished workout or ticked Move quest keeps Move only briefly, then auto-detection resumes. */
export const ACTIVITY_END_HOLD_MINS = 10;
/** An open workout session holds Move for at most this long. */
export const WORKOUT_HOLD_MINS = 120;

/** Rebuilds an entry from allowlisted keys only, so stray signal data can never ride along. */
export function sanitizeModeEntry(raw: unknown): ModeEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const mode = r.mode === 'Social' ? 'Friends' : r.mode === 'CP' ? 'Work' : r.mode; // legacy mode renames
  if (!validModeLabel(mode)) return null;
  if (typeof r.startedAt !== 'string' || !Number.isFinite(Date.parse(r.startedAt))) return null;
  const source = r.source === 'manual' ? 'manual' : 'auto';
  const entry: ModeEntry = { mode: mode as ModeId, startedAt: new Date(r.startedAt).toISOString(), source };
  if (r.gap === true) entry.gap = true;
  if (mode === 'Move' && validModeLabel(r.sub)) entry.sub = r.sub as MoveSub;
  if (typeof r.holdMins === 'number' && Number.isFinite(r.holdMins) && r.holdMins >= 0 && r.holdMins <= 600) entry.holdMins = Math.round(r.holdMins);
  return entry;
}

/** Longest a single logged daytime mode may run before the rest counts as untracked (CS closed, away). */
export const SEGMENT_CAP_MS = 3 * 3_600_000;
/** Sleep can run overnight (up to 12h) rather than being chopped off at 3h. */
export const SLEEP_CAP_MS = 12 * 3_600_000;
/** Re-confirm an uninterrupted auto mode after this long so real 4h+ sessions stay intact. */
export const AUTO_REFRESH_MS = 120 * 60_000;

function entryCapMs(e: Pick<ModeEntry, 'mode' | 'source' | 'holdMins'>): number {
  if (e.mode === 'Sleep') return SLEEP_CAP_MS;
  if (e.source === 'manual' && typeof e.holdMins === 'number' && e.holdMins > 0) {
    return Math.min(SEGMENT_CAP_MS, e.holdMins * 60_000);
  }
  return SEGMENT_CAP_MS;
}

/** Calendar events or quests that mean moving the body. */
export const MOVE_PATTERN = /\b(sport|gym|yoga|run|swim|strength|workout|mobility|climb|walk|push|pull)\b/i;

export interface ModeSignals {
  now: Date;
  /** Mode of the most recently active agent session, if it was active within the window. */
  recentSessionMode: ModeId | null;
  /** Titles of calendar events happening right now (already on the sheet). */
  calendarNowTitles: readonly string[];
  /** Latest manual correction, which wins for MANUAL_HOLD_MINS. */
  lastManual?: ModeEntry | null;
  /** When this player's own wind-down opens (HH:MM). Without one, an evening is never guessed to be Rest. */
  windDownStart?: string;
}

export const MANUAL_HOLD_MINS = 90;

const DAY_MINS = 24 * 60;
/** Night is over at 06:00. */
const NIGHT_END_MINS = 6 * 60;
/** A wind-down counts as Rest for an hour, then as Sleep. */
const WIND_DOWN_MINS = 60;

/** Deterministic priority: manual correction > Move calendar event > live session > night rest. */
export function inferMode(s: ModeSignals): { mode: ModeId; source: 'auto' | 'manual' } | null {
  if (s.lastManual) {
    const age = s.now.getTime() - Date.parse(s.lastManual.startedAt);
    // A negative age just means the caller's clock tick lags the correction; treat it as fresh.
    if (age < (s.lastManual.holdMins ?? MANUAL_HOLD_MINS) * 60_000) return { mode: s.lastManual.mode, source: 'manual' };
  }
  if (s.calendarNowTitles.some((t) => MOVE_PATTERN.test(t) || extraSport.test(t))) return { mode: 'Move', source: 'auto' };
  if (s.recentSessionMode) return { mode: s.recentSessionMode, source: 'auto' };
  const mins = s.now.getHours() * 60 + s.now.getMinutes();
  const start = parseHHMM(s.windDownStart ?? '');
  if (start === null) return mins < NIGHT_END_MINS ? { mode: 'Sleep', source: 'auto' } : null;
  const intoNight = (mins - start + DAY_MINS) % DAY_MINS;
  if (intoNight >= (NIGHT_END_MINS - start + DAY_MINS) % DAY_MINS) return null;
  return { mode: intoNight < WIND_DOWN_MINS ? 'Rest' : 'Sleep', source: 'auto' };
}

/** Seconds without keyboard or mouse input after which a Work session counts as background. */
export const WORK_IDLE_LIMIT_SECS = 180;
/** Custom sessions allow reading pauses before counting as background. */
export const PERSONAL_IDLE_LIMIT_SECS = 600;

const IDLE_LIMIT_SECS: Partial<Record<ModeId, number>> = {
  Work: WORK_IDLE_LIMIT_SECS,
};

/**
 * Picks the session-derived mode from the lanes active in the last few minutes (most recent
 * first). Agent sessions keep writing while the user is away (scheduled jobs, evals, keep-awake), so
 * Work and custom sessions only count with recent keyboard or mouse input on the Mac; content is
 * never read. Other lanes count as-is.
 */
export function pickSessionMode(activeByRecency: readonly ModeId[], inputIdleSecs: number | null): ModeId | null {
  return (
    activeByRecency.find((m) => {
      if (!validModeLabel(m)) return false;
      const limit = IDLE_LIMIT_SECS[m] ?? (!MODES.includes(m) ? PERSONAL_IDLE_LIMIT_SECS : undefined);
      return limit === undefined || (inputIdleSecs !== null && inputIdleSecs <= limit);
    }) ?? null
  );
}

export const DEFAULT_WORKDAY_END = '17:30';
export const WORKDAY_START = '07:00';

/** Weekends, and weekdays after the workday end (or before 07:00), count as out of hours. */
export function isOutOfHours(at: Date, workdayEnd = DEFAULT_WORKDAY_END): boolean {
  const day = at.getDay();
  if (day === 0 || day === 6) return true;
  const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return hhmm >= workdayEnd || hhmm < WORKDAY_START;
}

function sortEntries(log: readonly ModeEntry[]): ModeEntry[] {
  return log
    .map((e) => sanitizeModeEntry(e))
    .filter((e): e is ModeEntry => e !== null)
    .sort((x, y) => Date.parse(x.startedAt) - Date.parse(y.startedAt));
}

/** Chronologically latest entry in the log (ties break by later array position). */
export function latestModeEntry(log: readonly ModeEntry[]): ModeEntry | null {
  return sortEntries(log).at(-1) ?? null;
}

/** Chronologically latest manual entry in the log. */
export function latestManualEntry(log: readonly ModeEntry[]): ModeEntry | null {
  const sorted = sortEntries(log);
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i]!.source === 'manual') return sorted[i]!;
  }
  return null;
}

/**
 * Minutes spent in `mode` out of hours between `fromMs` and `toMs`, from the transition log.
 * Reuses `modeSegments` so gaps, caps and sanitization match Stats > Time exactly.
 */
export function outOfHoursMinutes(
  log: readonly ModeEntry[],
  mode: ModeId,
  fromMs: number,
  toMs: number,
  workdayEnd = DEFAULT_WORKDAY_END,
): number {
  let total = 0;
  for (const s of modeSegments(log, fromMs, toMs)) {
    if (s.mode !== mode) continue;
    for (let t = s.startMs; t < s.endMs; t += 60_000) {
      if (isOutOfHours(new Date(t), workdayEnd)) total += 1;
    }
  }
  return total;
}

/** Appends a transition only when meaningful, keeping the log sorted, small and allowlisted. */
export function appendModeEntry(log: readonly ModeEntry[], next: ModeEntry, maxLen = 2000): ModeEntry[] {
  const clean = sanitizeModeEntry(next);
  if (!clean) return [...log];
  const sorted = sortEntries(log);
  const cleanMs = Date.parse(clean.startedAt);
  // Compare against the latest entry at or before clean.startedAt (usually the tail).
  let prevIdx = -1;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (Date.parse(sorted[i]!.startedAt) <= cleanMs) {
      prevIdx = i;
      break;
    }
  }
  const prev = prevIdx >= 0 ? sorted[prevIdx] : undefined;
  if (clean.gap) {
    if (!prev || prev.gap) return sorted;
  } else if (prev && !prev.gap && prev.mode === clean.mode && prev.source === clean.source) {
    if (clean.source === 'auto') {
      if (cleanMs - Date.parse(prev.startedAt) < AUTO_REFRESH_MS) return sorted;
    } else if (prev.sub === clean.sub && prev.holdMins === clean.holdMins && cleanMs - Date.parse(prev.startedAt) < 60_000) {
      return sorted;
    }
  }
  return [...sorted, clean].sort((x, y) => Date.parse(x.startedAt) - Date.parse(y.startedAt)).slice(-maxLen);
}

export interface ModeSegment {
  mode: ModeId;
  startMs: number;
  endMs: number;
  source: ModeEntry['source'];
  sub?: MoveSub;
}

/** The day's time split from the transition log, clipped to [fromMs, toMs); gaps are untracked. */
export function modeSegments(log: readonly ModeEntry[], fromMs: number, toMs: number): ModeSegment[] {
  if (!(toMs > fromMs)) return [];
  const sorted = sortEntries(log);
  const out: ModeSegment[] = [];
  sorted.forEach((e, i) => {
    const at = Date.parse(e.startedAt);
    const next = sorted[i + 1] ? Date.parse(sorted[i + 1]!.startedAt) : toMs;
    const startMs = Math.max(fromMs, at);
    const endMs = Math.min(toMs, next, at + entryCapMs(e));
    if (e.gap || endMs - startMs < 60_000) return;
    const prev = out.at(-1);
    // Back-to-back entries in the same mode (auto then manual, say) read as one stretch.
    if (prev && prev.mode === e.mode && prev.sub === e.sub && prev.endMs === startMs) prev.endMs = endMs;
    else out.push({ mode: e.mode, startMs, endMs, source: e.source, ...(e.sub ? { sub: e.sub } : {}) });
  });
  return out;
}

/** Minutes per mode across segments. */
export function minutesByMode(segments: readonly ModeSegment[]): Partial<Record<ModeId, number>> {
  const out: Partial<Record<ModeId, number>> = {};
  for (const s of segments) out[s.mode] = (out[s.mode] ?? 0) + Math.round((s.endMs - s.startMs) / 60_000);
  return out;
}

/** Minutes per Move sub-mode; Move time with no sub is left out. */
export function minutesBySub(segments: readonly ModeSegment[]): Partial<Record<MoveSub, number>> {
  const out: Partial<Record<MoveSub, number>> = {};
  for (const s of segments) if (s.sub) out[s.sub] = (out[s.sub] ?? 0) + Math.round((s.endMs - s.startMs) / 60_000);
  return out;
}

/**
 * User correction: [fromMs, toMs) was `mode`. Replaces whatever the log said for that span and
 * resumes the previously logged mode at `toMs`. A past correction never holds the live mode.
 */
export function setModeSpan(log: readonly ModeEntry[], fromMs: number, toMs: number, mode: ModeId): ModeEntry[] {
  if (!(toMs > fromMs) || !validModeLabel(mode)) return [...log];
  const sorted = sortEntries(log);
  const activeAtEnd = [...sorted].reverse().find((e) => Date.parse(e.startedAt) <= toMs);
  const kept = sorted.filter((e) => {
    const t = Date.parse(e.startedAt);
    return t < fromMs || t > toMs;
  });
  const inserted: ModeEntry[] = [{ mode, startedAt: new Date(fromMs).toISOString(), source: 'manual', holdMins: 0 }];
  const atEnd = sorted.filter((e) => Date.parse(e.startedAt) === toMs);
  if (atEnd.length > 0) {
    inserted.push(...atEnd);
  } else if (activeAtEnd && !activeAtEnd.gap && Date.parse(activeAtEnd.startedAt) + entryCapMs(activeAtEnd) > toMs) {
    const hasExplicitHold = activeAtEnd.source === 'manual' && typeof activeAtEnd.holdMins === 'number' && activeAtEnd.holdMins > 0;
    const remainingHoldMins = hasExplicitHold
      ? Math.max(1, Math.round((Date.parse(activeAtEnd.startedAt) + activeAtEnd.holdMins! * 60_000 - toMs) / 60_000))
      : 0;
    inserted.push({
      mode: activeAtEnd.mode,
      startedAt: new Date(toMs).toISOString(),
      source: activeAtEnd.source,
      holdMins: remainingHoldMins,
      ...(activeAtEnd.sub ? { sub: activeAtEnd.sub } : {}),
    });
  } else {
    // End cleanly at toMs so filling an unlogged stretch never leaks 3h into the gap after it.
    inserted.push({ mode, startedAt: new Date(toMs).toISOString(), source: 'manual', holdMins: 0, gap: true });
  }
  return [...kept, ...inserted].sort((x, y) => Date.parse(x.startedAt) - Date.parse(y.startedAt));
}

/**
 * XP for time well spent: social time (Family, Friends), Rest and Move earn; Work, custom modes, Gaming,
 * Sleep and the rest only log time. 1 XP per 3 minutes, up to 3 hours per mode per day.
 */
export const XP_MODES: readonly ModeId[] = ['Family', 'Friends', 'Rest', 'Move'];
export const MODE_XP_MINS_PER_XP = 3;
export const MODE_XP_DAILY_CAP_MINS = 180;

export function modeXpEarned(segments: readonly ModeSegment[]): { total: number; byMode: Partial<Record<ModeId, number>> } {
  const mins = minutesByMode(segments);
  const byMode: Partial<Record<ModeId, number>> = {};
  let total = 0;
  for (const m of XP_MODES) {
    const xp = Math.floor(Math.min(mins[m] ?? 0, MODE_XP_DAILY_CAP_MINS) / MODE_XP_MINS_PER_XP);
    if (xp > 0) {
      byMode[m] = xp;
      total += xp;
    }
  }
  return { total, byMode };
}

/** What the time spent moving since `startMs` earns today by the rule above, counting what the day had already earned. */
export function moveXpSince(log: readonly ModeEntry[] | undefined, startMs: number, nowMs: number): number {
  const day = new Date(nowMs);
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const upTo = (ms: number) => (ms <= dayStart ? 0 : modeXpEarned(modeSegments(log ?? [], dayStart, ms)).byMode.Move ?? 0);
  return Math.max(0, upTo(nowMs) - upTo(startMs));
}

/** Days with less than this much logged time are left out of the typical day (CS closed, away). */
export const TYPICAL_DAY_MIN_TRACKED_MINS = 120;

/**
 * CS-31: Typical day, as average minutes per mode over the last `days` local days before
 * `todayStartMs` (today is still running, so it is left out). Only days with enough logged time count.
 */
export function typicalDay(
  log: readonly ModeEntry[],
  todayStartMs: number,
  days = 14,
): { mins: Partial<Record<ModeId, number>>; subs: Partial<Record<MoveSub, number>>; days: number } {
  const totals: Partial<Record<ModeId, number>> = {};
  const subTotals: Partial<Record<MoveSub, number>> = {};
  let counted = 0;
  for (let i = 1; i <= days; i++) {
    // Local midnights, so a clock change never shifts a day by an hour.
    const from = new Date(todayStartMs);
    from.setDate(from.getDate() - i);
    const to = new Date(from);
    to.setDate(to.getDate() + 1);
    const segs = modeSegments(log, from.getTime(), to.getTime());
    const mins = minutesByMode(segs);
    const tracked = Object.values(mins).reduce<number>((a, b) => a + (b ?? 0), 0);
    if (tracked < TYPICAL_DAY_MIN_TRACKED_MINS) continue;
    counted++;
    for (const [m, v] of Object.entries(mins) as [ModeId, number][]) totals[m] = (totals[m] ?? 0) + v;
    for (const [m, v] of Object.entries(minutesBySub(segs)) as [MoveSub, number][]) subTotals[m] = (subTotals[m] ?? 0) + v;
  }
  const mins: Partial<Record<ModeId, number>> = {};
  const subs: Partial<Record<MoveSub, number>> = {};
  if (counted) {
    for (const [m, v] of Object.entries(totals) as [ModeId, number][]) mins[m] = Math.round(v / counted);
    for (const [m, v] of Object.entries(subTotals) as [MoveSub, number][]) subs[m] = Math.round(v / counted);
  }
  return { mins, subs, days: counted };
}

export interface ModeGap {
  startMs: number;
  endMs: number;
}

/** Unlogged stretches between [fromMs, toMs) of at least `minMs`, so the user can say what filled them. */
export function modeGaps(segments: readonly ModeSegment[], fromMs: number, toMs: number, minMs = 15 * 60_000): ModeGap[] {
  if (!(toMs > fromMs)) return [];
  const out: ModeGap[] = [];
  let cursor = fromMs;
  const ordered = [...segments].sort((a, b) => a.startMs - b.startMs);
  for (const s of ordered) {
    if (s.endMs <= fromMs) continue;
    if (s.startMs >= toMs) break;
    const gapEnd = Math.min(s.startMs, toMs);
    if (gapEnd - cursor >= minMs) out.push({ startMs: cursor, endMs: gapEnd });
    cursor = Math.max(cursor, Math.min(s.endMs, toMs));
  }
  if (toMs - cursor >= minMs) out.push({ startMs: cursor, endMs: toMs });
  return out;
}
