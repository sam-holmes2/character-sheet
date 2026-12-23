import { useCatalogueView } from '../../state/useCatalogueView';
import { coreClassFor } from '../../domain/catalogueView';
import { coreEnemyFor } from '../../domain/bestiary';
import { TierPicker } from './TierPicker';
import { useEffect, useRef, useState, type FormEvent, type MutableRefObject, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  addDaysIso,
  getBeltProgress,
  getSkillFocusScore,
} from '../../domain/belts';
import { makeId } from '../../domain/actions';
import type { EnemyRank, PlayerText, Quest, QuestKind, QuestStep } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { completionDate, remindsFor } from '../../domain/questSchedule';
import {
  enemyArtKey,
  ELEMENT_ART,
  ELEMENT_COLORS,
  QUEST_KIND_META,
  WEEKDAY_SHORT,
  enemyCardLine, enemyLabel,
  resolveEnemyArt,
  resolveSkillArt,
} from '../format';
import { useEscapeClose } from '../components/useEscapeClose';
import { useCapabilities } from '../capabilities';
import { QuestInsightsPanel } from './QuestInsightsPanel';
import { QuestDueInput } from '../components/QuestDueInput';
import { QuestLinks } from '../components/QuestLinks';
import { questArtwork } from '../questArtwork';
import { Minions } from './Minions';
import './detailPopouts.css';

export type DetailSelection =
  | { kind: 'skill'; id: string }
  | { kind: 'enemy'; id: string }
  | { kind: 'quest'; id: string }
  | { kind: 'main' }
  | null;

interface DetailDrawerProps {
  selection: DetailSelection;
  onClose: () => void;
}

type FlushRef = MutableRefObject<(() => void) | null>;

/** CS-5: only the fields the form changed, so closing without edits writes nothing. */
function changedOnly<T extends Record<string, unknown>>(next: T, before: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (JSON.stringify(next[key]) !== JSON.stringify(before[key])) out[key] = next[key];
  }
  return out;
}

/** CS-166: per-item Sensitive mark, only in the pop-out (never on the main dashboard). */
function SensitiveToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={`cs-btn ${on ? 'cs-btn-gold' : ''}`}
      aria-pressed={on}
      data-testid="sensitive-toggle"
      title={on ? 'Blurred while Hiding sensitive. Click to unmark.' : 'Blur this while Hiding sensitive.'}
      onClick={onToggle}
    >
      {on ? 'Sensitive' : 'Mark sensitive'}
    </button>
  );
}

/**
 * CS-234: a drawer section opens as a pop-out, not a native details (the CS-233 mastery pattern).
 * The drawer owns its fields, so closing keeps typed text; Escape, Close or an outside click closes
 * only the pop-out and returns focus to its button. Portalled so a blurred sensitive drawer cannot
 * trap the fixed backdrop or let Enter submit the drawer; `sensitive` carries the drawer's mark over.
 */
