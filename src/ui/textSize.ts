/** An inline text size that keeps to the shared smallest one, as src/dev/textFloor.ts does for stylesheets (12px on the phone). */
export const textSize = (size: `${number}rem`): string => `max(var(--cs-text-min, 12px), ${size})`;
