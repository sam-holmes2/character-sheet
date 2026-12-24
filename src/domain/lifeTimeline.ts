import { extraSport } from './sportSettings';
/**
 * Story life timeline (CS-34 visual): pure layout helpers plus the v1 life-data importer.
 * Events are what happened (objective); Felt is how it felt (Check-ins, reflections).
 */
import type { CheckInReading, LifePeriod, TimelineCategory, TimelineEvent } from './types';
import { MEASURE_IDS } from './types';

/** Life lanes in display order. Chapters render as a band above the rest. */
export const LIFE_LANES = [
  'Chapters',
  'People',
  'Home',
  'Work / edu',
  'Sport',
  'Hobbies',
  'Travel / Hols',
  'Getting help',
  'Frameworks',
  'World',
] as const;
export type LifeLane = (typeof LIFE_LANES)[number];

const LANE_CATEGORY: Record<LifeLane, TimelineCategory> = {
  Chapters: 'air',
  People: 'foundation',
  Home: 'foundation',
  'Work / edu': 'work',
  Sport: 'pursuits',
  Hobbies: 'pursuits',
  'Travel / Hols': 'pursuits',
  'Getting help': 'air',
  Frameworks: 'air',
  World: 'air',
};

/** One colour per category: event dots, period bars and the Timeline legend all read this. */
export const TIMELINE_LEGEND: readonly { category: TimelineCategory; label: string; color: string }[] = [
  { category: 'foundation', label: 'Home & People', color: '#6fbf4a' },
  { category: 'work', label: 'Work & Learning', color: '#d4a948' },
  { category: 'pursuits', label: 'Interests & Play', color: '#b684ff' },
  { category: 'air', label: 'Reflection & Perspective', color: '#8fa3c4' },
];
const CATEGORY_COLOR = Object.fromEntries(TIMELINE_LEGEND.map((l) => [l.category, l.color])) as Record<TimelineCategory, string>;
export const categoryColor = (category: TimelineCategory): string => CATEGORY_COLOR[category];

const CATEGORY_LANE: Record<TimelineCategory, LifeLane> = {
  air: 'Frameworks',
  work: 'Work / edu',
  foundation: 'People',
  pursuits: 'Hobbies',
};

/** Lanes older sheets used, shown under their core lane. The stored value is left as it was. */
const asLane = (v: unknown): LifeLane | undefined =>
  LIFE_LANES.includes(v as LifeLane) ? (v as LifeLane) : typeof v === 'string' && extraSport.test(v) ? 'Sport' : undefined;
export const isLifeLane = (v: unknown): v is LifeLane => LIFE_LANES.includes(v as LifeLane);
export const laneCategory = (lane: LifeLane): TimelineCategory => LANE_CATEGORY[lane];
export const laneOf = (item: { lane?: string; category: TimelineCategory }): LifeLane =>
  asLane(item.lane) ?? CATEGORY_LANE[item.category];

/** Importance at or above this marks a key event or flagged period. */
export const KEY_IMPORTANCE = 4;

const DAY_MS = 86_400_000;
export const isoToMs = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
/** A date that is only a year or a month is shown as written. */
export const dateLabel = (date = ''): string =>
  /^\d{4}-\d{2}-\d{2}/.test(date) ? new Date(`${date.slice(0, 10)}T12:00`).toLocaleDateString([], { dateStyle: 'medium' }) : date;
/** The last day a date covers: "2019" ends in December, and "2019-05" on the 31st. */
export function lastDay(date: string): string {
  if (/^\d{4}$/.test(date)) return `${date}-12-31`;
  if (!/^\d{4}-\d{2}$/.test(date)) return date.slice(0, 10);
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}
export const msToIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Import from life-periods-events.json ({ periods: [{n,l,a,b,d,f}], events: [{n,l,t,d,hot}] })
// ---------------------------------------------------------------------------

const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
const text = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