function DetailPopout({ label, title, sensitive, children }: { label: string; title: string; sensitive?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useEscapeClose(open, close);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    panelRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  return (
    <>
      <button type="button" className="cs-btn cs-detail-popout-open" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && createPortal(
        <div
          className="cs-backdrop is-center cs-detail-popout"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(e) => {
            // React events bubble through the portal, so stop here to keep the drawer open.
            e.stopPropagation();
            close();
          }}
        >
          <div className="cs-modal cs-detail-popout-panel" ref={panelRef} tabIndex={-1}
            data-sensitive={sensitive ? '' : undefined} onClick={(e) => e.stopPropagation()}>
            <div className="cs-tier-header">
              <strong>{title}</strong>
              <button type="button" className="cs-btn" onClick={close}>
                Close
              </button>
            </div>
            {children}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * CS-48: "This is off" sends the player's note on a Skill, Quest or Enemy to Compass. Only the private
 * card bridge (CS-227) accepts it, so the public build never shows it.
 */
function ThisIsOff({ item, id, name }: { item: 'skill' | 'quest' | 'enemy'; id: string; name: string }) {
  const caps = useCapabilities();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  if (!import.meta.env.DEV || !caps.cards) return null;
  const send = async () => {
    setState('sending');
    try {
      const r = await fetch('/__cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'flag', item, ref: id, name, note: note.trim() }),
      });
      const ok = r.ok && ((await r.json()) as { ok?: boolean }).ok === true;
      setState(ok ? 'sent' : 'failed');
      if (ok) {
        setNote('');
        setOpen(false);
      }
    } catch {
      setState('failed');
    }
  };
  if (!open) {
    return (
      <div className="cs-item-flag">
        <button type="button" className="cs-btn" onClick={() => { setOpen(true); setState('idle'); }}>This is off</button>
        {state === 'sent' && <span className="cs-muted" role="status">Sent to Compass</span>}
      </div>
    );
  }
  return (
    <div className="cs-item-flag is-open">
      <textarea className="cs-textarea" rows={2} value={note} aria-label="What is off" placeholder="What is off, in your words"
        onChange={(e) => setNote(e.target.value)} />
      <div className="cs-tier-actions">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!note.trim() || state === 'sending'} onClick={() => void send()}>Send to Compass</button>
        <button type="button" className="cs-btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {state === 'failed' && <p className="cs-card-error" role="alert">That did not save. Try again.</p>}
    </div>
  );
}

/**
 * CS-244: the player's own name and description for a Skill or Enemy, saved without AI.
 * Only fields typed here are sent (other devices' edits to the rest survive), as one Undo step,
 * on Save or when Escape, X, Close or an outside click closes the pop-out (CS-5).
 */
function RosterTextFields({ targetKind, id, name, description, custom, sensitive, flushRef }: {
  targetKind: 'skill' | 'enemy';
  /** A custom row has no glossary name to fall back to, so a blank name is not a save. */
  custom: boolean;
  id: string;
  name: string;
  description: string;
  sensitive?: boolean;
  flushRef: FlushRef;
}) {
  const { applyOperations } = useSheetStore();
  const [draft, setDraft] = useState<PlayerText>({});
  const typed = (field: keyof PlayerText, shown: string): PlayerText => {
    const value = draft[field];
    if (value === undefined || value.trim() === shown.trim() || (field === 'name' && custom && !value.trim())) return {};
    return { [field]: value };
  };
  const text: PlayerText = { ...typed('name', name), ...typed('description', description) };
  const dirty = Object.keys(text).length > 0;
  const save = () => {
    if (dirty) applyOperations([{ type: 'editRosterText', targetKind, id, text }]);
  };
  flushRef.current = save;
  const label = targetKind === 'skill' ? 'Skill' : 'Enemy';

  return (
    // Field values are not text nodes, so CS-166 redaction needs the explicit mark on sensitive rows.
    <div style={{ display: 'grid', gap: '0.4rem' }} data-sensitive={sensitive ? '' : undefined}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Name</span>
        <input className="cs-input" type="text" value={draft.name ?? name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Description</span>
        <textarea className="cs-textarea" rows={2} value={draft.description ?? description}
          onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} />
      </label>
      <div className="cs-tier-actions">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!dirty}
          onClick={() => { save(); setDraft({}); }}>
          Save {label.toLowerCase()} text
        </button>
      </div>
    </div>
  );
}

export function DetailDrawer({ selection, onClose }: DetailDrawerProps) {
  const flushRef: FlushRef = useRef(null);
  // CS-5: Escape, X and outside-click save typed edits (one Undo step) before closing.
  const close = () => {
    const flush = flushRef.current;
    flushRef.current = null;
    flush?.();
    onClose();
  };
  useEscapeClose(Boolean(selection), close);

  if (!selection) return null;

  return (
    <div
      className="cs-backdrop is-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${selection.kind} details`}
      onClick={close}
    >
      <div className="cs-modal cs-modal-wide" onClick={(e) => e.stopPropagation()}>
        {selection.kind === 'skill' && <SkillDetail skillId={selection.id} onClose={close} flushRef={flushRef} />}
        {selection.kind === 'enemy' && <EnemyDetail enemyId={selection.id} onClose={close} flushRef={flushRef} />}
        {selection.kind === 'quest' && <QuestDetail questId={selection.id} onClose={close} flushRef={flushRef} />}
        {selection.kind === 'main' && <MainQuestDetail onClose={close} flushRef={flushRef} />}
      </div>
    </div>
  );
}

