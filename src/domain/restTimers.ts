/** Timed daytime rest (meditation, yin, naps), kept separate from overnight sleep. */
/** One Rest covers meditation, naps and yin yoga. Sleep is tracked separately. */
export const REST_KINDS = ['rest'] as const;
export type RestKind = (typeof REST_KINDS)[number];
/** Older entries may carry meditation, yin or nap; they all count as Rest. */
export const LEGACY_REST_KINDS = ['meditation', 'yin', 'nap'] as const;

export const REST_LABELS: Record<RestKind, string> = {
  rest: 'Rest',
};

export interface RestSession {
  kind: RestKind | (typeof LEGACY_REST_KINDS)[number];
  startedAt: string;
  endedAt?: string;
  minutes?: number;
  /** Logged after the fact (day + minutes); the start time is nominal. */
  backfilled?: true;
}

/** Longest session that counts; a forgotten timer is capped rather than logging a whole day. */
export const MAX_REST_MINS = 180;

function closeOpen(log: readonly RestSession[], at: Date): RestSession[] {
  return log.map((s) => {
    if (s.endedAt) return s;
    const mins = Math.round((at.getTime() - Date.parse(s.startedAt)) / 60_000);
    return { ...s, endedAt: at.toISOString(), minutes: Math.max(0, Math.min(MAX_REST_MINS, mins)) };
  });
}

export function startRest(log: readonly RestSession[], kind: RestKind, at: Date): RestSession[] {
  return [...closeOpen(log, at), { kind, startedAt: at.toISOString() }].slice(-3000);
}

export function stopRest(log: readonly RestSession[], at: Date): RestSession[] {
  return closeOpen(log, at);
}

/** Adds a finished session for a day without exact times; a running timer stays last. */
export function backfillRest(log: readonly RestSession[], kind: RestKind, dateIso: string, minutes: number): RestSession[] {
  const mins = Math.max(1, Math.min(MAX_REST_MINS, Math.round(minutes)));
  const [y, m, d] = dateIso.split('-').map(Number);
  const start = new Date(y!, (m ?? 1) - 1, d ?? 1, 12, 0, 0);
  const entry: RestSession = {
    kind,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + mins * 60_000).toISOString(),
    minutes: mins,
    backfilled: true,
  };
  const running = getRunningRest(log);
  const done = running ? log.slice(0, -1) : [...log];
  return [...done, entry, ...(running ? [running] : [])].slice(-3000);
}

export function getRunningRest(log: readonly RestSession[] | undefined): RestSession | null {
  const last = log?.at(-1);
  return last && !last.endedAt ? last : null;
}

/** Minutes per kind for one local date (sessions are attributed to the day they started). */
export function restMinutesForDate(
  log: readonly RestSession[] | undefined,
  dateIso: string,
  now: Date = new Date(),
): Record<RestKind, number> {
  const out: Record<RestKind, number> = { rest: 0 };
  for (const s of log ?? []) {
    const d = new Date(s.startedAt);
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (local !== dateIso) continue;
    const mins =
      s.minutes ?? Math.max(0, Math.min(MAX_REST_MINS, Math.round((now.getTime() - d.getTime()) / 60_000)));
    out.rest += mins;
  }
  return out;
}
