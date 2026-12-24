import { textSize } from '../textSize';
import { useCatalogueView } from '../../state/useCatalogueView';
import { useMemo, useState } from 'react';
import {
  getBeltProgress,
  getScheduledQuestsForDate,
  sortEnemiesByThreatPriority,
  sortSkillsByFocusPriority,
} from '../../domain/belts';
import type { Quest, QuestKind } from '../../domain/types';
import { PAINTED_ART } from '../../assets/artManifest';
import { ClassCard } from '../components/ClassCard';
import { useSheetStore } from '../../state/useSheetStore';
import { makeId, newEnemyOperation } from '../../domain/actions';
import { CORE_CLASSES } from '../../domain/catalogue';
import { CORE_BESTIARY } from '../../domain/bestiary';
import { completionDate, isQuestDone, uncompletionDate } from '../../domain/questSchedule';
import '../workbench/questRowLayout.css';
import { questArtwork } from '../questArtwork';
import { dayGone, getDueCountdown } from '../workbench/QuestBoard';
import { useNow } from '../mobile/useQuestLists';
import { QuestDueInput } from '../components/QuestDueInput';
import { useEscapeClose } from '../components/useEscapeClose';
import {
  enemyArtKey,
  ELEMENT_COLORS,
  QUEST_KIND_META,
  SECTION_EMBLEMS,
  enemyCardLine,
  formatCreatureLabel,
  formatWeekdays,
  rankToRoman,
  resolveEnemyArt,
  resolveSkillArt,
  enemyLabel,
} from '../format';
import { AlliesView } from './AlliesView';
import { CountersMapView } from './CountersMapView';
import { InventoryView } from './InventoryView';
import { QuadrantChart, type QuadrantPoint } from './QuadrantChart';
import { StatsView } from './StatsView';
import { StoryView } from './StoryView';
import { ROLE_GLOSS } from '../../domain/roles';
import type { RoleId } from '../../domain/types';

export type DomainViewKind =
  | 'skills'
  | 'enemies'
  | 'quests'
  | 'counters'
  | 'allies'
  | 'inventory'
  | 'story'
  | 'stats'
  | null;

interface DomainViewModalProps {
  domain: DomainViewKind;
  onClose: () => void;
  onSelectSkill: (id: string) => void;
  onSelectEnemy: (id: string) => void;
  onSelectQuest: (id: string) => void;
  onOpenDomain?: (domain: Exclude<DomainViewKind, null>) => void;
}

const DOMAIN_META: Record<
  Exclude<DomainViewKind, null>,
  { title: string; color: string; emblem: string; bang?: boolean }
> = {
  skills: {
    title: 'Skills',
    color: '#c99dff',
    emblem: SECTION_EMBLEMS.skills,
  },
  enemies: {
    title: 'Enemies',
    color: '#e86b54',
    emblem: SECTION_EMBLEMS.enemies,
  },
  quests: {
    title: 'Quests',
    color: 'var(--cs-quest-gold)',
    emblem: SECTION_EMBLEMS.quests,
    bang: true,
  },
  counters: {
    title: 'Counters',
    color: '#e08e5a',
    emblem: PAINTED_ART.counters,
  },
  allies: {
    title: 'Allies',
    color: '#7ee39f',
    emblem: PAINTED_ART.fox,
  },
  inventory: {
    title: 'Inventory',
    color: 'var(--cs-brass)',
    emblem: PAINTED_ART.inventorySatchel,
  },
  story: {
    title: 'Story',
    color: '#9ecae8',
    emblem: PAINTED_ART.library,
  },
  stats: {
    title: 'Stats',
    color: 'var(--cs-quest-gold)',
    emblem: SECTION_EMBLEMS.stats,
  },
};

