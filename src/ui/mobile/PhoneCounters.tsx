import { useMemo } from 'react';
import { getBeltProgress, sortEnemiesByThreatPriority } from '../../domain/belts';
import { counterEdges } from '../../domain/counterEdges';
import type { SkillMastery } from '../../domain/types';
import { useCatalogueView } from '../../state/useCatalogueView';
import { enemyCardLine, enemyLabel, resolveEnemyArt, resolveSkillArt, skillLabel } from '../format';

/** Counters on a phone: each enemy with the skills that beat it, matched enemies first. */
export function PhoneCounters({ onSelectSkill, onSelectEnemy }: { onSelectSkill: (id: string) => void; onSelectEnemy: (id: string) => void }) {
  const { sheet } = useCatalogueView();
  const rows = useMemo(() => {
    const skills = new Map(sheet.skills.map((s) => [s.id, s]));
    const edges = counterEdges(sheet.skills, sheet.enemies);
    return sortEnemiesByThreatPriority(sheet.enemies)
      .map((enemy) => ({
        enemy,
        skills: edges.filter((e) => e.enemyId === enemy.id).map((e) => skills.get(e.skillId)).filter((s): s is SkillMastery => Boolean(s)),
      }))
      .sort((a, b) => Number(b.skills.length > 0) - Number(a.skills.length > 0));
  }, [sheet.skills, sheet.enemies]);

  if (rows.length === 0) {
    return <p className="csm-empty">Counters show which of your skills beat which enemies. Add an enemy first, and it will appear here.</p>;
  }
  return (
    <div className="csm-counters">
      <p className="csm-empty">Which of your skills beat which enemies. Tap one to open it.</p>
      {rows.map(({ enemy, skills }) => (
        <section key={enemy.id} className="csm-counter" aria-label={enemyLabel(enemy)}>
          <button type="button" onClick={() => onSelectEnemy(enemy.id)}>
            <img src={resolveEnemyArt(enemy.creatureKey, enemy.rank)} alt="" />
            <span><strong>{enemyLabel(enemy)}</strong><small>{enemyCardLine(enemy)}</small></span>
          </button>
          {skills.length > 0 ? (
            <ul aria-label="Beaten by">
              {skills.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => onSelectSkill(s.id)}>
                    <img src={resolveSkillArt(s.classArtKey, getBeltProgress(s.mastery).belt.index)} alt="" />
                    <span><strong>{skillLabel(s)}</strong><small>{s.classArtKey ? s.name : 'Your skill'}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p>No skill beats this one yet.</p>}
        </section>
      ))}
    </div>
  );
}
