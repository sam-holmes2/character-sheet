import { textSize } from '../textSize';
import { useState } from 'react';
import { HeaderPicker } from './HeaderPicker';
import { getClassArt } from '../../assets/artManifest';
import { getBeltProgress, sortSkillsByFocusPriority } from '../../domain/belts';
import type { SkillMastery } from '../../domain/types';
import { useCatalogueView } from '../../state/useCatalogueView';
import { Tooltip } from '../components/Tooltip';
import { skillLabel } from '../format';


/** Animal art for a skill's class at its current belt; animals only, never humans. */
function animalArt(skill: SkillMastery, framing: 'full' | 'portrait'): string | undefined {
  const rank = getBeltProgress(skill.mastery).belt.index;
  return getClassArt(skill.classArtKey, rank, framing, 1, 'animal');
}

/** The header avatar is the animal of the skill most focused on; click to choose another. */
export function HeaderAvatar() {
  const { sheet, applyOperations } = useCatalogueView();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const ranked = sortSkillsByFocusPriority(sheet.skills).filter((s) => animalArt(s, 'portrait'));
  const chosen =
    sheet.headerConfig.avatarSkillId !== undefined
      ? sheet.skills.find((s) => s.id === sheet.headerConfig.avatarSkillId)
      : undefined;
  const skill = chosen ?? sheet.skills.find((s) => s.pinned && animalArt(s, 'full')) ?? ranked[0];
  // Torso-up bust art reads better at header size than the full-body figure.
  const art = skill ? (animalArt(skill, 'portrait') ?? animalArt(skill, 'full')) : undefined;
  if (!skill || !art) return null;
  const prog = getBeltProgress(skill.mastery);

  return (
    <div className="cs-avatar">
      <Tooltip
        content={
          <div>
            <strong>
              {skill.className} · {skill.name}
            </strong>
            <div>
              {prog.belt.label} belt · {prog.pctInTier}% to next belt
            </div>
            <div style={{ color: 'var(--cs-brass)', marginTop: '0.2rem', fontSize: textSize('0.74rem') }}>
              Click to choose your avatar
            </div>
          </div>
        }
      >
        <button
          type="button"
          className="cs-avatar-btn cs-header-slot is-skill"
          aria-label={`${skill.className} (${skill.name}), ${prog.belt.label} belt ${prog.pctInTier}%`}
          aria-haspopup="dialog" aria-expanded={!!anchor}
          onClick={e => setAnchor(e.currentTarget)}
        >
          <span className="cs-avatar-frame cs-header-slot-art">
            <img className="cs-skin-hero" src={art} alt={`${skill.className} avatar`} />
          </span>
          <span className="cs-avatar-plate cs-header-slot-plate">
            <strong className="cs-header-slot-name">{skillLabel(skill)}</strong>
            {skillLabel(skill) !== skill.name && <small className="cs-avatar-skill">{skill.name}</small>}
            <span className="cs-header-slot-bar">
              <span
                className="cs-header-slot-fill"
                style={{ width: `${prog.pctInTier}%`, background: prog.belt.fill }}
              />
            </span>
          </span>
        </button>
      </Tooltip>
      {anchor && <HeaderPicker anchor={anchor} title="Who are you playing as?" current={skill.id}
        options={ranked.map(s => ({ id: s.id, name: s.className, detail: s.name, art: animalArt(s, 'portrait') }))}
        onSelect={avatarSkillId => applyOperations([{ type: 'updateHeaderConfig', patch: { avatarSkillId } }])}
        onClose={() => setAnchor(null)} />}
    </div>
  );
}
