import { MasteryBar } from '../MasteryBar';
import { useEffect, useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import {
  BELT_TIERS,
  addDaysIso,
  getBeltProgress,
  getSkillFocusScore,
} from '../../domain/belts';
import { makeId } from '../../domain/actions';
import type { QuestKind, QuestStep } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { completionDate, remindsFor } from '../../domain/questSchedule';
import {
  ELEMENT_ART,
  ELEMENT_COLORS,
  WEEKDAY_SHORT,
  enemyCardLine,
  formatCreatureLabel,
  rankToRoman,
  resolveEnemyArt,
  resolveSkillArt,
} from '../format';
import { useEscapeClose } from '../components/useEscapeClose';
import { QuestInsightsPanel } from './QuestInsightsPanel';
import { QuestDueInput } from '../components/QuestDueInput';
import { QuestLinks } from '../components/QuestLinks';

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
        {selection.kind === 'skill' && <SkillDetail skillId={selection.id} onClose={close} />}
        {selection.kind === 'enemy' && <EnemyDetail enemyId={selection.id} onClose={close} />}
        {selection.kind === 'quest' && <QuestDetail questId={selection.id} onClose={close} flushRef={flushRef} />}
        {selection.kind === 'main' && <MainQuestDetail onClose={close} flushRef={flushRef} />}
      </div>
    </div>
  );
}

function SkillDetail({ skillId, onClose }: { skillId: string; onClose: () => void }) {
  const { sheet, adjustSkillMastery, applyOperations } = useSheetStore();
  const skill = sheet.skills.find((s) => s.id === skillId);
  if (!skill) return null;

  const prog = getBeltProgress(skill.mastery);
  const { belt } = prog;
  const counteredEnemies = skill.counterEnemyIds
    .map((id) => sheet.enemies.find((e) => e.id === id)?.name)
    .filter(Boolean);

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong style={{ color: 'var(--cs-brass)', fontFamily: 'var(--cs-font-display)' }}>
          {skill.className} · {skill.role}
        </strong>
        <div style={{ display: 'flex', gap: '0.35rem' }}>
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

      <div style={{ display: 'flex', gap: '0.8rem', alignItems: 'center' }}>
        <img
          className="cs-portrait-frame"
          src={resolveSkillArt(skill.classArtKey, belt.index)}
          alt={skill.className}
          style={{ width: 72, height: 84 }}
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{skill.name}</div>
          {skill.motto && (
            <div className="cs-muted" style={{ fontStyle: 'italic', fontSize: '0.84rem' }}>
              “{skill.motto}”
            </div>
          )}
          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.3rem' }}>
            <span
              className="cs-belt-badge"
              style={{
                background: belt.fill,
                color: belt.text,
                border: belt.trim ? `1px solid ${belt.trim}` : '1px solid rgba(0,0,0,0.35)',
              }}
            >
              {belt.roman} · {skill.mastery}%
            </span>
            <span className="cs-chip">
              Focus {Math.round(getSkillFocusScore(skill))}
            </span>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.3rem' }}>
        {BELT_TIERS.map((tier) => (
          <button
            key={tier.rank}
            type="button"
            title={`Set ${skill.className} to Rank ${tier.roman} (${tier.label} ${tier.minMastery}%)`}
            onClick={() => adjustSkillMastery(skill.id, Math.max(tier.minMastery, tier.index === 0 ? 10 : tier.minMastery))}
            style={{
              padding: 0,
              border: belt.index === tier.index ? `2px solid ${tier.trim ?? tier.fill}` : '1px solid var(--cs-border)',
              background: 'var(--cs-bg-deep)',
              overflow: 'hidden',
            }}
          >
            <img
              src={resolveSkillArt(skill.classArtKey, tier.index)}
              alt={`${skill.className} ${tier.label}`}
              style={{ width: '100%', height: 48, objectFit: 'cover', display: 'block' }}
            />
          </button>
        ))}
      </div>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
          <span>Adjust Mastery (Rank {belt.roman} · {belt.label})</span>
          <span>
            {skill.mastery}% · Importance {skill.importance}%
          </span>
        </div>
        <MasteryBar value={skill.mastery} variant="full" />
        <input
          type="range"
          min={0}
          max={100}
          value={skill.mastery}
          onChange={(e) => adjustSkillMastery(skill.id, Number(e.target.value))}
        />
      </label>

      {skill.description && <p style={{ margin: 0 }}>{skill.description}</p>}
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
    </>
  );
}

