import { useState } from 'react';
import { createPortal } from 'react-dom';
import { getClassArt } from '../../assets/artManifest';
import { getBeltProgress, sortSkillsByFocusPriority } from '../../domain/belts';
import type { SkillMastery } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { Tooltip } from '../components/Tooltip';
import { useEscapeClose } from '../components/useEscapeClose';

/** Animal art for a skill's class at its current belt; animals only, never humans. */
function animalArt(skill: SkillMastery, framing: 'full' | 'portrait'): string | undefined {
  const rank = getBeltProgress(skill.mastery).belt.index;
  return getClassArt(skill.classArtKey, rank, framing, 1, 'animal');
}

/** The header avatar is the animal of the skill most focused on; click to choose another. */
export function HeaderAvatar() {
  const { sheet, applyOperations } = useSheetStore();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  useEscapeClose(open, () => setOpen(false));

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
            <div style={{ color: 'var(--cs-brass)', marginTop: '0.2rem', fontSize: '0.74rem' }}>
              Click to choose your avatar
            </div>
          </div>
        }
      >
        <button
          type="button"
          className="cs-avatar-btn cs-header-slot is-skill"
          aria-label={`${skill.className} (${skill.name}), ${prog.belt.label} belt ${prog.pctInTier}%`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setPos({ top: r.bottom + 8, left: r.left });
            setOpen((v) => !v);
          }}
        >
          <span className="cs-avatar-frame cs-header-slot-art">
            <img className="cs-skin-hero" src={art} alt={`${skill.className} avatar`} />
          </span>
          <span className="cs-avatar-plate cs-header-slot-plate">
            <strong className="cs-header-slot-name">{skill.className}</strong>
            <span className="cs-header-slot-bar">
              <span
                className="cs-header-slot-fill"
                style={{ width: `${prog.pctInTier}%`, background: prog.belt.fill }}
              />
            </span>
          </span>
        </button>
      </Tooltip>
      {open ? createPortal(
        <div className="cs-avatar-picker" role="dialog" aria-label="Choose your avatar" style={{ top: pos.top, left: pos.left }}>
          <div className="cs-avatar-picker-head">Who are you playing as?</div>
          <div className="cs-avatar-grid">
            {ranked.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`cs-avatar-option ${s.id === skill.id ? 'is-current' : ''}`}
                onClick={() => {
                  applyOperations([{ type: 'updateHeaderConfig', patch: { avatarSkillId: s.id } }]);
                  setOpen(false);
                }}
              >
                <img src={animalArt(s, 'portrait')} alt="" />
                <span>{s.className}</span>
                <small>{s.name}</small>
              </button>
            ))}
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
