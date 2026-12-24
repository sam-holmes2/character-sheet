import { isNativeApp } from '../platform';

/**
 * A browser short on space may clear a site's saved data unless it has agreed to keep it. We ask once the
 * person has put something of their own in, and Settings shows the browser's answer, never a guess.
 * The Android app's data is not cleared this way, so it never asks.
 */
export type KeepData = 'kept' | 'not-kept' | 'unknown';

const ASKED_KEY = 'cs-keep-data-asked';
/** Browsers that decide by themselves often say no to a new visitor and yes later, so ask again now and then. */
export const ASK_AGAIN_MS = 7 * 24 * 3_600_000;

const storage = (): StorageManager | undefined => (typeof navigator === 'undefined' ? undefined : navigator.storage);

export async function keepDataStatus(): Promise<KeepData> {
  try {
    const s = storage();
    if (!s?.persisted) return 'unknown';
    return (await s.persisted()) ? 'kept' : 'not-kept';
  } catch {
    return 'unknown';
  }
}

export async function askToKeepData(): Promise<KeepData> {
  try {
    const s = storage();
    if (!s?.persist) return 'unknown';
    return (await s.persist()) ? 'kept' : 'not-kept';
  } catch {
    return 'unknown';
  }
}

let checkedThisVisit = false;

/** Call after a change to the person's own sheet. At most one request a week, and none once the browser has agreed. */
export async function askToKeepOwnSheet(now = Date.now()): Promise<void> {
  if (checkedThisVisit || isNativeApp()) return;
  checkedThisVisit = true;
  if ((await keepDataStatus()) !== 'not-kept') return;
  try {
    if (now - Number(localStorage.getItem(ASKED_KEY) ?? 0) < ASK_AGAIN_MS) return;
    localStorage.setItem(ASKED_KEY, String(now));
  } catch {
    return; // Without a record of asking, a browser that shows a prompt would show it on every visit.
  }
  await askToKeepData();
}
