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
import { getDueCountdown } from '../workbench/QuestBoard';
import { useNow } from '../mobile/useQuestLists';
import { QuestDueInput } from '../components/QuestDueInput';
import { useEscapeClose } from '../components/useEscapeClose';
import {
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
  { title: string; subtitle: string; color: string; emblem: string; bang?: boolean }
> = {
  skills: {
    title: 'Skills',
    subtitle: '',
    color: '#c99dff',
    emblem: SECTION_EMBLEMS.skills,
  },
  enemies: {
    title: 'Enemies',
    subtitle: '',
    color: '#e86b54',
    emblem: SECTION_EMBLEMS.enemies,
  },
  quests: {
    title: 'Quests · Quest Board',
    subtitle: 'Every quest in priority order: tick it off or change its date right here',
    color: 'var(--cs-quest-gold)',
    emblem: SECTION_EMBLEMS.quests,
    bang: true,
  },
  counters: {
    title: 'Counters Map · Matchups',
    subtitle: 'Bipartite skill-to-enemy counter links — trace which skills disarm which pressures',
    color: '#e08e5a',
    emblem: PAINTED_ART.counters,
  },
  allies: {
    title: 'Allies',
    subtitle: 'Companions, trusted people, and keepsakes in your corner',
    color: '#7ee39f',
    emblem: PAINTED_ART.fox,
  },
  inventory: {
    title: 'Inventory',
    subtitle: '',
    color: 'var(--cs-brass)',
    emblem: PAINTED_ART.inventorySatchel,
  },
  story: {
    title: 'Story · Journal, Timeline & Activity',
    subtitle: 'Reading rail, life periods & milestones, and unified cross-domain feed',
    color: '#9ecae8',
    emblem: PAINTED_ART.library,
  },
  stats: {
    title: 'Stats · Progress, Words, Patterns & Balance',
    subtitle: 'Multi-window averages, cross-harness writing output, correlations & sheet balance',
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
            {meta.subtitle ? (
              <p className="cs-muted" style={{ margin: '0.15rem 0 0', fontSize: '0.84rem' }}>
                {meta.subtitle}
              </p>
            ) : null}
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
                  Counters Map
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

// Shared Quadrant layout geometry: bigger nodes and type so a quadrant reads at a glance.
const Q_W = 980;
const Q_H = 560;
const Q_PAD_L = 120;
const Q_PAD_R = 40;
const Q_PAD_T = 40;
const Q_PAD_B = 56;
const Q_INNER_W = Q_W - Q_PAD_L - Q_PAD_R;
const Q_INNER_H = Q_H - Q_PAD_T - Q_PAD_B;

function qX(pct: number): number {
  const clamped = Math.max(0, Math.min(100, pct));
  return Q_PAD_L + (clamped / 100) * Q_INNER_W;
}

function qY(pct: number): number {
  const clamped = Math.max(0, Math.min(100, pct));
  return Q_PAD_T + Q_INNER_H - (clamped / 100) * Q_INNER_H;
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

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface SpreadOptions<T> {
  /** Node label drawn under the marker; its width is reserved so names never overlap. */
  getLabel?: (item: T) => string;
  /** Corner quadrant titles reserved as obstacles (e.g. `Focus Now`). */
  quadLabels?: readonly [string, string, string, string];
  nodeR?: number;
  labelOffset?: number;
}

/** Portrait node radius and the gap to its name label, in viewBox units. */
const NODE_R = 27;
const LABEL_DY = 42;
const LABEL_CHAR_W = 8.6; // ~14px semibold serif, rounded up so wide glyphs never collide
const CORNER_CHAR_W = 9.6; // 16px bold serif

function boxOverlap(a: Box, b: Box): number {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Reserved boxes for the four corner quadrant titles, matching QuadrantFrame's text positions. */
export function cornerLabelBoxes(quadLabels: readonly [string, string, string, string]): Box[] {
  const w = (t: string) => t.length * CORNER_CHAR_W + 22;
  const left = Q_PAD_L;
  const right = Q_PAD_L + Q_INNER_W;
  const top = Q_PAD_T;
  const bottom = Q_PAD_T + Q_INNER_H;
  return [
    { x1: left, y1: top, x2: left + w(quadLabels[0]), y2: top + 34 },
    { x1: right - w(quadLabels[1]), y1: top, x2: right, y2: top + 34 },
    { x1: left, y1: bottom - 34, x2: left + w(quadLabels[2]), y2: bottom },
    { x1: right - w(quadLabels[3]), y1: bottom - 34, x2: right, y2: bottom },
  ];
}

/**
 * Deterministic label-aware placement: each node reserves its marker plus its name label,
 * and corner quadrant titles are obstacles. Nodes spiral out from their true position to
 * the nearest free spot; if none is free, the least-overlapping candidate wins.
 */
export function spreadCollidingCoords<T>(
  items: readonly T[],
  getRaw: (item: T, idx: number) => { x: number; y: number },
  opts: SpreadOptions<T> = {},
): { item: T; cx: number; cy: number }[] {
  const nodeR = opts.nodeR ?? NODE_R;
  const labelOffset = opts.labelOffset ?? LABEL_DY;
  const obstacles: Box[] = opts.quadLabels ? cornerLabelBoxes(opts.quadLabels) : [];
  const placed: { item: T; cx: number; cy: number; box: Box }[] = [];
  const minX = Q_PAD_L + 6;
  const maxX = Q_PAD_L + Q_INNER_W - 6;
  const minY = Q_PAD_T + nodeR + 2;
  const maxY = Q_PAD_T + Q_INNER_H - labelOffset - 4;

  items.forEach((item, idx) => {
    const raw = getRaw(item, idx);
    const label = opts.getLabel?.(item) ?? '';
    const halfW = Math.max(nodeR, (label.length * LABEL_CHAR_W) / 2 + 3);
    const clampX = (x: number) => Math.max(minX + halfW, Math.min(maxX - halfW, x));
    const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
    const boxAt = (cx: number, cy: number): Box => ({
      x1: cx - halfW,
      y1: cy - nodeR,
      x2: cx + halfW,
      y2: cy + (label ? labelOffset + 4 : nodeR),
    });

    let best = { cx: clampX(raw.x), cy: clampY(raw.y), cost: Number.POSITIVE_INFINITY };
    for (let step = 0; step < 480; step += 1) {
      const angle = step * 2.39996; // golden-angle spiral
      const radius = step === 0 ? 0 : 6 + Math.sqrt(step) * 13;
      const cx = clampX(raw.x + Math.cos(angle) * radius);
      const cy = clampY(raw.y + Math.sin(angle) * radius);
      const box = boxAt(cx, cy);
      let cost = 0;
      for (const o of obstacles) cost += boxOverlap(box, o);
      for (const p of placed) cost += boxOverlap(box, p.box);
      if (cost < best.cost) best = { cx, cy, cost };
      if (cost === 0) break;
    }
    placed.push({ item, cx: best.cx, cy: best.cy, box: boxAt(best.cx, best.cy) });
  });
  return placed.map(({ item, cx, cy }) => ({ item, cx, cy }));
}

const ROLE_ICON: Record<string, string> = { Lead: PAINTED_ART.roleLead, DPS: PAINTED_ART.roleDPS, Tank: PAINTED_ART.roleTank, Support: PAINTED_ART.roleSupport };

const SKILL_QUAD_LABELS = ['Focus Now', 'Core Strengths', 'Developing', 'Solid Reserve'] as const;
const ENEMY_QUAD_LABELS = ['Recovering Watch', 'Prime Targets', 'Quiet Patterns', 'Standing Pressures'] as const;

function QuadrantFrame({
  xLabelLow,
  xLabelHigh,
  yLabelLow,
  yLabelHigh,
  quadLabels,
  accent,
  children,
}: {
  xLabelLow: string;
  xLabelHigh: string;
  yLabelLow: string;
  yLabelHigh: string;
  quadLabels: readonly [string, string, string, string];
  accent: string;
  children: React.ReactNode;
}) {
  const midX = qX(50);
  const midY = qY(50);

  return (
    <div className="cs-quadrant-wrap">
      <svg
        className="cs-quadrant-svg"
        viewBox={`0 0 ${Q_W} ${Q_H}`}
        role="img"
        aria-label="Domain Quadrant"
      >
        {/* Quadrant background tints */}
        <rect
          x={Q_PAD_L}
          y={Q_PAD_T}
          width={Q_INNER_W / 2}
          height={Q_INNER_H / 2}
          fill={accent}
          fillOpacity={0.07}
        />
        <rect
          x={midX}
          y={Q_PAD_T}
          width={Q_INNER_W / 2}
          height={Q_INNER_H / 2}
          fill="rgba(212,169,72,0.03)"
        />
        <rect
          x={Q_PAD_L}
          y={Q_PAD_T}
          width={Q_INNER_W}
          height={Q_INNER_H}
          fill="none"
          stroke="rgba(212, 169, 72, 0.28)"
        />
        <line
          x1={midX}
          y1={Q_PAD_T}
          x2={midX}
          y2={Q_PAD_T + Q_INNER_H}
          stroke="rgba(212, 169, 72, 0.24)"
          strokeDasharray="4 4"
        />
        <line
          x1={Q_PAD_L}
          y1={midY}
          x2={Q_PAD_L + Q_INNER_W}
          y2={midY}
          stroke="rgba(212, 169, 72, 0.24)"
          strokeDasharray="4 4"
        />

        {/* Quadrant corner labels */}
        <text x={Q_PAD_L + 12} y={Q_PAD_T + 24} fontSize="16" fill={accent} opacity="0.92" fontWeight="700">
          {quadLabels[0]}
        </text>
        <text x={Q_PAD_L + Q_INNER_W - 12} y={Q_PAD_T + 24} textAnchor="end" fontSize="16" fill="#c8b48e" opacity="0.85" fontWeight="600">
          {quadLabels[1]}
        </text>
        <text x={Q_PAD_L + 12} y={Q_PAD_T + Q_INNER_H - 12} fontSize="16" fill="#9e8a67" opacity="0.85" fontWeight="600">
          {quadLabels[2]}
        </text>
        <text x={Q_PAD_L + Q_INNER_W - 12} y={Q_PAD_T + Q_INNER_H - 12} textAnchor="end" fontSize="16" fill="#9e8a67" opacity="0.85" fontWeight="600">
          {quadLabels[3]}
        </text>

        {/* Axis labels */}
        <text x={Q_PAD_L} y={Q_H - 16} fontSize="15" fill="#c8b48e">
          {xLabelLow}
        </text>
        <text x={Q_PAD_L + Q_INNER_W} y={Q_H - 16} textAnchor="end" fontSize="15" fill="#c8b48e">
          {xLabelHigh}
        </text>
        <text x={Q_PAD_L - 12} y={Q_PAD_T + 16} textAnchor="end" fontSize="15" fill="#c8b48e">
          {yLabelHigh}
        </text>
        <text x={Q_PAD_L - 12} y={Q_PAD_T + Q_INNER_H} textAnchor="end" fontSize="15" fill="#c8b48e">
          {yLabelLow}
        </text>

        {children}
      </svg>
    </div>
  );
}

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
  const placed = useMemo(
    () =>
      spreadCollidingCoords(
        filtered,
        (skill) => ({
          x: qX(normalizeToPct(skill.mastery, xBounds)),
          y: qY(normalizeToPct(skill.importance, yBounds)),
        }),
        { getLabel: skillLabel, quadLabels: SKILL_QUAD_LABELS },
      ),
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
        <p className="cs-muted" style={{ margin: '0.35rem 0 0', fontSize: '0.85rem' }}>
          {roleFilter === 'ALL'
            ? 'Roles: Lead sets direction, DPS gets things done, Tank holds steady, Support looks after people.'
            : ROLE_GLOSS[roleFilter as RoleId]}
        </p>
        <SortToggles value={sortBy} onChange={setSortBy} levelLabel="Mastery: low to high" priorityLabel="Importance: low to high" />
      </div>

      <div className="cs-class-grid">
        {shown.map((skill) => {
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

      <QuadrantFrame
        xLabelLow={`${xBounds.min}% Mastery`}
        xLabelHigh={`${xBounds.max}% Mastery`}
        yLabelLow={`${yBounds.min}% Imp`}
        yLabelHigh={`${yBounds.max}% Imp`}
        quadLabels={SKILL_QUAD_LABELS}
        accent="#c99dff"
      >
        <defs>
          {placed.map(({ item: skill, cx, cy }) => (
            <clipPath key={`clip-${skill.id}`} id={`clip-sk-${skill.id}`}>
              <circle cx={cx} cy={cy} r={NODE_R - 3} />
            </clipPath>
          ))}
        </defs>
        {placed.map(({ item: skill, cx, cy }) => {
          const prog = getBeltProgress(skill.mastery);
          const art = resolveSkillArt(skill.classArtKey, prog.belt.index);
          return (
            <g
              key={skill.id}
              className="cs-quad-node"
              onClick={() => onSelectSkill(skill.id)}
              style={{ cursor: 'pointer' }}
            >
              <title>{`${skill.className} — ${skill.name} (Mastery ${skill.mastery}%, Importance ${skill.importance}%)`}</title>
              <circle
                cx={cx}
                cy={cy}
                r={NODE_R}
                fill="#18110c"
                stroke={prog.belt.trim ?? prog.belt.fill}
                strokeWidth={2.5}
              />
              <image
                href={art}
                x={cx - (NODE_R - 3)}
                y={cy - (NODE_R - 3)}
                width={(NODE_R - 3) * 2}
                height={(NODE_R - 3) * 2}
                clipPath={`url(#clip-sk-${skill.id})`}
                preserveAspectRatio="xMidYMid slice"
              />
              <text
                x={cx}
                y={cy + LABEL_DY}
                textAnchor="middle"
                fontSize="14"
                fontWeight="600"
                fill="#f2e5ca"
                style={{ paintOrder: 'stroke', stroke: '#130d09', strokeWidth: 4 }}
              >
                {skillLabel(skill)}
              </text>
            </g>
          );
        })}
      </QuadrantFrame>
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
      {stock ? <p className="cs-muted" style={{ margin: 0, fontSize: '0.84rem' }}>{stock.description}</p> : null}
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
      {stock ? <p className="cs-muted" style={{ margin: 0, fontSize: '0.84rem' }}>{stock.desc}</p> : null}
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
  const placed = useMemo(
    () =>
      spreadCollidingCoords(sorted, (en) => ({
        x: qX(en.hp),
        y: qY(Math.min(100, Math.max(10, (6 - en.priority) * 16 + en.rank * 4))),
      }), {
        getLabel: (en) => (en.name.length > 24 ? `${en.name.slice(0, 22)}…` : en.name),
        quadLabels: ENEMY_QUAD_LABELS,
      }),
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
              art={resolveEnemyArt(enemy.creatureKey, enemy.rank)}
              title={enemyLabel(enemy)}
              subtitle={enemyCardLine(enemy)}
              accent={elColor}
              rank={{ tier: enemy.rank, label: `Rank ${rankToRoman(enemy.rank)} of V` }}
              badge={
                <span className="cs-chip" style={{ borderColor: elColor, color: elColor, fontWeight: 700, whiteSpace: 'nowrap', background: 'rgba(12,8,5,.75)' }}>
                  {rankToRoman(enemy.rank)} · {enemy.hp}%
                </span>
              }
              onClick={() => onSelectEnemy(enemy.id)}
            />
          );
        })}
      </div>

      <QuadrantFrame
        xLabelLow="0 HP (Contained)"
        xLabelHigh="100 HP (Active)"
        yLabelLow="Lower Priority"
        yLabelHigh="Highest Threat"
        quadLabels={ENEMY_QUAD_LABELS}
        accent="#e86b54"
      >
        <defs>
          {placed.map(({ item: en, cx, cy }) => (
            <clipPath key={`clip-en-${en.id}`} id={`clip-en-${en.id}`}>
              <circle cx={cx} cy={cy} r={NODE_R - 3} />
            </clipPath>
          ))}
        </defs>
        {placed.map(({ item: en, cx, cy }) => {
          const elColor = ELEMENT_COLORS[en.element];
          const art = resolveEnemyArt(en.creatureKey, en.rank);
          return (
            <g
              key={en.id}
              className="cs-quad-node"
              onClick={() => onSelectEnemy(en.id)}
              style={{ cursor: 'pointer' }}
            >
              <title>{`${en.name} (${rankToRoman(en.rank)} · ${en.hp}/100 HP)`}</title>
              <circle cx={cx} cy={cy} r={NODE_R} fill="#18110c" stroke={elColor} strokeWidth={2.5} />
              <image
                href={art}
                x={cx - (NODE_R - 3)}
                y={cy - (NODE_R - 3)}
                width={(NODE_R - 3) * 2}
                height={(NODE_R - 3) * 2}
                clipPath={`url(#clip-en-${en.id})`}
                preserveAspectRatio="xMidYMid slice"
              />
              <text
                x={cx}
                y={cy + LABEL_DY}
                textAnchor="middle"
                fontSize="14"
                fontWeight="600"
                fill="#f2e5ca"
                style={{ paintOrder: 'stroke', stroke: '#130d09', strokeWidth: 4 }}
              >
                {en.name.length > 24 ? `${en.name.slice(0, 22)}…` : en.name}
              </text>
            </g>
          );
        })}
      </QuadrantFrame>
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
          const countdown = getDueCountdown(dueTime, now, Boolean(sched) && !doneToday);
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
                  {countdown?.urgent ? (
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
