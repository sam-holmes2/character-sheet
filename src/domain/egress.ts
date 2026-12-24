import { catalogueView } from './catalogueView';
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
  retiredSkills: 'local',
  enemies: 'sync',
  quests: 'sync',
  questBin: 'sync',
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
  const { quests } = sensitiveRows(safe);
  const names = mentionsSensitive(sheet);
  const quiet = <T extends object>(rows: readonly T[]) => rows.filter((r) => !Object.values(r).some((v) => typeof v === 'string' && names(v)));
  // The Main Quest has a row of its own among the Quests, and that row holds the mark.
  const mainHidden = quiet([safe.mainQuest]).length === 0 || quests.some((q) => q.id === 'main-quest' || (q.kind === 'main' && q.title === safe.mainQuest.title));
  // Everything else they wrote can name one in plain words, so the whole of it is gone through last.
  return withoutNames({
    ...safe,
    skills: shown(safe.skills),
    quests: quiet(safe.quests.filter((q) => !quests.includes(q))).map((q) => (q.steps ? { ...q, steps: quiet(q.steps) } : q)),
    ...(safe.questBin ? { questBin: safe.questBin.filter((b) => !quests.includes(b.quest) && quiet([b.quest]).length).map((b) => ({ ...b, children: quiet(shown(b.children)) })) } : {}),
    ...(mainHidden ? { mainQuest: { title: '', progress: 0, xpReward: 0 } } : {}),
    enemies: shown(safe.enemies).map((e) => (e.minions ? { ...e, minions: shown(e.minions) } : e)),
  }, names) as SheetV2;
}

/** What a row is called, or all it says. A row with a hidden name here goes; other words are only left out. */
const CALLED = ['name', 'title', 'text', 'label', 'reason'];
/** Settings and links, not words anyone wrote. A new field counts as words until it is added here. */
const NOT_WORDS = /^(id|kind|date|role|element|status|sourceType|category|group|owner|freq|mode|navMode|backdropTheme|gearArt|version)$|(Id|Ids|At|Key|Date|Time)$/;

function withoutNames(value: unknown, names: (text: string) => boolean): unknown {
  if (typeof value === 'string') return names(value) ? '' : value;
  if (Array.isArray(value)) {
    const named = (row: unknown): boolean => {
      if (typeof row === 'string') return names(row);
      if (!row || typeof row !== 'object') return false;
      const { playerText, ...own } = row as Record<string, unknown>;
      return CALLED.some((k) => typeof own[k] === 'string' && names(own[k])) || (!!playerText && named(playerText));
    };
    return value.filter((row) => !named(row)).map((row) => withoutNames(row, names));
  }
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, NOT_WORDS.test(k) ? v : withoutNames(v, names)]));
}

/** Every row marked sensitive, or part of one that is: a Quest's steps and an Enemy's minions go with it. */
function sensitiveRows(sheet: SheetV2) {
  const steps = new Set(sheet.quests.filter((q) => q.sensitive).map((q) => q.id));
  // An imported sheet can hold steps of steps.
  for (let before = -1; before !== steps.size;) {
    before = steps.size;
    for (const q of sheet.quests) if (q.parentId && steps.has(q.parentId)) steps.add(q.id);
  }
  const bin = sheet.questBin ?? [];
  const own = <T extends { sensitive?: boolean }>(rows: readonly T[]) => rows.filter((r) => r.sensitive);
  return {
    skills: own([...sheet.skills, ...(sheet.retiredSkills ?? [])]),
    quests: [
      ...sheet.quests.filter((q) => steps.has(q.id)),
      ...bin.flatMap((b) => (b.quest.sensitive || steps.has(b.quest.parentId ?? '') ? [b.quest, ...b.children] : own(b.children))),
    ],
    enemies: own(sheet.enemies),
    minions: sheet.enemies.flatMap((e) => (e.sensitive ? e.minions ?? [] : own(e.minions ?? []))),
  };
}

/** Ids of all of those, for text that is not built from the sheet itself. */
export function sensitiveIds(sheet: SheetV2): string[] {
  return Object.values(sensitiveRows(sheet)).flat().map((r) => r.id);
}

/** Every name they go by: as saved, as the player renamed them, and as the app shows them. */
export function sensitiveNames(sheet: SheetV2): string[] {
  const saved = sensitiveRows(sheet);
  const shown = sensitiveRows(catalogueView(sheet));
  const names = [
    ...[...saved.skills, ...shown.skills].map((s) => s.name),
    ...saved.enemies.map((e) => e.name), ...shown.enemies.map((e) => e.name),
    // A Skill of their own keeps the first name it was given here.
    ...saved.skills.filter((s) => !s.classArtKey).map((s) => s.className),
    ...[...saved.skills, ...saved.enemies].map((r) => r.playerText?.name),
    ...saved.quests.map((q) => q.title),
    ...saved.minions.map((m) => m.name),
  ];
  return [...new Set(names.filter((n): n is string => !!n?.trim()))];
}

/** The source of a pattern that finds any of these names whole, however the spaces and apostrophes were typed. */
export function namesSource(names: readonly string[]): string {
  const each = names.map((n) => n.trim()).filter((n) => n.length >= 2)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]").replace(/\s+/g, '\\s+'));
  return each.length ? `(?<![\\p{L}\\p{N}])(?:${each.join('|')})(?![\\p{L}\\p{N}])` : '';
}

/** Whether some text names anything sensitive. For words shown outside the app, such as a reminder or a widget. */
export function mentionsSensitive(sheet: SheetV2): (text: string) => boolean {
  const source = namesSource(sensitiveNames(sheet));
  const pattern = source ? new RegExp(source, 'iu') : null;
  return (text) => !!pattern?.test(text);
}

/** Words that mark any text as private: blurred while Hiding sensitive, and never brought into a chat by the app. */
export const PRIVATE_WORDS = ['nsfw', 'private', 'confidential', 'password', 'secret', 'salary', 'medical', 'therapy'];

/** Full sheet only to a loopback agent on this Mac; any other host gets what an AI may see. */
export function sheetForEndpoint(sheet: SheetV2, url: string): SheetV2 {
  return isLoopbackUrl(url) ? sheet : sheetForAI(sheet);
}

/** Push relay gets timing only; titles stay on the device (the service worker shows a generic reminder). */
export function toPushSchedule(q: { id: string; dueTime?: string; daysOfWeek?: number[] }) {
  return { questId: q.id, dueTime: q.dueTime, daysOfWeek: q.daysOfWeek };
}