export function DomainViewModal({
  domain,
  onClose,
  onSelectSkill,
  onSelectEnemy,
  onSelectQuest,
  onOpenDomain,
}: DomainViewModalProps) {
  useEscapeClose(Boolean(domain), onClose);

  if (!domain) return null;
  const meta = DOMAIN_META[domain];

  return (
    <div
      className="cs-backdrop is-center cs-backdrop-fullscreen"
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      onClick={onClose}
    >
      <div className="cs-fullscreen-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cs-fullscreen-head">
          <div>
            <h2
              style={{
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                fontFamily: 'var(--cs-font-display)',
                fontSize: '1.25rem',
                letterSpacing: '0.07em',
                textTransform: 'uppercase',
                color: meta.color,
              }}
            >
              {meta.bang ? (
                <span className="cs-quests-bang" aria-hidden="true">!</span>
              ) : (
                <img className="cs-section-emblem" src={meta.emblem} alt="" />
              )}
              <span>{meta.title}</span>
            </h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
            {(domain === 'skills' || domain === 'enemies') && onOpenDomain && (
              <>
                {/* CS-244: phones reach Skills only from here (their Skills tab has no Add). */}
                <button
                  type="button"
                  className="cs-btn"
                  onClick={() => onOpenDomain(domain === 'skills' ? 'enemies' : 'skills')}
                >
                  {domain === 'skills' ? 'Enemies' : 'Skills'}
                </button>
                <button
                  type="button"
                  className="cs-btn"
                  onClick={() => onOpenDomain('counters')}
                >
                  Counters
                </button>
              </>
            )}
            <button type="button" className="cs-btn" onClick={onClose}>
              Close<span className="csm-esc"> (Esc)</span>
            </button>
          </div>
        </div>

        {domain === 'skills' && <SkillsDomainBody onSelectSkill={onSelectSkill} />}
        {domain === 'enemies' && <EnemiesDomainBody onSelectEnemy={onSelectEnemy} />}
        {domain === 'quests' && <QuestsDomainBody onSelectQuest={onSelectQuest} />}
        {domain === 'counters' && (
          <CountersMapView onSelectSkill={onSelectSkill} onSelectEnemy={onSelectEnemy} />
        )}
        {domain === 'allies' && <AlliesView />}
        {domain === 'inventory' && <InventoryView />}
        {domain === 'story' && <StoryView />}
        {domain === 'stats' && <StatsView />}
      </div>
    </div>
  );
}

/** Relative display-normalisation so clustered sheets fill the quadrant cleanly while keeping true axis labels. */
function computeDisplayBounds(values: readonly number[], pad = 8): { min: number; max: number } {
  if (values.length === 0) return { min: 0, max: 100 };
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  if (rawMax - rawMin < 12) {
    const mid = (rawMin + rawMax) / 2;
    return {
      min: Math.max(0, Math.floor(mid - 15)),
      max: Math.min(100, Math.ceil(mid + 15)),
    };
  }
  return {
    min: Math.max(0, Math.floor(rawMin - pad)),
    max: Math.min(100, Math.ceil(rawMax + pad)),
  };
}

function normalizeToPct(val: number, bounds: { min: number; max: number }): number {
  const span = Math.max(1, bounds.max - bounds.min);
  return ((val - bounds.min) / span) * 100;
}

/** Skills group by role in the same order as the Counters Map. */
const ROLE_ORDER: readonly RoleId[] = ['Lead', 'DPS', 'Tank', 'Support'];

const ROLE_ICON: Record<string, string> = { Lead: PAINTED_ART.roleLead, DPS: PAINTED_ART.roleDPS, Tank: PAINTED_ART.roleTank, Support: PAINTED_ART.roleSupport };

const SKILL_QUAD_LABELS = ['Focus Now', 'Core Strengths', 'Developing', 'Solid Reserve'] as const;
const ENEMY_QUAD_LABELS = ['Recovering Watch', 'Prime Targets', 'Quiet Patterns', 'Standing Pressures'] as const;

type RosterSort = 'default' | 'level' | 'priority';

/** CS-54: display-only sort over the default order. Ties keep the default order (Array sort is stable); nothing is saved. */
function SortToggles({ value, onChange, levelLabel, priorityLabel }: { value: RosterSort; onChange: (v: RosterSort) => void; levelLabel: string; priorityLabel: string }) {
  const toggle = (v: RosterSort, label: string) => (
    <button type="button" className={`cs-btn ${value === v ? 'cs-btn-active' : ''}`} aria-pressed={value === v} onClick={() => onChange(value === v ? 'default' : v)}>
      {label}
    </button>
  );
  return (
    <div className="cs-sort-toggles" role="group" aria-label="Sort cards">
      <span>Sort</span>
      {toggle('level', levelLabel)}
      {toggle('priority', priorityLabel)}
    </div>
  );
}

