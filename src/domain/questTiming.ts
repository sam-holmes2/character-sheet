import { MOVE_PATTERN, type ModeEntry, type ModeId } from './modeInference';
import { dueTimeForDate } from './questSchedule';
import type { RestSession } from './restTimers';
import type { CalendarEvent, Quest } from './types';

/**
 * CS-53: one tick records On time or Late without asking. A Quest ticked by its due time is on time.
 * Ticked after, it still counts on time when a signal CS already has shows the player started it by the due
 * time plus SIGNAL_GRACE_MINS: the matching mode (Rest for a wind-down, Move for exercise), input
 * idle or a Rest timer for a wind-down, or a calendar event with the Quest's name. Otherwise late.
 */
export const SIGNAL_GRACE_MINS = 10;
/** A signal this long before the due time still belongs to this occurrence. */
const SIGNAL_LOOKBACK_MINS = 90;
export const WIND_DOWN_PATTERN = /\b(wind[\s-]?down|bed(time)?|sleep|rest|lights?[\s-]?out|screens?[\s-]?off|switch[\s-]?off)\b/i;

export interface TimingSignals {
  modeLog?: readonly ModeEntry[];
  restLog?: readonly RestSession[];
  calendarEvents?: readonly CalendarEvent[];
}

/** The mode whose start shows this Quest began, if its title names one. */
export function questSignalMode(title: string): ModeId | undefined {
  if (WIND_DOWN_PATTERN.test(title)) return 'Rest';
  if (MOVE_PATTERN.test(title)) return 'Move';
  return undefined;
}

/** Local due moment of one occurrence, or undefined for an untimed Quest. */
export function dueAt(quest: Pick<Quest, 'dueTime' | 'dueTimeByWeekday'>, dateIso: string): Date | undefined {
  const time = dueTimeForDate(quest, dateIso);
  if (!time || !/^\d{2}:\d{2}$/.test(time)) return undefined;
  const [y, m, d] = dateIso.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y!, m! - 1, d!, hh!, mm!);
}

export function inferQuestTiming(
  quest: Pick<Quest, 'title' | 'dueTime' | 'dueTimeByWeekday'>,
  dateIso: string,
  now: Date,
  signals: TimingSignals,
): 'on_time' | 'late' {
  const due = dueAt(quest, dateIso);
  if (!due || now.getTime() <= due.getTime()) return 'on_time';
  const from = due.getTime() - SIGNAL_LOOKBACK_MINS * 60_000;
  const until = Math.min(due.getTime() + SIGNAL_GRACE_MINS * 60_000, now.getTime());
  const inWindow = (iso: string) => {
    const t = Date.parse(iso);
    return Number.isFinite(t) && t >= from && t <= until;
  };
  const mode = questSignalMode(quest.title);
  const started =
    (mode !== undefined &&
      (signals.modeLog ?? []).some((e) => inWindow(e.startedAt) && (e.mode === mode || (mode === 'Rest' && e.gap === true)))) ||
    (mode === 'Rest' && (signals.restLog ?? []).some((s) => !s.backfilled && inWindow(s.startedAt))) ||
    (signals.calendarEvents ?? []).some(
      (ev) => inWindow(ev.startIso) && ev.title.trim().toLowerCase() === quest.title.trim().toLowerCase(),
    );
  return started ? 'on_time' : 'late';
}