function SkillDetail({ skillId, onClose, flushRef }: { skillId: string; onClose: () => void; flushRef: FlushRef }) {
  const { sheet, original, adjustSkillMastery, applyOperations } = useCatalogueView();
  const skill = sheet.skills.find((s) => s.id === skillId);
  if (!skill) return null;

  const saved = original.skills.find(s => s.id === skillId);
  const trait = coreClassFor(skill.classArtKey)?.trait;
  const prog = getBeltProgress(skill.mastery);
  const { belt } = prog;
  const counteredEnemies = skill.counterEnemyIds
    .map((id) => sheet.enemies.find((e) => e.id === id)?.name)
    .filter(Boolean);

  return (
    <>
      <div className="cs-tier-header">
        <strong style={{ color: 'var(--cs-brass)', fontFamily: 'var(--cs-font-display)' }}>
          {skill.name}{skill.classArtKey ? ` · ${skill.className}` : ''} {skill.role}
        </strong>
        <div className="cs-tier-actions">
          <button
            type="button"
            className={`cs-btn ${skill.pinned ? 'cs-btn-gold' : ''}`}
            onClick={() => applyOperations([{ type: 'togglePin', targetKind: 'skill', id: skill.id }])}
          >
            {skill.pinned ? 'Pinned' : 'Pin to sheet'}
          </button>
          <button type="button" className="cs-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <TierPicker key={skill.id} name={skill.classArtKey ? skill.className : skill.name} mastery={skill.mastery} rank={belt.index + 1}
        art={rank => resolveSkillArt(skill.classArtKey, rank - 1)}
        save={value => adjustSkillMastery(skill.id, value)}>
        <span className="cs-muted">Importance {skill.importance}% · Focus {Math.round(getSkillFocusScore(skill))}</span>
      </TierPicker>
      {trait && <strong>{trait}</strong>}
      {skill.motto && skill.motto.toLowerCase() !== skill.name.toLowerCase() && <em className="cs-muted">“{skill.motto}”</em>}
      <RosterTextFields key={`text-${skill.id}`} targetKind="skill" id={skill.id} name={skill.name}
        description={skill.description} custom={!skill.classArtKey} sensitive={skill.sensitive} flushRef={flushRef} />
      <ThisIsOff item="skill" id={skill.id} name={skill.name} />
      {saved?.description && saved.description !== skill.description && !skill.id.startsWith('steve-skill-') && (
        <DetailPopout label="Sheet notes" title={`${skill.name} sheet notes`} sensitive={skill.sensitive}>
          <p className="cs-detail-popout-notes">{saved.description}</p>
        </DetailPopout>
      )}
      {skill.benefits.length > 0 && (
        <div style={{ fontSize: '0.84rem', color: '#9ee2b5' }}>
          <strong>Benefits:</strong> {skill.benefits.join(' · ')}
        </div>
      )}
      {skill.dangers.length > 0 && (
        <div style={{ fontSize: '0.84rem', color: '#e6a08d' }}>
          <strong>Dangers:</strong> {skill.dangers.join(' · ')}
        </div>
      )}
      {counteredEnemies.length > 0 && (
        <div className="cs-muted">Counters: {counteredEnemies.join(', ')}</div>
      )}
      <div className="cs-tier-actions">
        <SensitiveToggle on={!!skill.sensitive} onToggle={() => applyOperations([{ type: 'toggleSensitive', targetKind: 'skill', id: skill.id }])} />
      </div>
    </>
  );
}

