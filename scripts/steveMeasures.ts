import type { CheckInReading } from '../src/domain/types';

/** v1 recorded 4 elements; importing copies each into a pair of v2 measures. */
const DERIVED: readonly [primary: string, derived: string][] = [
  ['rest', 'clarity'],
  ['move', 'energy'],
  ['nourish', 'health'],
  ['care', 'connection'],
];

/** Deterministic offset in [-span, span] from a string, so rebuilds are byte-stable. */
function offset(key: string, span: number): number {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return (h % (2 * span + 1)) - span;
}

/**
 * For the fictional Steve demo only: give each derived measure its own day-to-day variation
 * around its primary, so Stats correlations look like a person, not a copy (r = 1.00).
 * A slow per-measure drift plus daily noise keeps the pair related but distinct.
 */
export function decoupleDerivedMeasures(history: CheckInReading[]): CheckInReading[] {
  return history.map((entry, i) => {
    const measures = { ...entry.measures } as Record<string, number>;
    for (const [primary, derived] of DERIVED) {
      const base = measures[primary];
      if (typeof base !== 'number' || measures[derived] !== base) continue;
      const drift = Math.round(10 * Math.sin(i / 9 + offset(derived, 50)));
      const noise = offset(`${entry.date}:${derived}`, 9);
      measures[derived] = Math.max(0, Math.min(100, base + drift + noise));
    }
    return { ...entry, measures: measures as CheckInReading['measures'] };
  });
}