function SkillsDomainBody({ onSelectSkill }: { onSelectSkill: (id: string) => void }) {
  const { sheet } = useCatalogueView();
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<RosterSort>('default');
  const sorted = useMemo(() => sortSkillsByFocusPriority(sheet.skills), [sheet.skills]);
  const filtered = roleFilter === 'ALL' ? sorted : sorted.filter((s) => s.role === roleFilter);
  const shown = useMemo(
    () =>
      sortBy === 'level'
        ? [...filtered].sort((a, b) => a.mastery - b.mastery)
        : sortBy === 'priority'
          ? [...filtered].sort((a, b) => a.importance - b.importance)
          : filtered,
    [filtered, sortBy],
  );
  const xBounds = useMemo(
    () => computeDisplayBounds(filtered.map((s) => s.mastery)),
    [filtered],
  );
  const yBounds = useMemo(
    () => computeDisplayBounds(filtered.map((s) => s.importance)),
    [filtered],
  );
  const points = useMemo<QuadrantPoint[]>(
    () =>
      filtered.map((skill) => ({
        id: skill.id,
        name: skillLabel(skill),
        scores: `Mastery ${skill.mastery}% · Importance ${skill.importance}%`,
        art: resolveSkillArt(skill.classArtKey, getBeltProgress(skill.mastery).belt.index),
        ring: getBeltProgress(skill.mastery).belt.trim ?? getBeltProgress(skill.mastery).belt.fill,
        x: normalizeToPct(skill.mastery, xBounds),
        y: normalizeToPct(skill.importance, yBounds),
      })),
    [filtered, xBounds, yBounds],
  );

  return (
    <>
      <AddSkillControl />
      <div className="cs-fullscreen-toolbar">
        <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
          {['ALL', 'Lead', 'DPS', 'Tank', 'Support'].map((r) => (
            <button
              key={r}
              type="button"
              className={`cs-btn ${roleFilter === r ? 'cs-btn-active' : ''}`}
              title={r === 'ALL' ? undefined : ROLE_GLOSS[r as RoleId]}
              onClick={() => setRoleFilter(r)}
            >
              {r === 'ALL' ? `All (${sorted.length})` : r}
            </button>
          ))}
        </div>
        <SortToggles value={sortBy} onChange={setSortBy} levelLabel="Mastery: low to high" priorityLabel="Importance: low to high" />
      </div>

      {ROLE_ORDER.map((role) => {
        const group = shown.filter((s) => s.role === role);
        if (!group.length) return null;
        return (
          <section key={role} className="cs-role-group" aria-label={`${role} classes`}>
            <h3 className="cs-role-group-head">
              {ROLE_ICON[role] ? <img src={ROLE_ICON[role]} alt="" /> : null}
              <span>{role}</span>
              <span className="cs-muted">({group.length})</span>
            </h3>
            <p className="cs-muted cs-role-group-gloss">{ROLE_GLOSS[role]}</p>
            <div className="cs-class-grid">
              {group.map((skill) => {
                const { belt, pctInTier } = getBeltProgress(skill.mastery);
                return (
                  <ClassCard
                    key={skill.id}
                    art={resolveSkillArt(skill.classArtKey, belt.index)}
                    title={skill.classArtKey ? skill.className : skill.name || 'Custom'}
                    subtitle={skill.classArtKey ? skill.name : undefined}
                    accent={belt.trim ?? belt.fill}
                    rank={{ tier: belt.index + 1, within: pctInTier, label: `Rank ${belt.roman} of V` }}
                    corner={ROLE_ICON[skill.role] ? <img src={ROLE_ICON[skill.role]} alt={skill.role} title={skill.role} /> : null}
                    badge={
                      <span className="cs-belt-badge" style={{ background: belt.fill, color: belt.text, border: belt.trim ? `1px solid ${belt.trim}` : '1px solid rgba(0,0,0,0.35)' }}>
                        {belt.roman} · {skill.mastery}%
                      </span>
                    }
                    onClick={() => onSelectSkill(skill.id)}
                  />
                );
              })}
            </div>
          </section>
        );
      })}

      <QuadrantChart
        label="Skills quadrant"
        points={points}
        xLabelLow={`${xBounds.min}% Mastery`}
        xLabelHigh={`${xBounds.max}% Mastery`}
        yLabelLow={`${yBounds.min}% Imp`}
        yLabelHigh={`${yBounds.max}% Imp`}
        quadLabels={SKILL_QUAD_LABELS}
        accent="#c99dff"
        onOpen={onSelectSkill}
      />
    </>
  );
}