function stableId(prefix: string, name: string, date: string): string {
  let h = 0;
  for (const ch of `${name}|${date}`) h = (Math.imul(31, h) + ch.charCodeAt(0)) | 0;
  return `${prefix}-${date}-${(h >>> 0).toString(36)}`;
}

export interface LifeImport {
  periods: LifePeriod[];
  events: TimelineEvent[];
}

/** Maps v1 life data onto v2 story records with stable ids, so re-importing is idempotent. */
export function importLifeData(raw: unknown): LifeImport {
  const r = (raw ?? {}) as { periods?: unknown[]; events?: unknown[] };
  const periods: LifePeriod[] = [];
  for (const item of Array.isArray(r.periods) ? r.periods : []) {
    const p = (item ?? {}) as Record<string, unknown>;
    const name = text(p.n, 120);
    if (!name || !isIsoDate(p.a)) continue;
    const lane: LifeLane = asLane(p.l) ?? 'Frameworks';
    periods.push({
      id: stableId('lp', name, p.a.slice(0, 10)),
      name,
      startDate: p.a.slice(0, 10),
      endDate: isIsoDate(p.b) ? p.b.slice(0, 10) : undefined,
      category: laneCategory(lane),
      lane,
      description: text(p.d, 1000),
      importance: p.f ? KEY_IMPORTANCE : undefined,
    });
  }
  const events: TimelineEvent[] = [];
  for (const item of Array.isArray(r.events) ? r.events : []) {
    const e = (item ?? {}) as Record<string, unknown>;
    const title = text(e.n, 120);
    if (!title || !isIsoDate(e.t)) continue;
    const lane: LifeLane = asLane(e.l) ?? 'Frameworks';
    events.push({
      id: stableId('le', title, e.t.slice(0, 10)),
      date: e.t.slice(0, 10),
      title,
      category: laneCategory(lane),
      lane,
      description: text(e.d, 1000),
      importance: e.hot ? KEY_IMPORTANCE : undefined,
    });
  }
  return { periods, events };
}

// ---------------------------------------------------------------------------
// Axis ticks
// ---------------------------------------------------------------------------

export type TickUnit = 'decade' | 'year' | 'month' | 'week' | 'day';

