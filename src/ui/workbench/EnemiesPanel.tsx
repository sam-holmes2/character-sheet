import { textSize } from '../textSize';
import { useCatalogueView } from '../../state/useCatalogueView';
import { ClassCard } from '../components/ClassCard';
import { sortEnemiesByThreatPriority } from '../../domain/belts';
import { Tooltip } from '../components/Tooltip';
import {
  enemyArtKey,
  ELEMENT_COLORS,
  SECTION_EMBLEMS,
  enemyCardLine,
  enemyLabel,
  rankToRoman,
  resolveEnemyArt,
} from '../format';

interface EnemiesPanelProps {
  onSelectEnemy: (enemyId: string) => void;
  onOpenDomain: () => void;
}

const DEFAULT_VISIBLE = 3;

export function EnemiesPanel({ onSelectEnemy, onOpenDomain }: EnemiesPanelProps) {
  const { sheet } = useCatalogueView();

  const sortedEnemies = sortEnemiesByThreatPriority(sheet.enemies);
  const visibleEnemies = sortedEnemies.slice(0, DEFAULT_VISIBLE);

  return (
    <section className="cs-panel" aria-label="Enemies">
      <h2 className="cs-panel-title">
        <Tooltip content="Open full-screen Enemies Threat Map quadrant & complete list">
          <button
            type="button"
            className="cs-heading-link is-red"
            onClick={onOpenDomain}
          >
            <img className="cs-section-emblem" src={SECTION_EMBLEMS.enemies} alt="" />
            <span>Enemies</span>
            <span className="cs-heading-count">{sortedEnemies.length} ↗</span>
          </button>
        </Tooltip>
      </h2>

      {visibleEnemies.length === 0 ? (
        <p className="cs-muted">No enemies yet. Open Enemies ↗ to add one.</p>
      ) : (
        <div className="cs-class-grid is-panel">
          {visibleEnemies.map((enemy) => {
            const art = resolveEnemyArt(enemyArtKey(enemy), enemy.rank);
            const elColor = ELEMENT_COLORS[enemy.element];
            const creatureLabel = enemyLabel(enemy);
            const roman = rankToRoman(enemy.rank);

            const tip = (
              <div>
                <strong>
                  {creatureLabel} · {enemy.name} (Rank {roman} · {enemy.hp}/100 HP)
                </strong>
                {enemy.desc && (
                  <div style={{ color: 'var(--cs-ink-muted)', marginTop: '0.2rem' }}>
                    {enemy.desc}
                  </div>
                )}
                <div style={{ color: 'var(--cs-brass)', marginTop: '0.2rem', fontSize: textSize('0.74rem') }}>
                  Click to view Counter skills &amp; strike HP
                </div>
              </div>
            );

            return (
              <Tooltip key={enemy.id} content={tip}>
                <ClassCard
                  art={art}
                  title={creatureLabel}
                  subtitle={enemyCardLine(enemy)}
                  accent={elColor}
                  rank={{ tier: enemy.rank, label: `Rank ${roman} of V` }}
                  badge={
                    <span className="cs-chip" style={{ borderColor: elColor, color: elColor, fontWeight: 700, whiteSpace: 'nowrap', background: 'rgba(12,8,5,.75)' }}>
                      {roman} · {enemy.hp} HP
                    </span>
                  }
                  corner={enemy.pinned ? <span className="cs-pin-badge">Pinned</span> : null}
                  onClick={() => onSelectEnemy(enemy.id)}
                />
              </Tooltip>
            );
          })}
        </div>
      )}
    </section>
  );
}