/** CS-244: a custom Skill has no class, so it is labelled by the name the player gave it. */
function skillLabel(skill: { classArtKey: string; className: string; name: string }): string {
  return skill.classArtKey ? skill.className : skill.name;
}

const CUSTOM_SKILL = '';

/**
 * CS-244: + Add Skill mirrors CS-169 + Add Enemy: a core class or one from scratch.
 * The id is fixed before Add, so the saved op and its replay build the same row; one Undo step.
 */
export function AddSkillControl() {
  const { applyOperations } = useSheetStore();
  const [open, setOpen] = useState(false);
  const [classArtKey, setClassArtKey] = useState(CUSTOM_SKILL);
  const [name, setName] = useState('');
  const stock = classArtKey ? CORE_CLASSES.find((c) => c.classArtKey === classArtKey) : undefined;
  const finalName = name.trim() || stock?.name || '';

  const reset = () => {
    setOpen(false);
    setClassArtKey(CUSTOM_SKILL);
    setName('');
  };

  if (!open) {
    return (
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.6rem' }}>
        <button type="button" className="cs-btn cs-btn-gold" onClick={() => setOpen(true)}>
          + Add Skill
        </button>
      </div>
    );
  }

  return (
    <form
      className="cs-diff-preview"
      aria-label="Add Skill"
      style={{ marginBottom: '0.8rem' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!finalName) return;
        applyOperations([{
          type: 'addSkill',
          skill: { id: makeId('skill'), ...(stock ? { classArtKey: stock.classArtKey } : {}), name: finalName },
        }]);
        reset();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          reset();
        }
      }}
    >
      <label style={{ display: 'grid', gap: '0.2rem' }}>
        <span>Class</span>
        <select value={classArtKey} onChange={(e) => setClassArtKey(e.target.value)}>
          <option value={CUSTOM_SKILL}>Custom (from scratch)</option>
          {CORE_CLASSES.map((c) => (
            <option key={c.classArtKey} value={c.classArtKey}>
              {c.className} · {c.name}
            </option>
          ))}
        </select>
      </label>
      {stock ? <p className="cs-muted" style={{ margin: 0, fontSize: textSize('0.84rem') }}>{stock.description}</p> : null}
      <label style={{ display: 'grid', gap: '0.2rem' }}>
        <span>Skill name</span>
        <input value={name} placeholder={stock?.name ?? 'Name your skill'} onChange={(e) => setName(e.target.value)} />
      </label>
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
        <button type="submit" className="cs-btn cs-btn-gold" disabled={!finalName}>
          Add
        </button>
        <button type="button" className="cs-btn" onClick={reset}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const CUSTOM_ENEMY = '';

/**
 * CS-169: + Add Enemy offers the core bestiary or one from scratch (the CS-186 custom entry point).
 * Nothing is saved until Add; the save is one Undo step.
 */
