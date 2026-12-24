import { PlainError } from '../domain/plainError';
import { isDriveAuthError } from './drive';

/** A sheet this version could only damage. */
export const NEWER_SHEET = 'Your shared sheet was saved by a newer version of the app. Update the app here, then sync again.';

/** Says what went wrong with Google Drive, whether changes are safe, and the one thing to do next. */
export function driveWords(err: unknown, savedHere: boolean, online = typeof navigator === 'undefined' || navigator.onLine !== false): string {
  if (err instanceof PlainError) return err.message;
  const safe = savedHere ? 'Your changes are saved on this device.' : 'Your changes are not saved yet, so save a backup.';
  if (isDriveAuthError(err)) return `Google needs you to sign in again. ${safe}`;
  if (String(err).includes(NEWER_SHEET)) return `${NEWER_SHEET} ${safe}`;
  const text = err instanceof Error ? err.message : String(err ?? '');
  if (!online || /failed to fetch|network|load failed|identity services script|timed? ?out/i.test(text)) {
    return `I could not reach Google Drive. ${safe} Check your connection, then sync again.`;
  }
  return `Google Drive is not working right now. ${safe} Try again in a few minutes.`;
}
