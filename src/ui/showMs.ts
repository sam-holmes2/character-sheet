/** How long a passing message stays: long enough to read, and never under five seconds. */
export const showMs = (text: string) => Math.max(5_000, text.length * 80);