export interface Tick {
  ms: number;
  label: string;
  unit: TickUnit;
  /** The span a click on this label zooms into. */
  spanEndMs: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Picks the finest tick unit whose labels still fit, given pixels per day. */
export function tickUnitFor(pxPerDay: number): TickUnit {
  if (pxPerDay >= 34) return 'day';
  if (pxPerDay * 7 >= 46) return 'week';
  if (pxPerDay * 30.4 >= 40) return 'month';
  if (pxPerDay * 365 >= 38) return 'year';
  return 'decade';
}

export function buildTicks(startMs: number, endMs: number, pxPerDay: number): Tick[] {
  const unit = tickUnitFor(pxPerDay);
  const ticks: Tick[] = [];
  const start = new Date(startMs);
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  let cursor: number;
  const push = (ms: number, label: string, next: number) => {
    if (ms >= startMs - DAY_MS * 400 && ms <= endMs) ticks.push({ ms, label, unit, spanEndMs: next });
  };
  switch (unit) {
    case 'decade':
      for (y = Math.floor(y / 5) * 5; Date.UTC(y, 0, 1) <= endMs; y += 5) push(Date.UTC(y, 0, 1), String(y), Date.UTC(y + 5, 0, 1));
      break;
    case 'year':
      for (; Date.UTC(y, 0, 1) <= endMs; y += 1) push(Date.UTC(y, 0, 1), String(y), Date.UTC(y + 1, 0, 1));
      break;
    case 'month':
      for (; Date.UTC(y, m, 1) <= endMs; m += 1) {
        const ms = Date.UTC(y, m, 1);
        const d = new Date(ms);
        push(ms, d.getUTCMonth() === 0 ? `${MONTHS[0]} ${d.getUTCFullYear()}` : MONTHS[d.getUTCMonth()]!, Date.UTC(y, m + 1, 1));
      }
      break;
    case 'week': {
      const dayStart = Date.UTC(y, m, start.getUTCDate());
      const dow = (new Date(dayStart).getUTCDay() + 6) % 7; // Monday = 0
      for (cursor = dayStart - dow * DAY_MS; cursor <= endMs; cursor += 7 * DAY_MS) {
        const d = new Date(cursor);
        push(cursor, `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`, cursor + 7 * DAY_MS);
      }
      break;
    }
    case 'day':
      for (cursor = Date.UTC(y, m, start.getUTCDate()); cursor <= endMs; cursor += DAY_MS) {
        const d = new Date(cursor);
        const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
        push(cursor, `${dow} ${d.getUTCDate()}`, cursor + DAY_MS);
      }
      break;
  }
  return ticks;
}

// ---------------------------------------------------------------------------
// Track packing (greedy interval scheduling, as in v1 Life Strands)
// ---------------------------------------------------------------------------

export interface Span {
  id: string;
  x0: number;
  x1: number;
}

/** Assigns each span the first track whose last span ended before it starts (with a gap). */
export function packTracks(spans: readonly Span[], gap = 6): Map<string, number> {
  const ends: number[] = [];
  const out = new Map<string, number>();
  for (const s of [...spans].sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1)) {
    let track = ends.findIndex((end) => end + gap <= s.x0);
    if (track === -1) {
      track = ends.length;
      ends.push(s.x1);
    } else {
      ends[track] = s.x1;
    }
    out.set(s.id, track);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Felt series: Check-in averages bucketed by zoom
// ---------------------------------------------------------------------------

export type FeltBucket = 'day' | 'week' | 'month';

/** The 4-Element Check-in plotted on the Timeline (Air, Fire, Earth, Water). Named by class role, as in Check-in. */
export const FELT_ELEMENTS = ['clarity', 'energy', 'health', 'connection'] as const;
export type FeltElement = (typeof FELT_ELEMENTS)[number];

export interface FeltPoint {
  ms: number;
  clarity: number | null;
  energy: number | null;
  health: number | null;
  connection: number | null;
  /** Pre-4-element rows (only Rest, Move, Nourish, Care): their mean, so old history still shows. */
  legacy: number | null;
}

export const feltBucketFor = (pxPerDay: number): FeltBucket => (pxPerDay >= 8 ? 'day' : pxPerDay >= 1.2 ? 'week' : 'month');

function bucketStart(ms: number, bucket: FeltBucket): number {
  const d = new Date(ms);
  if (bucket === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  if (bucket === 'week') return ms - ((d.getUTCDay() + 6) % 7) * DAY_MS;
  return ms;
}

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const ELEMENT_SET = new Set<string>(FELT_ELEMENTS);

/** Averages each 4-Element Check-in measure per bucket; a bucket with none falls back to the legacy mean. */
export function buildFeltSeries(history: readonly CheckInReading[], bucket: FeltBucket): FeltPoint[] {
  const groups = new Map<number, { el: Record<FeltElement, number[]>; legacy: number[] }>();
  for (const reading of history) {
    if (!isIsoDate(reading.date)) continue;
    const key = bucketStart(isoToMs(reading.date), bucket);
    const g = groups.get(key) ?? { el: { clarity: [], energy: [], health: [], connection: [] }, legacy: [] };
    for (const id of MEASURE_IDS) {
      const v = reading.measures[id];
      if (typeof v !== 'number') continue;
      if (ELEMENT_SET.has(id)) g.el[id as FeltElement].push(v);
      else g.legacy.push(v);
    }
    groups.set(key, g);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ms, g]) => {
      const point: FeltPoint = {
        ms,
        clarity: mean(g.el.clarity),
        energy: mean(g.el.energy),
        health: mean(g.el.health),
        connection: mean(g.el.connection),
        legacy: null,
      };
      if (FELT_ELEMENTS.every((id) => point[id] === null)) point.legacy = mean(g.legacy);
      return point;
    });
}
