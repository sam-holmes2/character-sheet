import type React from 'react';
import { useTrimmedArt } from './useTrimmedArt';
import './classCardReading.css';

const TIER_NUMERALS = ['I', 'II', 'III', 'IV', 'V'] as const;

/** CS-54: where a card sits on the five-tier track. `tier` is 1..5 (CS-204 tiers); `within` is 0..100 through that tier. */
export interface ClassCardRank {
  tier: number;
  within?: number;
  label: string;
}

/** Class-select style card: the character fills the card. Words, role icon and rank badge sit in a band below the art, never over it. */
export function ClassCard({
  art,
  title,
  subtitle,
  badge,
  accent,
  rank,
  corner,
  onClick,
}: {
  art: string;
  title: string;
  subtitle?: string;
  badge: React.ReactNode;
  accent: string;
  /** Drawn as a milestone track marked I to V beside the rank badge. Every caller passes it. */
  rank: ClassCardRank;
  corner?: React.ReactNode;
  onClick: () => void;
}) {
  const src = useTrimmedArt(art);
  return (
    <button type="button" className="cs-class-card" style={{ '--accent': accent } as React.CSSProperties} onClick={onClick} title={subtitle ? `${title}: ${subtitle}` : title}>
      <span className="cs-class-card-stage">
        <img className="cs-class-card-art" style={{ objectFit: 'contain', objectPosition: '50% 8%', padding: '2% 1% 0', boxSizing: 'border-box', transform: 'none' }} src={src} data-art-src={art} alt=""
          onError={e => {
            if (e.currentTarget.getAttribute('src') !== art) e.currentTarget.src = art;
          }} />
      </span>
      <span className="cs-class-card-text">
        <span className="cs-class-card-meter">
          <RankTrack rank={rank} />
          <span className="cs-class-card-badge">{badge}</span>
        </span>
        <span className="cs-class-card-head">
          {corner ? <span className="cs-class-card-corner">{corner}</span> : null}
          <strong>{title}</strong>
        </span>
        {subtitle ? <small>{subtitle}</small> : null}
      </span>
    </button>
  );
}

function RankTrack({ rank }: { rank: ClassCardRank }) {
  const tier = Math.max(1, Math.min(5, Math.round(rank.tier)));
  const within = Math.max(0, Math.min(100, rank.within ?? 0));
  const fill = Math.min(100, ((tier - 1 + (tier < 5 ? within / 100 : 0)) / 4) * 100);
  return (
    <span className="cs-rank-track" role="img" aria-label={rank.label} data-tier={tier}>
      <span className="cs-rank-track-line" aria-hidden="true">
        <span style={{ width: `${fill}%` }} />
      </span>
      {TIER_NUMERALS.map((n, i) => (
        <span
          key={n}
          aria-hidden="true"
          className={`cs-rank-stop${i < tier ? ' is-reached' : ''}${i === tier - 1 ? ' is-current' : ''}`}
          style={{ left: `${(i / 4) * 100}%` }}
        >
          {n}
        </span>
      ))}
    </span>
  );
}
