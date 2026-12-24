const pad = (n: number) => String(n).padStart(2, '0');

/** `2026-12-31`: the day it is, or was, where this person is. */
export function localDay(at: number | Date): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The person's own day for anything saved with a date. A time is saved in Greenwich time, so its first
 * ten letters can be the day before or after. A plain day, or a time with no zone, is already theirs.
 */
export function dayOf(saved: string): string {
  if (!/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(saved)) return saved.slice(0, 10);
  const at = Date.parse(saved);
  return Number.isNaN(at) ? saved.slice(0, 10) : localDay(at);
}

/** How long until the day changes. Not always 24 hours: the clocks change twice a year. */
export function msToMidnight(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}
