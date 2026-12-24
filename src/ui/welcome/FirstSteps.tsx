import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CORE_BESTIARY, CORE_CLASSES } from '../../domain/catalogue';
import { PLAIN_ENEMY, PLAIN_SKILL } from '../../domain/plainWords';
import type { StarterDraft } from '../../domain/starter';
import { useSheetStore } from '../../state/useSheetStore';
import { QuestSaid } from '../components/QuestSaid';
import { formatCreatureLabel, resolveEnemyArt, resolveSkillArt } from '../format';

/**
 * Setting up a first sheet by adding one of each thing, which is also how a new player learns what they are.
 * The questions, choices and draft are shared; the phone asks one at a time and the web lays them all open.
 */
export interface FirstStepsProps {
  draft: StarterDraft;
  onChange: (patch: Partial<StarterDraft>) => void;
  onFinish: () => void;
  /** Other ways to begin: Quickstart, a blank sheet, a file, the example. */
  otherWays: ReactNode;
}

/** `role` is the name the sheet shows for it afterwards, so a choice is recognised there. `name` waits until it is picked: a tile says one thing. */
interface Choice { key: string; role: string; name: string; plain: string; art: string }

const sentence = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();

const QUESTIONS = {
  name: { heading: 'What shall I call you?', hint: 'Your name or a nickname' },
  quest: { heading: 'What’s one thing you want to do?', hint: 'That’s a Quest. Tick it off to earn XP.',
    examples: ['Go for a walk', 'Call a friend', 'Read for 20 minutes', 'Tidy one drawer'] },
  skill: { heading: 'What do you want to get better at?', hint: 'That’s a Skill: a strength you want to grow.' },
  enemy: { heading: 'What gets in your way?', hint: 'That’s an Enemy. Once it has a name, you can fight it.' },
} as const;

const SKILLS: Choice[] = CORE_CLASSES.map((c) => ({
  key: c.classArtKey, role: c.className, name: c.name, plain: PLAIN_SKILL[c.classArtKey], art: resolveSkillArt(c.classArtKey, 0),
}));
const ENEMIES: Choice[] = CORE_BESTIARY.map((e) => ({
  key: e.creatureKey, role: formatCreatureLabel(e.creatureKey), name: sentence(e.name), plain: PLAIN_ENEMY[e.creatureKey], art: resolveEnemyArt(e.creatureKey, 1),
}));

function PickOne({ choices, value, onPick, label }: { choices: Choice[]; value: string; onPick: (key: string) => void; label: string }) {
  const chosen = choices.find((c) => c.key === value);
  return (
    <>
      <div className="cs-first-grid" role="group" aria-label={label}>
        {choices.map((c) => (
          <button key={c.key} type="button" className="cs-first-tile" aria-pressed={c.key === value} onClick={() => onPick(c.key === value ? '' : c.key)}>
            <img src={c.art} alt="" loading="lazy" />
            <em>{c.role}</em>
            <span>{c.plain}</span>
          </button>
        ))}
      </div>
      <p className="cs-first-about" aria-live="polite">{chosen ? `${chosen.role}: ${chosen.name}` : 'Pick one. Add more later.'}</p>
    </>
  );
}

function NameField({ draft, onChange }: Pick<FirstStepsProps, 'draft' | 'onChange'>) {
  return (
    <label className="cs-quickstart-field">
      {QUESTIONS.name.hint}
      <input value={draft.name} maxLength={40} autoComplete="off" onChange={(e) => onChange({ name: e.target.value })} />
    </label>
  );
}

/** Type a Quest, or tap a common one and change it. */
function QuestField({ draft, onChange }: Pick<FirstStepsProps, 'draft' | 'onChange'>) {
  const { sheet, todayIso } = useSheetStore();
  return (
    <>
      <label className="cs-quickstart-field">
        {QUESTIONS.quest.hint}
        <input value={draft.quest} maxLength={200} autoComplete="off" placeholder="Type your own, or pick one" onChange={(e) => onChange({ quest: e.target.value })} />
      </label>
      <QuestSaid text={draft.quest} asTyped={draft.asTyped} onAsTyped={(asTyped) => onChange({ asTyped })} sheet={sheet} todayIso={todayIso} />
      <div className="cs-first-examples" role="group" aria-label="Common Quests">
        {QUESTIONS.quest.examples.map((title) => (
          <button key={title} type="button" className="cs-btn" aria-pressed={draft.quest === title} onClick={() => onChange({ quest: title })}>{title}</button>
        ))}
      </div>
    </>
  );
}