function EnemyDetail({ enemyId, onClose, flushRef }: { enemyId: string; onClose: () => void; flushRef: FlushRef }) {
  const { sheet, original, hitEnemy, applyOperations } = useCatalogueView();
  const enemy = sheet.enemies.find((e) => e.id === enemyId);
  if (!enemy) return null;

  const saved = original.enemies.find(e => e.id === enemyId);
  const core = coreEnemyFor(enemy.creatureKey);
  const support = core?.counterPriority === 'supporting';
  const counterClass = core && coreClassFor(core.counterClass)?.className;
  const counterClasses = enemy.counterSkillIds
    .map((id) => sheet.skills.find((s) => s.id === id))
    .filter(Boolean);

  return (
    <>
      <div className="cs-tier-header">
        <strong style={{ color: 'var(--cs-brass)', fontFamily: 'var(--cs-font-display)' }}>
          {enemyLabel(enemy)}
          {enemyCardLine(enemy) === enemy.name.trim() ? ` · ${enemy.name}` : ''}
        </strong>
        <div className="cs-tier-actions">
          <button
            type="button"
            className={`cs-btn ${enemy.pinned ? 'cs-btn-gold' : ''}`}
            onClick={() => applyOperations([{ type: 'togglePin', targetKind: 'enemy', id: enemy.id }])}
          >
            {enemy.pinned ? 'Pinned' : 'Pin to sheet'}
          </button>
          <button type="button" className="cs-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <TierPicker key={enemy.id} name={enemy.name} rank={enemy.rank}
        art={rank => resolveEnemyArt(enemyArtKey(enemy), rank)}
        save={rank => applyOperations([{ type: 'setScores', skills: [], enemies: [{ enemyId: enemy.id, rank: rank as EnemyRank }] }])}>
        <span className="cs-tier-actions" style={{ color: ELEMENT_COLORS[enemy.element], textTransform: 'capitalize' }}>
          <img src={ELEMENT_ART[enemy.element]} alt="" width={28} height={28} />
          {enemy.element}
        </span>
      </TierPicker>
      <Minions enemy={enemy} />
      <div className="cs-tier-actions">
        <strong>HP: {enemy.hp} / 100</strong>
        <meter min={0} max={100} value={enemy.hp} aria-label="Enemy HP" />
        <button type="button" className="cs-btn" onClick={() => hitEnemy(enemy.id, -20)}>
          Strike -20 HP
        </button>
        <button type="button" className="cs-btn" onClick={() => hitEnemy(enemy.id, -10)}>
          Strike -10 HP
        </button>
        <button type="button" className="cs-btn" onClick={() => hitEnemy(enemy.id, 15)}>
          Mend +15 HP
        </button>
      </div>

      <p className="cs-muted" style={{ margin: 0, fontSize: '0.8rem' }}>
        At 0 HP it drops one rank.
      </p>

      <RosterTextFields key={`text-${enemy.id}`} targetKind="enemy" id={enemy.id} name={enemy.name}
        description={enemy.desc} custom={!enemy.creatureKey} sensitive={enemy.sensitive} flushRef={flushRef} />
      <ThisIsOff item="enemy" id={enemy.id} name={enemy.name} />
      {saved?.desc && saved.desc !== enemy.desc && !original.skills.some(s => s.id === 'steve-skill-barbarian') && (
        <DetailPopout label="Sheet notes" title={`${enemy.name} sheet notes`} sensitive={enemy.sensitive}>
          <p className="cs-detail-popout-notes">{saved.desc}</p>
        </DetailPopout>
      )}
      {enemy.counter && (
        <div style={{ fontSize: '0.88rem', color: '#9ee2b5' }}>
          <strong>{support ? 'Support' : 'Counter'}{counterClass && ' · ' + counterClass}</strong> · {enemy.counter}
        </div>
      )}
      {counterClasses.length > 0 && !(counterClasses.length === 1 && counterClasses[0]?.className === counterClass) && (
        <div className="cs-muted">
          Linked on this sheet · {counterClasses.map((s) => `${s!.className} (${s!.name})`).join(', ')}
        </div>
      )}
      <div className="cs-tier-actions">
        <SensitiveToggle on={!!enemy.sensitive} onToggle={() => applyOperations([{ type: 'toggleSensitive', targetKind: 'enemy', id: enemy.id }])} />
      </div>
    </>
  );
}

type QuestForm = {
  title: string; kind: QuestKind; priority: 1 | 2 | 3 | 4 | 5; xpReward: number; dueTime: string;
  notifyReminder: boolean; gcalKeyword: string; nextStep: string; doneWhen: string;
  whyItMatters: string; why: string; steps: QuestStep[]; daysOfWeek: number[];
};

