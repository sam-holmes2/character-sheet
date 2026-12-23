import type { SheetV2 } from './types';

/**
 * Single explicit egress allowlist (CS-20 / CS-12 / CS-33 privacy gate).
 *
 * Every SheetV2 field must be classified here, or typecheck fails. Only fields marked
 * `sync` may leave the Mac (Google Drive sync). Everything else stays local-only and is
 * restored from the local sheet when a remote copy is pulled.
 *
 * The Cloudflare web build ships no sheet data at all; `scripts/check-egress-dist.ts`
 * enforces that on `dist/` before any deploy.
 */
export type EgressClass = 'sync' | 'local';

export const SHEET_EGRESS: { readonly [K in keyof Required<SheetV2>]: EgressClass } = {
  version: 'sync',
  name: 'sync',
  title: 'sync',
  level: 'sync',
  xpTotal: 'sync',
  xpToNext: 'sync',
  levelResets: 'sync',
  earnedTitles: 'sync',
  wornTitleId: 'sync',
  mainQuest: 'sync',
  headerConfig: 'sync',
  lastCheckInAt: 'sync',
  measureUpdatedAt: 'sync',
  checkIn: 'sync',
  checkInHistory: 'sync',
  skills: 'sync',
  enemies: 'sync',
  quests: 'sync',
  inbox: 'sync',
  xpLog: 'sync',
  achievements: 'sync',
  titles: 'sync',
  allies: 'sync',
  inventory: 'sync',
  story: 'sync',
  activityMenus: 'sync',
  restLog: 'sync',
  workoutLog: 'sync',
  workoutPlan: 'sync',
  // Local-only: raw captures, inferred mode history, and re-fetchable calendar pulls.
  rawLog: 'local',
  modeLog: 'local',
  calendarEvents: 'local',
};

export const SYNC_KEYS = (Object.keys(SHEET_EGRESS) as (keyof SheetV2)[]).filter(
  (k) => SHEET_EGRESS[k] === 'sync',
);
export const LOCAL_ONLY_KEYS = (Object.keys(SHEET_EGRESS) as (keyof SheetV2)[]).filter(
  (k) => SHEET_EGRESS[k] === 'local',
);

/** The only shape allowed to leave the Mac. Unknown keys are dropped (default deny). */
export function toSyncPayload(sheet: SheetV2): Partial<SheetV2> {
  const out: Record<string, unknown> = {};
  const src = sheet as unknown as Record<string, unknown>;
  for (const k of SYNC_KEYS) {
    if (src[k] !== undefined) out[k] = src[k];
  }
  return out as Partial<SheetV2>;
}

/**
 * Merge a pulled remote sheet with the local one: synced fields come from remote,
 * local-only fields are kept from the local sheet (never taken from remote, so a
 * tampered or legacy remote file cannot inject them).
 */
export function mergePulledSheet(remote: SheetV2, local: SheetV2 | null | undefined): SheetV2 {
  const merged = toSyncPayload(remote) as Record<string, unknown>;
  const localSrc = (local ?? {}) as unknown as Record<string, unknown>;
  for (const k of LOCAL_ONLY_KEYS) {
    if (localSrc[k] !== undefined) merged[k] = localSrc[k];
  }
  if (merged.rawLog === undefined) merged.rawLog = [];
  if (merged.calendarEvents === undefined) merged.calendarEvents = [];
  return merged as unknown as SheetV2;
}

/** True only for this machine (127.0.0.0/8, ::1, localhost). Anything else counts as egress. */
export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host);
  } catch {
    return false;
  }
}

/**
 * The only sheet an AI outside this device may be told about: no local-only fields, and nothing marked sensitive.
 * Every prompt sent to one is built from this (egress.test.ts lists the routes).
 */
export function sheetForAI(sheet: SheetV2): SheetV2 {
  const safe = toSyncPayload(sheet) as SheetV2;
  const shown = <T extends { sensitive?: boolean }>(rows: readonly T[]) => rows.filter((r) => !r.sensitive);
  return {
    ...safe,
    skills: shown(safe.skills),
    quests: shown(safe.quests),
    enemies: shown(safe.enemies).map((e) => (e.minions ? { ...e, minions: shown(e.minions) } : e)),
  };
}

/** Ids of everything marked sensitive, for text that is not built from the sheet itself. */
export function sensitiveIds(sheet: SheetV2): string[] {
  return [...sheet.skills, ...sheet.quests, ...sheet.enemies, ...sheet.enemies.flatMap((e) => e.minions ?? [])].filter((r) => r.sensitive).map((r) => r.id);
}

/** Full sheet only to a loopback agent on this Mac; any other host gets what an AI may see. */
export function sheetForEndpoint(sheet: SheetV2, url: string): SheetV2 {
  return isLoopbackUrl(url) ? sheet : sheetForAI(sheet);
}

/** Push relay gets timing only; titles stay on the device (the service worker shows a generic reminder). */
export function toPushSchedule(q: { id: string; dueTime?: string; daysOfWeek?: number[] }) {
  return { questId: q.id, dueTime: q.dueTime, daysOfWeek: q.daysOfWeek };
}