export function AddEnemyControl() {
  const { applyOperations } = useSheetStore();
  const [open, setOpen] = useState(false);
  const [creatureKey, setCreatureKey] = useState(CUSTOM_ENEMY);
  const [name, setName] = useState('');
  const stock = creatureKey ? CORE_BESTIARY.find((e) => e.creatureKey === creatureKey) : undefined;
  const finalName = name.trim() || stock?.name || '';

  const reset = () => {
    setOpen(false);
    setCreatureKey(CUSTOM_ENEMY);
    setName('');
  };

  if (!open) {
    return (
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.6rem' }}>
        <button type="button" className="cs-btn cs-btn-gold" onClick={() => setOpen(true)}>
          + Add Enemy
        </button>
      </div>
    );
  }

  return (
    <form
      className="cs-diff-preview"
      aria-label="Add Enemy"
      style={{ marginBottom: '0.8rem' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!finalName) return;
        applyOperations([newEnemyOperation({ ...(stock ? { creatureKey: stock.creatureKey } : {}), name: finalName })]);
        reset();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          reset();
        }
      }}
    >
      <label style={{ display: 'grid', gap: '0.2rem' }}>
        <span>Creature</span>
        <select value={creatureKey} onChange={(e) => setCreatureKey(e.target.value)}>
          <option value={CUSTOM_ENEMY}>Custom (from scratch)</option>
          {CORE_BESTIARY.map((e) => (
            <option key={e.creatureKey} value={e.creatureKey}>
              {formatCreatureLabel(e.creatureKey)} · {e.name}
            </option>
          ))}
        </select>
      </label>
      {stock ? <p className="cs-muted" style={{ margin: 0, fontSize: textSize('0.84rem') }}>{stock.desc}</p> : null}
      <label style={{ display: 'grid', gap: '0.2rem' }}>
        <span>Enemy name</span>
        <input value={name} placeholder={stock?.name ?? 'Name your enemy'} onChange={(e) => setName(e.target.value)} />
      </label>
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
        <button type="submit" className="cs-btn cs-btn-gold" disabled={!finalName}>
          Add
        </button>
        <button type="button" className="cs-btn" onClick={reset}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EnemiesDomainBody({ onSelectEnemy }: { onSelectEnemy: (id: string) => void }) {
  const { sheet } = useCatalogueView();
  const [sortBy, setSortBy] = useState<RosterSort>('default');
  const sorted = useMemo(() => sortEnemiesByThreatPriority(sheet.enemies), [sheet.enemies]);
  const shown = useMemo(
    () =>
      sortBy === 'level'
        ? [...sorted].sort((a, b) => a.rank - b.rank)
        : sortBy === 'priority'
          ? [...sorted].sort((a, b) => a.priority - b.priority)
          : sorted,
    [sorted, sortBy],
  );
  const points = useMemo<QuadrantPoint[]>(
    () =>
      sorted.map((en) => ({
        id: en.id,
        name: en.name.length > 24 ? `${en.name.slice(0, 22)}…` : en.name,
        scores: `${en.hp}/100 HP · Priority ${en.priority} · Rank ${rankToRoman(en.rank)}`,
        art: resolveEnemyArt(enemyArtKey(en), en.rank),
        ring: ELEMENT_COLORS[en.element],
        x: en.hp,
        y: Math.min(100, Math.max(10, en.priority * 16 + en.rank * 4)),
      })),
    [sorted],
  );

  return (
    <>
      <AddEnemyControl />
      <div className="cs-fullscreen-toolbar">
        <SortToggles value={sortBy} onChange={setSortBy} levelLabel="Rank: low to high" priorityLabel="Priority: low to high" />
      </div>
      <div className="cs-class-grid">
        {shown.map((enemy) => {
          const elColor = ELEMENT_COLORS[enemy.element];
          return (
            <ClassCard
              key={enemy.id}
              art={resolveEnemyArt(enemyArtKey(enemy), enemy.rank)}
              title={enemyLabel(enemy)}
              subtitle={enemyCardLine(enemy)}
              accent={elColor}
              rank={{ tier: enemy.rank, label: `Rank ${rankToRoman(enemy.rank)} of V` }}
              badge={
                <span className="cs-chip" style={{ borderColor: elColor, color: elColor, fontWeight: 700, whiteSpace: 'nowrap', background: 'rgba(12,8,5,.75)' }}>
                  {rankToRoman(enemy.rank)} · {enemy.hp} HP
                </span>
              }
              onClick={() => onSelectEnemy(enemy.id)}
            />
          );
        })}
      </div>

      <QuadrantChart
        label="Enemies quadrant"
        points={points}
        xLabelLow="0 HP (Contained)"
        xLabelHigh="100 HP (Active)"
        yLabelLow="Lower Priority"
        yLabelHigh="Highest Threat"
        quadLabels={ENEMY_QUAD_LABELS}
        accent="#e86b54"
        onOpen={onSelectEnemy}
      />
    </>
  );
}

