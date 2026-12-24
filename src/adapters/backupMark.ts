import type { BackupMark, Held } from '../domain/backupReminder';
import { QUIET_DAYS } from '../domain/backupReminder';

/** Kept on this device only: the name is not one a backup carries (see readPrefs). */
const KEY = 'backup-mark';
export const BACKUP_MARK_EVENT = 'cs:backup-mark';

export function readMark(): BackupMark | null {
  try {
    const mark = JSON.parse(localStorage.getItem(KEY) ?? 'null') as BackupMark | null;
    return mark && Number.isFinite(mark.sinceMs) ? mark : null;
  } catch {
    return null;
  }
}

/** False when this browser cannot remember it, so nothing is asked that could not be dismissed. */
export function writeMark(mark: BackupMark): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(mark));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(BACKUP_MARK_EVENT));
  return true;
}

/** A backup was just saved, or the sheet just came from one. */
export const markBackedUp = (nowMs = Date.now()) => writeMark({ sinceMs: nowMs, saved: true });

export const askLater = (mark: BackupMark, nowMs = Date.now()) => writeMark({ ...mark, quietUntilMs: nowMs + QUIET_DAYS * 86_400_000 });

/** What the last look found, so the reminder can be in place as Home opens and never pushes it down later. */
export interface Look {
  held: Held;
  inDrive: boolean;
}
const LOOK_KEY = 'backup-look';
/** Also in memory, for when this browser has no room to store it. */
let latest: Look | null = null;

export function readLook(): Look | null {
  if (latest) return latest;
  try {
    const look = JSON.parse(localStorage.getItem(LOOK_KEY) ?? 'null') as Look | null;
    return look && Number.isFinite(look.held?.sheet) && Number.isFinite(look.held?.rest) ? look : null;
  } catch {
    return null;
  }
}

export function writeLook(look: Look): void {
  latest = look;
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    /* It lasts until the page closes. */
  }
}

/** Test-only: as if the page had just opened. */
export const _forgetLookForTest = () => void (latest = null);

/** Nothing straight after a backup, until a new look says what that backup held. */
export function lastFound(): (Look & { mark: BackupMark }) | null {
  const [mark, look] = [readMark(), readLook()];
  return mark && look && !(mark.saved && !mark.held) ? { ...look, mark } : null;
}