const STEPS = ['name', 'quest', 'skill', 'enemy'] as const;

/** Phone: one question fills the card, with Next always in the same place. */
export function FirstStepsPhone({ draft, onChange, onFinish, otherWays }: FirstStepsProps) {
  const [at, setAt] = useState(0);
  const card = useRef<HTMLFormElement>(null);
  const step = STEPS[at];
  const last = at === STEPS.length - 1;
  const answered = Boolean(draft[step].trim());

  const go = (to: number) => {
    setAt(to);
    // The next question starts at its heading, not part way down the last one.
    requestAnimationFrame(() => {
      card.current?.closest('section')?.scrollIntoView({ block: 'start' });
      card.current?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
    });
  };
  const next = (e: FormEvent) => {
    e.preventDefault();
    if (last) onFinish();
    else go(at + 1);
  };

  return (
    <form ref={card} className="cs-first is-phone" data-step={at + 1} onSubmit={next}>
      <p className="cs-first-count">{at + 1} of {STEPS.length}</p>
      <h3 tabIndex={-1}>{QUESTIONS[step].heading}</h3>
      {step === 'name' ? <NameField draft={draft} onChange={onChange} /> : null}
      {step === 'quest' ? <QuestField draft={draft} onChange={onChange} /> : null}
      {step === 'skill' ? (
        <>
          <p>{QUESTIONS.skill.hint}</p>
          <PickOne choices={SKILLS} value={draft.skill} onPick={(skill) => onChange({ skill })} label="Skills" />
        </>
      ) : null}
      {step === 'enemy' ? (
        <>
          <p>{QUESTIONS.enemy.hint}</p>
          <PickOne choices={ENEMIES} value={draft.enemy} onPick={(enemy) => onChange({ enemy })} label="Enemies" />
        </>
      ) : null}
      <div className="cs-first-nav">
        {at > 0 ? <button type="button" className="cs-btn" onClick={() => go(at - 1)}>Back</button> : null}
        <button type="submit" className={`cs-btn is-next ${answered || last ? 'cs-btn-gold' : ''}`}>{last ? 'Open my sheet' : answered ? 'Next' : 'Skip'}</button>
      </div>
      {at === 0 ? otherWays : null}
    </form>
  );
}

/** Web: an open book. You and your Quest on the left page, what you choose from on the right. */
export function FirstStepsWeb({ draft, onChange, onFinish, otherWays }: FirstStepsProps) {
  const [tab, setTab] = useState<'skill' | 'enemy'>('skill');
  const q = QUESTIONS[tab];
  return (
    <form className="cs-first is-web" onSubmit={(e) => { e.preventDefault(); onFinish(); }}>
      <div className="cs-first-page">
        <h3>{QUESTIONS.name.heading}</h3>
        <NameField draft={draft} onChange={onChange} />
        <h3>{QUESTIONS.quest.heading}</h3>
        <QuestField draft={draft} onChange={onChange} />
        <button type="submit" className="cs-btn cs-btn-gold is-wide">Open my sheet</button>
        {otherWays}
      </div>
      <div className="cs-first-page">
        <div className="cs-first-tabs">
          <button type="button" className="cs-btn" aria-pressed={tab === 'skill'} onClick={() => setTab('skill')}>Your first Skill{draft.skill ? ' ✓' : ''}</button>
          <button type="button" className="cs-btn" aria-pressed={tab === 'enemy'} onClick={() => setTab('enemy')}>Your first Enemy{draft.enemy ? ' ✓' : ''}</button>
        </div>
        <h3>{q.heading}</h3>
        <p>{q.hint}</p>
        <PickOne key={tab} choices={tab === 'skill' ? SKILLS : ENEMIES} value={draft[tab]} onPick={(key) => onChange({ [tab]: key })}
          label={tab === 'skill' ? 'Skills' : 'Enemies'} />
      </div>
    </form>
  );
}