function QuestsDomainBody({ onSelectQuest }: { onSelectQuest: (id: string) => void }) {
  const now = useNow();
  const { sheet, todayIso, setQuestOutcome } = useSheetStore();
  const [kindFilter, setKindFilter] = useState<'all' | QuestKind>('all');

  const todayQuests = useMemo(
    () => getScheduledQuestsForDate(sheet.quests, todayIso, sheet.calendarEvents, 'priority'),
    [sheet.quests, todayIso, sheet.calendarEvents],
  );
  const todayMap = useMemo(() => new Map(todayQuests.map((q) => [q.id, q])), [todayQuests]);

  const allQuests = useMemo(() => {
    const base = kindFilter === 'all' ? sheet.quests : sheet.quests.filter((q) => q.kind === kindFilter);
    // Done one-offs sink to the bottom, so the list leads with what is still open, in priority order.
    const done = (q: Quest) => (isQuestDone(q, todayIso) ? 1 : 0);
    const due = (q: Quest) => q.nextDue ?? q.dueDate ?? '9999-99-99';
    return [...base].sort(
      (a, b) => done(a) - done(b) || a.priority - b.priority || due(a).localeCompare(due(b)) || a.title.localeCompare(b.title),
    );
  }, [sheet.quests, kindFilter, todayIso]);

  // No quadrant here (most quests sit at 0% progress, so it piled up);
  // the pop-out is one priority-ordered list, grouped P1..P5 with done quests last.
  const groups = useMemo(() => {
    const out: { key: string; label: string; quests: Quest[] }[] = [];
    for (const quest of allQuests) {
      const key = isQuestDone(quest, todayIso) ? 'done' : `p${quest.priority}`;
      const label = key === 'done' ? 'Done' : `P${quest.priority}`;
      const last = out[out.length - 1];
      if (last?.key === key) last.quests.push(quest);
      else out.push({ key, label, quests: [quest] });
    }
    return out;
  }, [allQuests, todayIso]);

  return (
    <>
      <div className="cs-fullscreen-toolbar">
        <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
          {(['all', 'main', 'side', 'regular'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`cs-btn ${kindFilter === k ? 'cs-btn-gold' : ''}`}
              onClick={() => setKindFilter(k)}
              style={{ textTransform: 'capitalize' }}
            >
              {k === 'all' ? `All (${sheet.quests.length})` : k}
            </button>
          ))}
        </div>
      </div>

      {groups.map((group) => (
      <section key={group.key} className="cs-quest-group" aria-label={`${group.label} quests`}>
        <h3 className={`cs-quest-group-head is-${group.key}`}>
          {group.label} <span>{group.quests.length}</span>
        </h3>
      <div className="cs-quest-list">
        {group.quests.map((quest) => {
          const doneToday = isQuestDone(quest, todayIso);
          const tickDate = doneToday ? uncompletionDate(quest, todayIso) : completionDate(quest, todayIso);
          const sched = todayMap.get(quest.id);
          const dueTime = sched?.effectiveDueTime ?? quest.dueTime;
          const countdown = getDueCountdown(dueTime, now, Boolean(sched) && !doneToday && !dayGone(quest, todayIso));
          const kindMeta = QUEST_KIND_META[quest.kind];
          return (
            <div key={quest.id} className={`cs-quest-row cs-quest-prio-${quest.priority} ${doneToday ? 'is-done' : ''}`}>
              <button
                type="button"
                className={`cs-quest-icon-btn is-${quest.kind} ${doneToday ? 'is-done' : ''}`}
                onClick={() => setQuestOutcome(quest.id, doneToday ? 'clear' : 'on_time', tickDate)}
                aria-label={doneToday ? `Unmark ${quest.title}` : `Complete ${quest.title}`}
              >
                <img src={questArtwork(quest.title, kindMeta.icon)} alt="" />
                {doneToday && <span className="cs-quest-status-badge is-done" aria-hidden="true">✓</span>}
              </button>

              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="cs-quest-title-btn"
                    onClick={() => onSelectQuest(quest.id)}
                  >
                    {quest.title}
                  </button>
                  {quest.xpReward > 0 && <span className="cs-xp-pill">+{quest.xpReward} XP</span>}
                </div>
                <div className="cs-quest-meta">
                  <QuestDueInput quest={quest} occurrenceIso={sched ? todayIso : undefined} />
                  {countdown?.urgent || countdown?.overdue ? (
                    <span className={`cs-quest-countdown ${countdown.overdue ? 'is-overdue' : 'is-urgent'}`} title={`Due ${dueTime}`}>
                      {countdown.label}
                    </span>
                  ) : dueTime ? <span className="cs-chip">Due {dueTime}</span> : null}
                  {quest.daysOfWeek && quest.daysOfWeek.length > 0 && (
                    <span className="cs-chip">{formatWeekdays(quest.daysOfWeek)}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      </section>
      ))}
    </>
  );
}
