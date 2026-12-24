import { dayOf, localDay } from '../domain/localDay';
import { PlainError } from '../domain/plainError';
import type { SheetV2 } from '../domain/types';
import { importV1ToV2, missingSheetPart, normalizeV2 } from '../domain/importV1';

/** The sheet as one launch found it, kept so a bad update or a wrong Restore can be undone. */
export interface SafetyCopy {
  savedAt: string;
  /** The app build that made the copy. The first copy a new build makes is the sheet the old one left. */
  build: string;
  sheet: unknown;
  /** The shared sheet a restore here wrote over, with this device's own private parts put back in. */
  from?: 'devices';
}

const RECENT_COPIES = 5;
const UPDATE_COPIES = 2;

/** One copy a day per build, plus one before every replacement (`force`). */
export function withSafetyCopy(
  copies: readonly SafetyCopy[],
  sheet: unknown,
  build: string,
  now: Date = new Date(),
  force = false,
  from?: SafetyCopy['from'],
): SafetyCopy[] {
  const savedAt = now.toISOString();
  const newest = copies[0];
  if (newest && newest.build === build) {
    if (!force && dayOf(newest.savedAt) === dayOf(savedAt)) return [...copies];
    if (JSON.stringify(newest.sheet) === JSON.stringify(sheet)) return [...copies];
  }
  const all: SafetyCopy[] = [{ savedAt, build, sheet, ...(from ? { from } : {}) }, ...copies];
  const updates = all.filter((copy, i) => all[i + 1]?.build !== copy.build).slice(0, UPDATE_COPIES);
  return all.filter((copy, i) => i < RECENT_COPIES || updates.includes(copy));
}

/** Whether a save drops most of what someone has made, which tidying up one thing at a time never does. */
export function muchEmptier(before: SheetV2, after: SheetV2): boolean {
  const made = (s: SheetV2) =>
    [s.quests, s.skills, s.enemies, s.allies, s.inventory, s.achievements, s.checkInHistory].reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
  const [had, has] = [made(before), made(after)];
  return had - has >= 3 && has < had / 2;
}

/** Why a stored sheet cannot be opened without losing part of it, or null when it is fine. */
export function sheetProblem(stored: unknown): string | null {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return 'not a sheet';
  const doc = stored as Record<string, unknown>;
  if (doc.version !== 2) return 'unknown sheet version';
  const missing = missingSheetPart(doc);
  if (missing) return missing;
  try {
    normalizeV2(doc);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'could not be read';
  }
}

export const BACKUP_KIND = 'character-sheet-backup';
export const KEY_SAFETY = 'sheetSafetyCopies';
/** Device records a backup never restores over: the sheet travels on its own, the rest is bookkeeping. */
const NOT_RESTORED = new Set(['sheet', 'pendingEdits', KEY_SAFETY]);
/** Keys and sign-ins, and addresses that can carry them, stay on the device. */
const SECRET = /key|token|secret|password|auth|credential|url/i;

function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).filter(([k]) => !SECRET.test(k)).map(([k, v]) => [k, withoutSecrets(v)]),
  );
}

type Records = Record<string, unknown>;

export interface DeviceBackup {
  sheet: SheetV2;
  records: Records;
  prefs: Record<string, string>;
}

const isPref = (key: string) => /^cs[-.]/.test(key) && !SECRET.test(key);

export function readPrefs(store: Storage): Record<string, string> {
  return Object.fromEntries(Object.keys(store).filter(isPref).map((k) => [k, store.getItem(k) ?? '']));
}

/** Everything this device holds in one file: sheet, chats, settings and earlier copies, without secrets. */
export function buildBackup(
  sheet: unknown,
  records: Records,
  prefs: Record<string, string>,
  now: Date = new Date(),
): { filename: string; json: string } {
  const { sheet: _stored, pendingEdits: _count, ...rest } = records;
  if ('settings' in rest) rest.settings = withoutSecrets(rest.settings);
  const name = (sheet as { name?: unknown } | null)?.name;
  const slug = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sheet';
  return {
    filename: `character-sheet-backup-${slug}-${localDay(now)}.json`,
    json: JSON.stringify({ kind: BACKUP_KIND, version: 1, savedAt: now.toISOString(), sheet, records: rest, prefs }, null, 2),
  };
}

const record = (v: unknown): Records => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Records) : {});

/** Reads a backup, or a plain sheet file from an older version. Throws rather than return part of a sheet. */
export function parseBackup(raw: unknown): DeviceBackup {
  const doc = record(raw);
  if (doc.kind !== BACKUP_KIND) return { sheet: importV1ToV2(raw), records: {}, prefs: {} };
  if (doc.version !== 1) throw new PlainError('This backup was made by a newer version of the app. Your sheet has not changed. Update the app, then try again.');
  return {
    sheet: importV1ToV2(doc.sheet),
    records: Object.fromEntries(Object.entries(record(doc.records)).filter(([k]) => !NOT_RESTORED.has(k))),
    prefs: Object.fromEntries(
      Object.entries(record(doc.prefs)).filter((e): e is [string, string] => isPref(e[0]) && typeof e[1] === 'string'),
    ),
  };
}

type Row = { id?: unknown; at?: unknown };
const rows = (v: unknown): v is Row[] => Array.isArray(v) && v.every((r) => r && typeof r === 'object' && 'id' in r);
/** Nothing entered yet, so the backup's value is the real one. */
const unset = (v: unknown) => v === undefined || v === null || v === '' || v === 'none' || (Array.isArray(v) && v.length === 0);

/** Joins one restored record with what the device already has. The device's own words and settings win. */
export function mergeRecord(existing: unknown, restored: unknown): unknown {
  if (unset(existing)) return restored;
  if (rows(existing) && rows(restored)) {
    const known = new Set(existing.map((r) => r.id));
    const at = (r: Row) => String(r.at ?? '');
    return [...restored.filter((r) => !known.has(r.id)), ...existing].sort((a, b) => at(a).localeCompare(at(b)));
  }
  if (Array.isArray(existing) || typeof existing !== 'object') return existing;
  const mine = record(existing);
  const merged = { ...mine };
  for (const [key, value] of Object.entries(record(restored))) merged[key] = mergeRecord(mine[key], value);
  return merged;
}

/**
 * A new phone has saved its own starting choices about messages by the time a backup is restored, so those give way
 * to the player's. It still asks before anything pops up, because Android needs their yes on each phone.
 */
export function restoreRecord(key: string, existing: unknown, restored: unknown): unknown {
  const merged = mergeRecord(existing, restored);
  const theirs = record(restored);
  if (key !== 'outreach' || record(existing).asked !== false || !theirs.asked || !theirs.prefs) return merged;
  return { ...record(merged), prefs: theirs.prefs, asked: record(theirs.prefs).on === false };
}
