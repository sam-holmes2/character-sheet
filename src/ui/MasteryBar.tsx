import { BELT_TIERS } from '../domain/belts';

/**
 * Left-to-right mastery track (cs-legacy style): one segment per rank, sized by its span,
 * filled up to the current value. Full variant labels each rank underneath.
 */
export function MasteryBar({ value, variant = 'compact' }: { value: number; variant?: 'compact' | 'full' }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={`cs-mastery cs-mastery-${variant}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={`Mastery ${v}%`}>
      <div className="cs-mastery-track">
        {BELT_TIERS.map((b) => {
          const end = b.nextThreshold ?? 100;
          const span = end - b.minMastery;
          const filled = Math.max(0, Math.min(1, (v - b.minMastery) / span));
          return (
            <div key={b.rank} className="cs-mastery-seg" style={{ flexGrow: span, ['--belt' as string]: b.fill, ['--trim' as string]: b.trim ?? b.fill }}>
              <span style={{ width: `${filled * 100}%` }} />
            </div>
          );
        })}
      </div>
      {variant === 'full' ? (
        <div className="cs-mastery-labels">
          {BELT_TIERS.map((b) => (
            <span key={b.rank} style={{ flexGrow: (b.nextThreshold ?? 100) - b.minMastery }} className={v >= b.minMastery ? 'is-reached' : ''}>
              {b.roman} {b.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Enemy strength, left to right, in its threat colour. */
export function ThreatBar({ value, colour }: { value: number; colour: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="cs-mastery cs-mastery-compact" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={`Strength ${v}%`}>
      <div className="cs-mastery-track">
        <div className="cs-mastery-seg" style={{ flexGrow: 1, ['--belt' as string]: colour, ['--trim' as string]: colour }}>
          <span style={{ width: `${v}%` }} />
        </div>
      </div>
    </div>
  );
}
