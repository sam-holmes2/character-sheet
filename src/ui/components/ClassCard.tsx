import type React from 'react';
import { useTrimmedArt } from './useTrimmedArt';

/** Class-select style card: the character fills the card. Words, role icon and rank badge sit in a band below the art, never over it. */
export function ClassCard({
  art,
  title,
  subtitle,
  badge,
  accent,
  progress,
  corner,
  onClick,
}: {
  art: string;
  title: string;
  subtitle?: string;
  badge: React.ReactNode;
  accent: string;
  /** 0..100, drawn as a thin bar beside the rank badge. */
  progress?: number;
  corner?: React.ReactNode;
  onClick: () => void;
}) {
  const src = useTrimmedArt(art);
  return (
    <button type="button" className="cs-class-card" style={{ '--accent': accent } as React.CSSProperties} onClick={onClick} title={subtitle ? `${title}: ${subtitle}` : title}>
      <span className="cs-class-card-stage">
        <img className="cs-class-card-art" src={src} data-art-src={art} alt="" loading="lazy" />
      </span>
      <span className="cs-class-card-text">
        <span className="cs-class-card-meter">
          {progress !== undefined ? (
            <span className="cs-class-card-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
            </span>
          ) : null}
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
