import { dayOf } from '../domain/localDay';
import { matchQuestEventForDate } from '../domain/belts';
import type { CalendarEvent, Quest } from '../domain/types';

export interface CalendarAdapter {
  listEvents(fromIso: string, toIso: string): Promise<CalendarEvent[]>;
}

export class StaticCalendarAdapter implements CalendarAdapter {
  constructor(private readonly events: readonly CalendarEvent[] = []) {}

  async listEvents(fromIso: string, toIso: string): Promise<CalendarEvent[]> {
    const fromDate = fromIso.slice(0, 10);
    const toDate = toIso.slice(0, 10);
    return this.events.filter((ev) => {
      const evDate = dayOf(ev.startIso);
      return evDate >= fromDate && evDate <= toDate;
    });
  }
}

export function formatEventCountdown(event: CalendarEvent, now: Date = new Date()): string {
  const startMs = new Date(event.startIso).getTime();
  const endMs = new Date(event.endIso).getTime();
  const nowMs = now.getTime();

  if (!Number.isFinite(startMs)) return '';
  if (Number.isFinite(endMs) && nowMs >= endMs) return 'ended';
  if (nowMs >= startMs) return 'now';

  const diffMinutes = Math.max(1, Math.round((startMs - nowMs) / 60_000));
  if (diffMinutes < 60) return `in ${diffMinutes}m`;

  const hours = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  if (hours < 24) {
    return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  }

  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `in ${days}d ${remHours}h` : `in ${days}d`;
}

export function matchQuestToCalendar(
  quest: Quest,
  events: readonly CalendarEvent[],
  dateIso?: string,
): CalendarEvent | undefined {
  return matchQuestEventForDate(quest, events, dateIso);
}