const questForm = (q: Quest): QuestForm => ({
  title: q.title, kind: q.kind, priority: q.priority, xpReward: q.xpReward,
  dueTime: q.dueTime ?? '', notifyReminder: remindsFor(q), gcalKeyword: q.gcalKeyword ?? '',
  nextStep: q.nextStep ?? '', doneWhen: q.doneWhen ?? '', whyItMatters: q.whyItMatters ?? '',
  why: q.why ?? '', steps: q.steps ?? [], daysOfWeek: q.daysOfWeek ?? [],
});

function QuestDetail({ questId, onClose, flushRef }: { questId: string; onClose: () => void; flushRef: FlushRef }) {
  const {
    sheet,
    todayIso,
    setQuestOutcome,
    shiftQuestOccurrence,
    applyOperations,
  } = useSheetStore();

  const quest = sheet.quests.find((q) => q.id === questId);
  const [logDate, setLogDate] = useState(todayIso);
  const [title, setTitle] = useState(quest?.title ?? '');
  const [kind, setKind] = useState<QuestKind>(quest?.kind ?? 'side');
  const [priority, setPriority] = useState<1 | 2 | 3 | 4 | 5>(quest?.priority ?? 3);
  const [xpReward, setXpReward] = useState(quest?.xpReward ?? 20);
  const [dueTime, setDueTime] = useState(quest?.dueTime ?? '');
  const [notifyReminder, setNotifyReminder] = useState(quest ? remindsFor(quest) : true);
  const [gcalKeyword, setGcalKeyword] = useState(quest?.gcalKeyword ?? '');
  const [nextStep, setNextStep] = useState(quest?.nextStep ?? '');
  const [doneWhen, setDoneWhen] = useState(quest?.doneWhen ?? '');
  const [whyItMatters, setWhyItMatters] = useState(quest?.whyItMatters ?? '');
  const [why, setWhy] = useState(quest?.why ?? '');
  const [steps, setSteps] = useState<QuestStep[]>(quest?.steps ?? []);
  const [newStep, setNewStep] = useState('');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(quest?.daysOfWeek ?? []);

  const form: QuestForm = { title, kind, priority, xpReward, dueTime, notifyReminder, gcalKeyword, nextStep, doneWhen, whyItMatters, why, steps, daysOfWeek };
  /** CS-5: the stored values the form last adopted, so a field typed since then counts as dirty. */
  const synced = useRef<{ id: string; form: QuestForm } | null>(quest ? { id: quest.id, form: questForm(quest) } : null);

  // CS-5: an unrelated store update (Pin, Sensitive, outcome, sync) must not wipe typed text.
  // Clean fields adopt the stored value; dirty ones keep the draft; a different quest resets all.
  useEffect(() => {
    if (!quest) return;
    const next = questForm(quest);
    const prev = synced.current;
    synced.current = { id: quest.id, form: next };
    const adopt = <K extends keyof QuestForm>(key: K, set: (v: QuestForm[K]) => void) => {
      if (!prev || prev.id !== quest.id || JSON.stringify(form[key]) === JSON.stringify(prev.form[key])) set(next[key]);
    };
    adopt('title', setTitle);
    adopt('kind', setKind);
    adopt('priority', setPriority);
    adopt('xpReward', setXpReward);
    adopt('dueTime', setDueTime);
    adopt('notifyReminder', setNotifyReminder);
    adopt('gcalKeyword', setGcalKeyword);
    adopt('nextStep', setNextStep);
    adopt('doneWhen', setDoneWhen);
    adopt('whyItMatters', setWhyItMatters);
    adopt('why', setWhy);
    adopt('steps', setSteps);
    adopt('daysOfWeek', setDaysOfWeek);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on store changes only; reads the form as rendered.
  }, [quest]);

  if (!quest) return null;

  const doneOnLogDate = quest.completedDates.includes(logDate);
  const logOutcome = quest.completionStatus?.[logDate];
  const tomorrowIso = addDaysIso(todayIso, 1);

  const toggleDay = (d: number) => {
    setDaysOfWeek((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => a - b),
    );
  };

  const formPatch = (v: QuestForm) => ({
    title: v.title.trim() || quest.title,
    kind: v.kind,
    priority: v.priority,
    xpReward: Math.max(0, v.xpReward),
    dueTime: v.dueTime || undefined,
    notifyReminder: v.dueTime ? v.notifyReminder : false,
    gcalKeyword: v.gcalKeyword.trim() || undefined,
    nextStep: v.nextStep.trim() || undefined,
    doneWhen: v.doneWhen.trim() || undefined,
    whyItMatters: v.whyItMatters.trim() || undefined,
    why: v.why.trim() || undefined,
    steps: v.steps.length > 0 ? v.steps : undefined,
    daysOfWeek: v.daysOfWeek.length > 0 ? v.daysOfWeek : undefined,
  });

  flushRef.current = () => {
    // A step typed but not entered yet counts: Save and Close must not drop it.
    const typedStep = newStep.trim();
    const withStep = typedStep ? { ...form, steps: [...steps, { id: makeId('step'), text: typedStep, done: false }] } : form;
    const patch = changedOnly(formPatch(withStep), formPatch(questForm(quest)));
    if (Object.keys(patch).length > 0) applyOperations([{ type: 'updateQuest', questId: quest.id, patch }]);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onClose();
  };

  return (
    // Field values are not text nodes, so Hiding sensitive needs the explicit mark (CS-48).
    <form className="cs-quest-editor" onSubmit={handleSave} data-sensitive={quest.sensitive ? '' : undefined} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong style={{ color: 'var(--cs-quest-gold)', fontFamily: 'var(--cs-font-display)' }}>
          Quest
        </strong>
        <div className="cs-tier-actions">
          <button
            type="button"
            className="cs-btn cs-btn-emerald"
            aria-label={`Complete ${quest.title}`}
            onClick={() => {
              setQuestOutcome(quest.id, 'on_time', completionDate(quest, todayIso));
              onClose();
            }}
          >
            ✓ Complete
          </button>
          <button
            type="button"
            className={`cs-btn ${quest.pinned ? 'cs-btn-gold' : ''}`}
            onClick={() => applyOperations([{ type: 'togglePin', targetKind: 'quest', id: quest.id }])}
          >
            {quest.pinned ? 'Pinned' : 'Pin to sheet'}
          </button>
          <button type="button" className="cs-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      {/* CS-185: the Quest leads with its shared kind or motif art, as on the board. */}
      <img className="cs-portrait-frame cs-detail-art cs-quest-art" src={questArtwork(quest.title, QUEST_KIND_META[quest.kind].icon)} alt="" />
      <ThisIsOff item="quest" id={quest.id} name={quest.title} />

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Title</span>
        <input className="cs-input" type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Next Step</span>
        <input className="cs-input" type="text" value={nextStep} onChange={(e) => setNextStep(e.target.value)} />
      </label>

      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          className="cs-input"
          type="date"
          aria-label="Outcome date"
          value={logDate}
          onChange={(e) => setLogDate(e.target.value || todayIso)}
          style={{ fontSize: '0.8rem', padding: '0.22rem 0.45rem' }}
        />
        <button
          type="button"
          className={`cs-btn ${logOutcome === 'on_time' || (doneOnLogDate && !logOutcome) ? 'cs-btn-emerald' : 'cs-btn-gold'}`}
          onClick={() => setQuestOutcome(quest.id, 'on_time', logDate)}
        >
          On time
        </button>
        <button
          type="button"
          className={`cs-btn ${logOutcome === 'late' ? 'cs-btn-gold' : ''}`}
          onClick={() => setQuestOutcome(quest.id, 'late', logDate)}
        >
          Late
        </button>
        <button
          type="button"
          className={`cs-btn ${logOutcome === 'missed' ? 'cs-btn-danger' : ''}`}
          onClick={() => setQuestOutcome(quest.id, 'missed', logDate)}
        >
          Didn&apos;t do
        </button>
        {(doneOnLogDate || logOutcome) && (
          <button
            type="button"
            className="cs-btn"
            onClick={() => setQuestOutcome(quest.id, 'clear', logDate)}
          >
            Clear
          </button>
        )}
        <button
          type="button"
          className="cs-btn"
          onClick={() => shiftQuestOccurrence(quest.id, logDate, tomorrowIso)}
        >
          Shift +1d
        </button>
        <button
          type="button"
          className="cs-btn"
          onClick={() => shiftQuestOccurrence(quest.id, logDate, 'skip')}
        >
          Skip
        </button>
      </div>

      <QuestDueInput quest={quest} occurrenceIso={logDate} variant="field" />

      {quest.kind === 'regular' && (
        <QuestInsightsPanel
          quest={quest}
          checkInHistory={sheet.checkInHistory}
          todayIso={todayIso}
          selectedDateIso={logDate}
          onSelectDate={setLogDate}
        />
      )}

      {quest?.links?.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
          <span className="cs-muted">Links</span>
          <QuestLinks links={quest.links} />
        </div>
      ) : null}

      <div className="cs-quest-steps">
        <span className="cs-muted">Steps</span>
        {steps.map((st) => (
          <div key={st.id} className={`cs-quest-step ${st.done ? 'is-done' : ''}`}>
            <input
              type="checkbox"
              checked={st.done}
              aria-label={`Step done: ${st.text}`}
              onChange={() =>
                setSteps((prev) => prev.map((x) => (x.id === st.id ? { ...x, done: !x.done } : x)))
              }
            />
            <input
              className="cs-input"
              type="text"
              value={st.text}
              aria-label="Step text"
              onChange={(e) =>
                setSteps((prev) => prev.map((x) => (x.id === st.id ? { ...x, text: e.target.value } : x)))
              }
            />
            <button
              type="button"
              className="cs-mini-btn"
              aria-label={`Remove step ${st.text}`}
              onClick={() => setSteps((prev) => prev.filter((x) => x.id !== st.id))}
            >
              ✕
            </button>
          </div>
        ))}
        <input
          className="cs-input"
          type="text"
          value={newStep}
          placeholder="+ Add a step and press Enter"
          aria-label="New step"
          onChange={(e) => setNewStep(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const text = newStep.trim();
            if (!text) return;
            setSteps((prev) => [...prev, { id: makeId('step'), text, done: false }]);
            setNewStep('');
          }}
        />
      </div>

      <DetailPopout label="Schedule & priority" title="Schedule & priority" sensitive={quest.sensitive}>
        <div className="cs-schedule-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.4rem' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Kind</span>
            <select className="cs-select" value={kind} onChange={(e) => setKind(e.target.value as QuestKind)}>
              <option value="main">Main</option>
              <option value="side">Side</option>
              <option value="regular">Regular</option>
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Priority</span>
            <select
              className="cs-select"
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}
            >
              {[1, 2, 3, 4, 5].map((p) => (
                <option key={p} value={p}>
                  P{p}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">XP</span>
            <input
              className="cs-input"
              type="number"
              min={0}
              max={500}
              value={xpReward}
              onChange={(e) => setXpReward(Number(e.target.value))}
            />
          </label>
        </div>

        <div className="cs-schedule-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Due Time</span>
            <input className="cs-input" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">GCal Keyword</span>
            <input
              className="cs-input"
              type="text"
              value={gcalKeyword}
              onChange={(e) => setGcalKeyword(e.target.value)}
              placeholder="e.g. Dentist"
            />
          </label>
        </div>

        {dueTime ? (
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.88rem' }}>
            <input
              type="checkbox"
              checked={notifyReminder}
              onChange={(e) => setNotifyReminder(e.target.checked)}
            />
            <span>Notify on phone at due time ({dueTime})</span>
          </label>
        ) : null}

        <div>
          <div className="cs-muted" style={{ marginBottom: '0.25rem' }}>Schedule Weekdays</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem' }}>
            {WEEKDAY_SHORT.map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                className={`cs-btn ${daysOfWeek.includes(idx) ? 'cs-btn-gold' : ''}`}
                onClick={() => toggleDay(idx)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

      </DetailPopout>

      <DetailPopout label="Purpose & completion criteria" title="Purpose & completion criteria" sensitive={quest.sensitive}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
          <span className="cs-muted">Why (one line on the dashboard)</span>
          <input className="cs-input" type="text" value={why} onChange={(e) => setWhy(e.target.value)} />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
          <span className="cs-muted">Done When</span>
          <input className="cs-input" type="text" value={doneWhen} onChange={(e) => setDoneWhen(e.target.value)} />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
          <span className="cs-muted">Why It Matters</span>
          <textarea
            className="cs-textarea"
            rows={2}
            value={whyItMatters}
            onChange={(e) => setWhyItMatters(e.target.value)}
          />
        </label>
      </DetailPopout>
      {/* A regular quest's history panel already shows its total. */}
      {quest.kind !== 'regular' && quest.completedDates.length > 0 && <div className="cs-muted">Completed {quest.completedDates.length}×</div>}
      {quest.dateOverrides && Object.keys(quest.dateOverrides).length > 0 && (
        <div className="cs-muted">Changed dates: {Object.entries(quest.dateOverrides).map(([from, to]) => `${from}→${to}`).join(', ')}</div>
      )}

      <button type="submit" className="cs-btn cs-btn-gold">
        Save
      </button>
      <div className="cs-tier-actions">
        <SensitiveToggle on={!!quest.sensitive} onToggle={() => applyOperations([{ type: 'toggleSensitive', targetKind: 'quest', id: quest.id }])} />
      </div>
    </form>
  );
}

function MainQuestDetail({ onClose, flushRef }: { onClose: () => void; flushRef: FlushRef }) {
  const { sheet, applyOperations } = useSheetStore();
  const mq = sheet.mainQuest;
  const stored = {
    title: mq.title, progress: mq.progress, nextStep: mq.nextStep ?? '', doneWhen: mq.doneWhen ?? '', whyItMatters: mq.whyItMatters ?? '',
  };
  // CS-5: only typed fields are held here, so a sync refreshes the rest and never wipes typed words.
  const [typed, setTyped] = useState<Partial<typeof stored>>({});
  const form = { ...stored, ...typed };
  const { title, progress, nextStep, doneWhen, whyItMatters } = form;
  const type = (patch: Partial<typeof stored>) => setTyped((t) => ({ ...t, ...patch }));

  const formPatch = (v: typeof stored) => ({
    title: v.title.trim() || mq.title,
    progress: Math.max(0, Math.min(100, Math.round(v.progress))),
    nextStep: v.nextStep.trim() || undefined,
    doneWhen: v.doneWhen.trim() || undefined,
    whyItMatters: v.whyItMatters.trim() || undefined,
  });

  flushRef.current = () => {
    const patch = changedOnly(formPatch(form), formPatch(stored));
    if (Object.keys(patch).length > 0) applyOperations([{ type: 'updateMainQuest', patch }]);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onClose();
  };

  return (
    <form className="cs-quest-editor" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong style={{ color: 'var(--cs-quest-gold)', fontFamily: 'var(--cs-font-display)' }}>
          Main Quest
        </strong>
        <button type="button" className="cs-btn" onClick={onClose}>
          Close
        </button>
      </div>
      <img className="cs-portrait-frame cs-detail-art cs-quest-art" src={QUEST_KIND_META.main.icon} alt="" />

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Title</span>
        <input className="cs-input" type="text" value={title} onChange={(e) => type({ title: e.target.value })} required />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Progress ({progress}%)</span>
        <input
          type="range"
          min={0}
          max={100}
          value={progress}
          onChange={(e) => type({ progress: Number(e.target.value) })}
          style={{ accentColor: 'var(--cs-quest-gold)' }}
        />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Next Step</span>
        <input className="cs-input" type="text" value={nextStep} onChange={(e) => type({ nextStep: e.target.value })} />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Done When</span>
        <input className="cs-input" type="text" value={doneWhen} onChange={(e) => type({ doneWhen: e.target.value })} />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Why It Matters</span>
        <textarea
          className="cs-textarea"
          rows={2}
          value={whyItMatters}
          onChange={(e) => type({ whyItMatters: e.target.value })}
        />
      </label>

      <button type="submit" className="cs-btn cs-btn-gold">
        Save Main Quest
      </button>
    </form>
  );
}
