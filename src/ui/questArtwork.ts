import { SECTION_EMBLEMS } from './format';
import { modeIcon } from './modeArt';

// Decorative only. Match whole words so "update" and "forest" keep their kind.
const motifs: [RegExp, string][] = [
  [/\b(workout|pull|push|lift|lifting|strength|gym|training)\b/i, modeIcon('Move')],
  [/\b(walk|walking|run|running|hike|stretch|mobility)\b/i, '/assets/gear/boots-of-movement.webp'],
  [/\b(read|reading|book|course|study|learn)\b/i, SECTION_EMBLEMS.inbox],
  [/\b(meals?|cook|food|shop|groceries)\b/i, '/assets/gear/pack-of-provisions.webp'],
  [/\b(friends?|visit|call|date|family)\b/i, '/assets/gear/lute-of-connection.webp'],
  [/\b(clean|tidy|organise|organize|home)\b/i, '/assets/gear/satchel-of-order.webp'],
  [/\b(rest|sleep|break)\b/i, '/assets/gear/mantle-of-rest.webp'],
  [/\b(write|writing|journal|draw)\b/i, '/assets/gear/quill-of-creativity.webp'],
];

export function questArtwork(title: string, fallback: string): string {
  return motifs.find(([pattern]) => pattern.test(title))?.[1] ?? fallback;
}
