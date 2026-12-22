import { type ModeId } from '../../domain/modeInference';
import { MODE_ART } from '../modeArt';

export const formatMins = (mins: number) => (mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}` : `${mins}m`);

/** One time-split donut for the Activity menu and Stats; `of` fills the rest of the ring as untracked. */
export function ModeDonut({ mins, of, label, sub, className = 'cs-time-donut' }: {
  mins: Partial<Record<ModeId, number>>;
  of?: number;
  label: string;
  sub: string;
  className?: string;
}) {
  const isStats = className === 'cs-time-donut';
  const logged = Object.keys(mins).reduce((a, m) => a + (mins[m] ?? 0), 0);
  const total = Math.max(logged, of ?? logged);
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg viewBox="0 0 140 140" className={className} role="img" aria-label={`${label} ${sub}`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="rgba(242,229,202,.08)" strokeWidth="20" />
      {total > 0 &&
        Object.keys(mins).filter((m) => mins[m]).map((m) => {
          const len = ((mins[m] ?? 0) / total) * c;
          const el = (
            <circle key={m} cx="70" cy="70" r={r} fill="none" stroke={(MODE_ART[m] ?? MODE_ART.Create).colour} strokeWidth="20" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 70 70)">
              <title>{`${m} ${formatMins(mins[m] ?? 0)}`}</title>
            </circle>
          );
          offset += len;
          return el;
        })}
      <text x="70" y="68" textAnchor="middle" className="cs-time-donut-total">{label}</text>
      <text
        x="70"
        y={isStats ? 88 : 86}
        textAnchor="middle"
        className="cs-time-donut-sub"
        style={isStats ? { fontSize: '1rem' } : undefined}
      >
        {sub}
      </text>
    </svg>
  );
}