function EnemyDetail({ enemyId, onClose }: { enemyId: string; onClose: () => void }) {
  const { sheet, hitEnemy, applyOperations } = useSheetStore();
  const enemy = sheet.enemies.find((e) => e.id === enemyId);
  if (!enemy) return null;

  const counterClasses = enemy.counterSkillIds
    .map((id) => sheet.skills.find((s) => s.id === id))
    .filter(Boolean);

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong style={{ color: 'var(--cs-brass)', fontFamily: 'var(--cs-font-display)' }}>
          {formatCreatureLabel(enemy.creatureKey)}
          {enemyCardLine(enemy) === enemy.name.trim() ? ` · ${enemy.name}` : ''}
        </strong>
        <div style={{ display: 'flex', gap: '0.35rem' }}>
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

      <div style={{ display: 'flex', gap: '0.8rem', alignItems: 'center' }}>
        <img
          className="cs-portrait-frame"
          src={resolveEnemyArt(enemy.creatureKey, enemy.rank)}
          alt={enemy.name}
          style={{ width: 72, height: 84 }}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <img
              src={ELEMENT_ART[enemy.element]}
              alt={enemy.element}
              style={{ width: 20, height: 20, objectFit: 'contain' }}
            />
            <span style={{ color: ELEMENT_COLORS[enemy.element], textTransform: 'capitalize', fontWeight: 600 }}>
              {enemy.element}
            </span>
            <span className="cs-chip">Rank {rankToRoman(enemy.rank)}</span>
          </div>
          <div style={{ fontSize: '0.9rem' }}>
            HP: <strong>{enemy.hp} / 100</strong>
          </div>
          <div style={{ width: 170, height: 8, background: 'var(--cs-bg-deep)', border: '1px solid rgba(200,82,60,0.4)' }}>
            <div style={{ width: `${enemy.hp}%`, height: '100%', background: '#de6448' }} />
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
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
        Reaching 0 HP at Rank II–V drops 1 rank and refills HP to 100 once; Rank I/0 holds at I/0.
      </p>

      {enemy.desc && <p style={{ margin: 0 }}>{enemy.desc}</p>}
      {enemy.counter && (
        <div style={{ fontSize: '0.88rem', color: '#9ee2b5' }}>
          <strong>Counter Tactic:</strong> {enemy.counter}
        </div>
      )}
      {counterClasses.length > 0 && (
        <div className="cs-muted">
          Counter Skills: {counterClasses.map((s) => `${s!.className} (${s!.name})`).join(', ')}
        </div>
      )}
    </>
  );
}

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

  useEffect(() => {
    if (!quest) return;
    setTitle(quest.title);
    setKind(quest.kind);
    setPriority(quest.priority);
    setXpReward(quest.xpReward);
    setDueTime(quest.dueTime ?? '');
    setNotifyReminder(remindsFor(quest));
    setGcalKeyword(quest.gcalKeyword ?? '');
    setNextStep(quest.nextStep ?? '');
    setDoneWhen(quest.doneWhen ?? '');
    setWhyItMatters(quest.whyItMatters ?? '');
    setWhy(quest.why ?? '');
    setSteps(quest.steps ?? []);
    setDaysOfWeek(quest.daysOfWeek ?? []);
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

  const formPatch = (v: {
    title: string; kind: QuestKind; priority: 1 | 2 | 3 | 4 | 5; xpReward: number; dueTime: string;
    notifyReminder: boolean; gcalKeyword: string; nextStep: string; doneWhen: string;
    whyItMatters: string; why: string; steps: QuestStep[]; daysOfWeek: number[];
  }) => ({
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
    const patch = changedOnly(
      formPatch({ title, kind, priority, xpReward, dueTime, notifyReminder, gcalKeyword, nextStep, doneWhen, whyItMatters, why, steps, daysOfWeek }),
      formPatch({
        title: quest.title, kind: quest.kind, priority: quest.priority, xpReward: quest.xpReward,
        dueTime: quest.dueTime ?? '', notifyReminder: remindsFor(quest), gcalKeyword: quest.gcalKeyword ?? '',
        nextStep: quest.nextStep ?? '', doneWhen: quest.doneWhen ?? '', whyItMatters: quest.whyItMatters ?? '',
        why: quest.why ?? '', steps: quest.steps ?? [], daysOfWeek: quest.daysOfWeek ?? [],
      }),
    );
    if (Object.keys(patch).length > 0) applyOperations([{ type: 'updateQuest', questId: quest.id, patch }]);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onClose();
  };

  return (
    <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong style={{ color: 'var(--cs-quest-gold)', fontFamily: 'var(--cs-font-display)' }}>
          Quest Details
        </strong>
        <div style={{ display: 'flex', gap: '0.35rem' }}>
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

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Title</span>
        <input className="cs-input" type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.4rem' }}>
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

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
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
            placeholder="e.g. Sparring"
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

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Next Step</span>
        <input className="cs-input" type="text" value={nextStep} onChange={(e) => setNextStep(e.target.value)} />
      </label>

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

      <div className="cs-muted" style={{ fontSize: '0.8rem' }}>
        Completed {quest.completedDates.length}×
        {quest.dateOverrides && Object.keys(quest.dateOverrides).length > 0
          ? ` · Overrides: ${Object.entries(quest.dateOverrides).map(([k, v]) => `${k}→${v}`).join(', ')}`
          : ''}
      </div>

      <button type="submit" className="cs-btn cs-btn-gold">
        Save Quest Changes
      </button>
    </form>
  );
}

function MainQuestDetail({ onClose, flushRef }: { onClose: () => void; flushRef: FlushRef }) {
  const { sheet, applyOperations } = useSheetStore();
  const mq = sheet.mainQuest;
  const [title, setTitle] = useState(mq.title);
  const [progress, setProgress] = useState(mq.progress);
  const [nextStep, setNextStep] = useState(mq.nextStep ?? '');
  const [doneWhen, setDoneWhen] = useState(mq.doneWhen ?? '');
  const [whyItMatters, setWhyItMatters] = useState(mq.whyItMatters ?? '');

  useEffect(() => {
    setTitle(mq.title);
    setProgress(mq.progress);
    setNextStep(mq.nextStep ?? '');
    setDoneWhen(mq.doneWhen ?? '');
    setWhyItMatters(mq.whyItMatters ?? '');
  }, [mq]);

  const formPatch = (v: { title: string; progress: number; nextStep: string; doneWhen: string; whyItMatters: string }) => ({
    title: v.title.trim() || mq.title,
    progress: Math.max(0, Math.min(100, Math.round(v.progress))),
    nextStep: v.nextStep.trim() || undefined,
    doneWhen: v.doneWhen.trim() || undefined,
    whyItMatters: v.whyItMatters.trim() || undefined,
  });

  flushRef.current = () => {
    const patch = changedOnly(
      formPatch({ title, progress, nextStep, doneWhen, whyItMatters }),
      formPatch({ title: mq.title, progress: mq.progress, nextStep: mq.nextStep ?? '', doneWhen: mq.doneWhen ?? '', whyItMatters: mq.whyItMatters ?? '' }),
    );
    if (Object.keys(patch).length > 0) applyOperations([{ type: 'updateMainQuest', patch }]);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onClose();
  };

  return (
    <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong style={{ color: 'var(--cs-quest-gold)', fontFamily: 'var(--cs-font-display)' }}>
          Main Quest
        </strong>
        <button type="button" className="cs-btn" onClick={onClose}>
          Close
        </button>
      </div>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Title</span>
        <input className="cs-input" type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Progress ({progress}%)</span>
        <input
          type="range"
          min={0}
          max={100}
          value={progress}
          onChange={(e) => setProgress(Number(e.target.value))}
          style={{ accentColor: 'var(--cs-quest-gold)' }}
        />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
        <span className="cs-muted">Next Step</span>
        <input className="cs-input" type="text" value={nextStep} onChange={(e) => setNextStep(e.target.value)} />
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

      <button type="submit" className="cs-btn cs-btn-gold">
        Save Main Quest
      </button>
    </form>
  );
}
