/** An error whose message was written for the player. Any other error is technical and never shown as it is. */
export class PlainError extends Error {}

/** What to show: our own words if we wrote some, otherwise the fallback for that place. */
export const plainWords = (err: unknown, fallback: string): string => (err instanceof PlainError ? err.message : fallback);
