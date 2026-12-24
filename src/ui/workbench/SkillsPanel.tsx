import { textSize } from '../textSize';
import { useCatalogueView } from '../../state/useCatalogueView';
import { ClassCard } from '../components/ClassCard';
import {
  getBeltProgress,
  getSkillFocusScore,
  sortSkillsByFocusPriority,
} from '../../domain/belts';
import { Tooltip } from '../components/Tooltip';
import { SECTION_EMBLEMS, resolveSkillArt, skillLabel } from '../format';

interface SkillsPanelProps {
  onSelectSkill: (skillId: string) => void;
  onOpenDomain: () => void;
}

const DEFAULT_VISIBLE = 3;

export function SkillsPanel({ onSelectSkill, onOpenDomain }: SkillsPanelProps) {
  const { sheet } = useCatalogueView();

  const sortedSkills = sortSkillsByFocusPriority(sheet.skills);
  const visibleSkills = sortedSkills.slice(0, DEFAULT_VISIBLE);

  return (
    <section className="cs-panel" aria-label="Skills">
      <h2 className="cs-panel-title">
        <Tooltip content="Open full-screen Skills Growth Map quadrant & complete list">
          <button
            type="button"
            className="cs-heading-link is-purple"
            onClick={onOpenDomain}
          >
            <img className="cs-section-emblem" src={SECTION_EMBLEMS.skills} alt="" />
            <span>Skills</span>
            <span className="cs-heading-count">{sortedSkills.length} ↗</span>
          </button>
        </Tooltip>
      </h2>

      {visibleSkills.length === 0 ? (
        <p className="cs-muted">No skills yet. Open Skills ↗ to add one.</p>
      ) : (
        <div className="cs-class-grid is-panel">
          {visibleSkills.map((skill) => {
            const prog = getBeltProgress(skill.mastery);
            const { belt } = prog;
            const art = resolveSkillArt(skill.classArtKey, belt.index);
            const focusScore = Math.round(getSkillFocusScore(skill));

            const tip = (
              <div>
                <strong>
                  {skillLabel(skill)} · Rank {belt.roman} ({belt.label} {skill.mastery}%)
                </strong>
                <div>
                  Importance {skill.importance}% · Focus score {focusScore}
                </div>
                {skill.description && (
                  <div style={{ color: 'var(--cs-ink-muted)', marginTop: '0.2rem' }}>
                    {skill.description}
                  </div>
                )}
                <div style={{ color: 'var(--cs-brass)', marginTop: '0.2rem', fontSize: textSize('0.74rem') }}>
                  {prog.toNextBelt > 0
                    ? `${prog.toNextBelt}% to Rank ${['I', 'II', 'III', 'IV', 'V'][belt.index + 1] ?? 'V'} (${prog.ceiling}%)`
                    : 'Rank V reached (90%+)'}
                </div>
              </div>
            );

            return (
              <Tooltip key={skill.id} content={tip}>
                <ClassCard
                  art={art}
                  title={skillLabel(skill)}
                  subtitle={skill.classArtKey ? skill.name : 'Your skill'}
                  accent={belt.trim ?? belt.fill}
                  rank={{ tier: belt.index + 1, within: prog.pctInTier, label: `Rank ${belt.roman} of V` }}
                  badge={
                    <span className="cs-belt-badge" style={{ background: belt.fill, color: belt.text, border: belt.trim ? `1px solid ${belt.trim}` : '1px solid rgba(0,0,0,0.35)' }}>
                      {belt.roman} · {skill.mastery}%
                    </span>
                  }
                  corner={skill.pinned ? <span className="cs-pin-badge">Pinned</span> : null}
                  onClick={() => onSelectSkill(skill.id)}
                />
              </Tooltip>
            );
          })}
        </div>
      )}
    </section>
  );
}
