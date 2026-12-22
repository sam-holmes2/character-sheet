import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { EMBLEMS } from '../../assets/artManifest';
import { makeId, newEnemyOperation } from '../../domain/actions';
import { CORE_BESTIARY, CORE_CLASSES } from '../../domain/catalogue';
import type { SheetOperation } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { formatCreatureLabel, resolveEnemyArt, resolveSkillArt } from '../format';
import { PhoneSheet } from './PhoneSheet';

export type PickKind = 'skill' | 'enemy';
interface Choice { key: string; label: string; name: string; about: string; art: string }

const PICKS: Record<PickKind, {
  heading: string;
  noun: string;
  hint: string;
  choices: Choice[];
  operation: (name: string, key?: string) => SheetOperation;
}> = {
  skill: {
    heading: 'Add a skill',
    noun: 'skill',
    hint: 'Something you want to get better at.',
    choices: CORE_CLASSES.map((c) => ({ key: c.classArtKey, label: c.className, name: c.name, about: c.description, art: resolveSkillArt(c.classArtKey, 0) })),
    operation: (name, key) => ({ type: 'addSkill', skill: { id: makeId('skill'), ...(key ? { classArtKey: key } : {}), name } }),
  },
  enemy: {
    heading: 'Add an enemy',
    noun: 'enemy',
    hint: 'A habit or mood that gets in your way.',
    choices: CORE_BESTIARY.map((e) => ({ key: e.creatureKey, label: formatCreatureLabel(e.creatureKey), name: e.name, about: e.desc, art: resolveEnemyArt(e.creatureKey, 1) })),
    operation: (name, key) => newEnemyOperation({ ...(key ? { creatureKey: key } : {}), name }),
  },
};

/** Pick a skill or enemy by its picture, or make your own. The name is optional once a picture is chosen. */
export function PickToAdd({ kind, onClose, onAdded, returnFocus }: {
  kind: PickKind;
  onClose: () => void;
  onAdded: (message: string) => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { applyOperations } = useSheetStore();
  const { heading, noun, hint, choices, operation } = PICKS[kind];
  /** null: nothing chosen yet. '': make your own. */
  const [key, setKey] = useState<string | null>(null);
  const [name, setName] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const sent = useRef(false);
  const chosen = choices.find((c) => c.key === key);
  const finalName = name.trim() || chosen?.name || '';

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (key === null || !finalName || sent.current) return;
    sent.current = true;
    applyOperations([operation(finalName, key || undefined)]);
    onAdded(`Added: ${finalName}`);
  };

  return (
    <PhoneSheet label={heading} onClose={onClose} returnFocus={returnFocus}>
      <form className="csm-pick" onSubmit={add}>
        <header>
          <div>
            <h2>{heading}</h2>
            <p>{hint}</p>
          </div>
          <button type="button" className="cs-btn" onClick={onClose}>Close</button>
        </header>
        <div className="csm-pick-grid" role="group" aria-label="Pick a picture">
          <button type="button" className="csm-pick-tile" aria-pressed={key === ''} onClick={() => { setKey(''); input.current?.focus(); }}>
            <img src={EMBLEMS.scrollLogo} alt="" />
            <strong>Make your own</strong>
          </button>
          {choices.map((c) => (
            <button key={c.key} type="button" className="csm-pick-tile" aria-pressed={key === c.key} onClick={() => setKey(c.key)}>
              <img src={c.art} alt="" loading="lazy" />
              <strong>{c.label}</strong>
              <small>{c.name}</small>
            </button>
          ))}
        </div>
        <footer>
          {chosen ? <p>{chosen.about}</p> : null}
          <input
            ref={input}
            className="cs-input"
            aria-label={kind === 'enemy' ? 'Enemy name' : 'Skill name'}
            value={name}
            placeholder={chosen ? `Name it, or keep “${chosen.name}”` : `Name your ${noun}`}
            onChange={(e) => { setName(e.target.value); if (key === null) setKey(''); }}
          />
          <button type="submit" className="cs-btn cs-btn-gold" disabled={key === null || !finalName}>Add {noun}</button>
        </footer>
      </form>
    </PhoneSheet>
  );
}
