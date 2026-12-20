import type { QuestLink } from '../../domain/types';
import './questLinks.css';

/** CS-110: where a Quest gets done. Opens in a new tab; never steals the row click. */
export function QuestLinks({ links, compact = false }: { links?: QuestLink[]; compact?: boolean }) {
  if (!links?.length) return null;
  const shown = compact ? links.slice(0, 1) : links;
  return (
    <span className={`cs-quest-links ${compact ? 'is-compact' : ''}`}>
      {shown.map((l) => (
        <a
          key={l.url}
          className="cs-quest-link"
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          title={l.url}
          onClick={(e) => e.stopPropagation()}
        >
          ↗ {l.label}
        </a>
      ))}
      {compact && links.length > 1 && <span className="cs-quest-link-more">+{links.length - 1}</span>}
    </span>
  );
}
