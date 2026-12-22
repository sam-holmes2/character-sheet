import { useCatalogueView } from '../../state/useCatalogueView';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getClassArt,
  getCreatureArt,
  type ArtFraming,
} from '../../assets/artManifest';
import {
  getBeltProgress,
  sortEnemiesByThreatPriority,
  sortSkillsByFocusPriority,
} from '../../domain/belts';
import type { ElementId, Enemy, RoleId, SkillMastery } from '../../domain/types';
import { Tooltip } from '../components/Tooltip';
import {
  ELEMENT_ART,
  ELEMENT_COLORS,
  ROLE_ART,
  formatCreatureLabel,
  rankToRoman,
  resolveEnemyArt,
  resolveSkillArt,
} from '../format';

export interface CountersMapViewProps {
  onSelectSkill: (id: string) => void;
  onSelectEnemy: (id: string) => void;
}

type CounterFraming = 'icon' | 'portrait' | 'full';

interface AxisRowSpec {
  role: RoleId;
  element: ElementId;
  axisTitle: string;
  axisSub: string;
}

const AXIS_ROWS: readonly AxisRowSpec[] = [
  { role: 'Lead', element: 'air', axisTitle: 'ATTENTION', axisSub: 'Air / Lead' },
  { role: 'DPS', element: 'fire', axisTitle: 'ACTION', axisSub: 'Fire / DPS' },
  { role: 'Tank', element: 'earth', axisTitle: 'BELIEF', axisSub: 'Earth / Tank' },
  { role: 'Support', element: 'water', axisTitle: 'DESIRE', axisSub: 'Water / Support' },
] as const;

interface CounterEdge {
  key: string;
  skillId: string;
  enemyId: string;
  element: ElementId;
  fromSkill: boolean;
  fromEnemy: boolean;
}

interface MeasuredEdge extends CounterEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

type FocusedNode = { kind: 'skill' | 'enemy'; id: string } | null;

function resolveSkillFramedArt(
  skill: SkillMastery,
  beltIndex: number,
  framing: CounterFraming,
): string {
  const artFraming: ArtFraming = framing;
  return (
    getClassArt(skill.classArtKey, beltIndex, artFraming) ??
    getClassArt('knight', beltIndex, artFraming) ??
    resolveSkillArt(skill.classArtKey, beltIndex)
  );
}

function resolveEnemyFramedArt(enemy: Enemy, framing: CounterFraming): string {
  const rankIdx = Math.max(0, Math.min(4, Math.round(enemy.rank) - 1));
  const artFraming: ArtFraming = framing;
  return (
    getCreatureArt(enemy.creatureKey, rankIdx, artFraming) ??
    resolveEnemyArt(enemy.creatureKey, enemy.rank)
  );
}

export function CountersMapView({
  onSelectSkill,
  onSelectEnemy,
}: CountersMapViewProps) {
  const { sheet } = useCatalogueView();
  const [framing, setFraming] = useState<CounterFraming>('full');
  const [showAllLines, setShowAllLines] = useState(true);
  const [focusedNode, setFocusedNode] = useState<FocusedNode>(null);
  const [hoveredNode, setHoveredNode] = useState<FocusedNode>(null);

  const layoutRef = useRef<HTMLDivElement | null>(null);
  const [svgSize, setSvgSize] = useState({ width: 0, height: 0 });
  const [measuredEdges, setMeasuredEdges] = useState<MeasuredEdge[]>([]);

  const sortedSkills = useMemo(
    () => sortSkillsByFocusPriority(sheet.skills),
    [sheet.skills],
  );
  const sortedEnemies = useMemo(
    () => sortEnemiesByThreatPriority(sheet.enemies),
    [sheet.enemies],
  );

  const skillsByRole = useMemo(() => {
    const map: Record<RoleId, SkillMastery[]> = {
      Lead: [],
      DPS: [],
      Tank: [],
      Support: [],
    };
    for (const skill of sortedSkills) {
      map[skill.role].push(skill);
    }
    return map;
  }, [sortedSkills]);

  const enemiesByElement = useMemo(() => {
    const map: Record<ElementId, Enemy[]> = {
      air: [],
      fire: [],
      earth: [],
      water: [],
    };
    for (const enemy of sortedEnemies) {
      map[enemy.element].push(enemy);
    }
    return map;
  }, [sortedEnemies]);

  const edges = useMemo<CounterEdge[]>(() => {
    const skillMap = new Map(sheet.skills.map((s) => [s.id, s]));
    const enemyMap = new Map(sheet.enemies.map((e) => [e.id, e]));
    const byKey = new Map<string, CounterEdge>();

    for (const skill of sheet.skills) {
      for (const enemyId of skill.counterEnemyIds) {
        const enemy = enemyMap.get(enemyId);
        if (!enemy) continue;
        const key = `${skill.id}::${enemyId}`;
        const prev = byKey.get(key);
        byKey.set(key, {
          key,
          skillId: skill.id,
          enemyId,
          element: enemy.element,
          fromSkill: true,
          fromEnemy: prev?.fromEnemy ?? false,
        });
      }
    }

    for (const enemy of sheet.enemies) {
      for (const skillId of enemy.counterSkillIds) {
        if (!skillMap.has(skillId)) continue;
        const key = `${skillId}::${enemy.id}`;
        const prev = byKey.get(key);
        byKey.set(key, {
          key,
          skillId,
          enemyId: enemy.id,
          element: enemy.element,
          fromSkill: prev?.fromSkill ?? false,
          fromEnemy: true,
        });
      }
    }

    return [...byKey.values()];
  }, [sheet.skills, sheet.enemies]);

  const activeFocus = hoveredNode ?? focusedNode;

  const connectedSkillIds = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocus) return set;
    if (activeFocus.kind === 'skill') {
      set.add(activeFocus.id);
      for (const edge of edges) {
        if (edge.skillId === activeFocus.id) set.add(edge.skillId);
      }
    } else {
      for (const edge of edges) {
        if (edge.enemyId === activeFocus.id) set.add(edge.skillId);
      }
    }
    return set;
  }, [activeFocus, edges]);

  const connectedEnemyIds = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocus) return set;
    if (activeFocus.kind === 'enemy') {
      set.add(activeFocus.id);
    } else {
      for (const edge of edges) {
        if (edge.skillId === activeFocus.id) set.add(edge.enemyId);
      }
    }
    return set;
  }, [activeFocus, edges]);

  const measureGeometry = useCallback(() => {
    const container = layoutRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    const nodeRects = new Map<string, DOMRect>();
    const elements = container.querySelectorAll<HTMLElement>('[data-counter-node-id]');
    elements.forEach((el) => {
      const id = el.dataset.counterNodeId;
      if (id) nodeRects.set(id, el.getBoundingClientRect());
    });

    const nextEdges: MeasuredEdge[] = [];
    for (const edge of edges) {
      const sRect = nodeRects.get(`skill:${edge.skillId}`);
      const eRect = nodeRects.get(`enemy:${edge.enemyId}`);
      if (!sRect || !eRect) continue;
      nextEdges.push({
        ...edge,
        x1: sRect.right - containerRect.left,
        y1: sRect.top + sRect.height / 2 - containerRect.top,
        x2: eRect.left - containerRect.left,
        y2: eRect.top + eRect.height / 2 - containerRect.top,
      });
    }

    setSvgSize({ width: containerRect.width, height: containerRect.height });
    setMeasuredEdges(nextEdges);
  }, [edges]);

  useLayoutEffect(() => {
    let rafId = requestAnimationFrame(() => measureGeometry());
    const container = layoutRef.current;
    let observer: ResizeObserver | null = null;
    if (container && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => measureGeometry());
      });
      observer.observe(container);
    }
    const onResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => measureGeometry());
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [measureGeometry, framing, sortedSkills.length, sortedEnemies.length]);

  const artBoxStyle = useMemo(() => {
    if (framing === 'icon') {
      return { width: 'clamp(38px, 4vw, 64px)', height: 'clamp(38px, 4vw, 64px)', objectPosition: 'center' as const };
    }
    if (framing === 'portrait') {
      return { width: 'clamp(52px, 6vw, 92px)', height: 'clamp(52px, 6vw, 92px)', objectPosition: 'center top' as const };
    }
    return { width: 'clamp(58px, 7vw, 104px)', height: 'clamp(78px, 9vw, 136px)', objectPosition: 'center top' as const };
  }, [framing]);

  const toggleFocus = (kind: 'skill' | 'enemy', id: string) => {
    setFocusedNode((prev) =>
      prev && prev.kind === kind && prev.id === id ? null : { kind, id },
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="cs-fullscreen-toolbar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.45rem' }}>
          <span className="cs-muted" style={{ fontSize: '0.8rem' }}>
            Framing:
          </span>
          <div className="cs-segmented">
            {([
              ['icon', 'Icons'],
              ['portrait', 'Portraits'],
              ['full', 'Full'],
            ] as const).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`cs-btn ${framing === mode ? 'cs-btn-gold cs-btn-active' : ''}`}
                style={{ fontSize: '0.76rem', padding: '0.18rem 0.52rem' }}
                onClick={() => setFraming(mode)}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`cs-btn ${showAllLines ? 'cs-btn-gold cs-btn-active' : ''}`}
            style={{ fontSize: '0.76rem', padding: '0.18rem 0.56rem' }}
            onClick={() => setShowAllLines((v) => !v)}
          >
            {showAllLines ? 'All lines: On' : 'All lines: Off'}
          </button>

          {focusedNode && (
            <button
              type="button"
              className="cs-btn"
              style={{ fontSize: '0.76rem', padding: '0.18rem 0.52rem' }}
              onClick={() => setFocusedNode(null)}
            >
              Clear focus
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
          <span className="cs-chip">{sheet.skills.length} classes</span>
          <span className="cs-chip">{sheet.enemies.length} enemies</span>
          <span className="cs-chip cs-chip-gold">{edges.length} counter links</span>
        </div>
      </div>

      <div
        ref={layoutRef}
        className="cs-counters-layout"
        style={{
          position: 'relative',
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) 150px minmax(0, 1fr)',
          gap: '0.85rem',
          alignItems: 'stretch',
        }}
      >
        {/* SVG Bezier curve overlay */}
        <svg
          className="cs-counters-svg"
          width={svgSize.width || undefined}
          height={svgSize.height || undefined}
          viewBox={
            svgSize.width > 0 && svgSize.height > 0
              ? `0 0 ${svgSize.width} ${svgSize.height}`
              : undefined
          }
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            zIndex: 1,
            overflow: 'visible',
          }}
        >
          {measuredEdges.map((edge) => {
            const isConnected = activeFocus
              ? (activeFocus.kind === 'skill' && edge.skillId === activeFocus.id) ||
                (activeFocus.kind === 'enemy' && edge.enemyId === activeFocus.id)
              : false;

            if (!showAllLines && !isConnected) return null;

            const dx = Math.max(44, Math.abs(edge.x2 - edge.x1) * 0.48);
            const path = `M ${edge.x1} ${edge.y1} C ${edge.x1 + dx} ${edge.y1}, ${edge.x2 - dx} ${edge.y2}, ${edge.x2} ${edge.y2}`;
            const color = ELEMENT_COLORS[edge.element];
            const strokeOpacity = activeFocus
              ? isConnected
                ? 0.96
                : 0.12
              : 0.62;
            const strokeWidth = isConnected ? 2.8 : 1.75;

            return (
              <g key={edge.key}>
                <path
                  d={path}
                  fill="none"
                  stroke={color}
                  strokeWidth={strokeWidth}
                  strokeOpacity={strokeOpacity}
                  strokeLinecap="round"
                />
                <circle
                  cx={edge.x1}
                  cy={edge.y1}
                  r={isConnected ? 4 : 2.8}
                  fill={color}
                  fillOpacity={strokeOpacity}
                />
                <circle
                  cx={edge.x2}
                  cy={edge.y2}
                  r={isConnected ? 4.2 : 3}
                  fill={color}
                  fillOpacity={strokeOpacity}
                />
              </g>
            );
          })}
        </svg>

        {/* Left column: Classes grouped by RoleId */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
            zIndex: 2,
            minWidth: 0,
          }}
        >
          <div
            style={{
              fontFamily: 'var(--cs-font-display)',
              fontSize: '0.88rem',
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: '#c99dff',
            }}
          >
            Classes by Role
          </div>

          {AXIS_ROWS.map((row) => {
            const groupSkills = skillsByRole[row.role];
            return (
              <div
                key={row.role}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                  padding: '0.52rem',
                  background: 'rgba(19, 13, 9, 0.56)',
                  border: '1px solid var(--cs-border)',
                  borderRadius: '2px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    fontFamily: 'var(--cs-font-display)',
                    fontSize: '0.8rem',
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: 'var(--cs-brass)',
                  }}
                >
                  <img
                    src={ROLE_ART[row.role]}
                    alt=""
                    style={{ width: 32, height: 32, objectFit: 'contain' }}
                  />
                  <span>{row.role}</span>
                  <span className="cs-muted" style={{ fontSize: '0.74rem' }}>
                    ({groupSkills.length})
                  </span>
                </div>

                {groupSkills.length === 0 ? (
                  <span className="cs-muted" style={{ fontSize: '0.78rem' }}>
                    No {row.role} classes
                  </span>
                ) : (
                  groupSkills.map((skill) => {
                    const belt = getBeltProgress(skill.mastery).belt;
                    const art = resolveSkillFramedArt(skill, belt.index, framing);
                    const isFocused =
                      focusedNode?.kind === 'skill' && focusedNode.id === skill.id;
                    const isHighlighted =
                      !activeFocus || connectedSkillIds.has(skill.id);

                    return (
                      <div
                        key={skill.id}
                        data-counter-node-id={`skill:${skill.id}`}
                        className={`cs-counter-row${isHighlighted ? '' : ' is-dimmed'}`}
                        onDoubleClick={() => onSelectSkill(skill.id)}
                        onMouseEnter={() =>
                          setHoveredNode({ kind: 'skill', id: skill.id })
                        }
                        onMouseLeave={() => setHoveredNode(null)}
                        style={
                          isFocused
                            ? {
                                background: 'rgba(201, 157, 255, 0.14)',
                                borderColor: 'rgba(201, 157, 255, 0.78)',
                              }
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          className="cs-counter-row-trace"
                          aria-pressed={isFocused}
                          onClick={() => toggleFocus('skill', skill.id)}
                        >
                        <img
                          className="cs-portrait-frame"
                          src={art}
                          alt={skill.className}
                          onLoad={measureGeometry}
                          style={{
                            width: artBoxStyle.width,
                            height: artBoxStyle.height,
                            objectFit: 'cover',
                            objectPosition: artBoxStyle.objectPosition,
                            flexShrink: 0,
                          }}
                        />

                        <span className="cs-counter-row-body">
                          <Tooltip
                            content={
                              <div>
                                <strong>{skill.className}</strong> — {skill.name}
                                <div className="cs-muted" style={{ marginTop: 2 }}>
                                  {skill.description}
                                </div>
                              </div>
                            }
                          >
                            <span className="cs-counter-row-name">{skill.className}</span>
                          </Tooltip>
                          <span className="cs-muted cs-counter-row-sub">{skill.name}</span>
                          <span className="cs-counter-row-tags">
                            <span
                              className="cs-belt-badge"
                              style={{
                                background: belt.fill,
                                color: belt.text,
                                border: belt.trim ? `1px solid ${belt.trim}` : undefined,
                              }}
                            >
                              {belt.label} {belt.roman}
                            </span>
                            <span className="cs-muted" style={{ fontSize: '0.74rem' }}>
                              {skill.mastery}%
                            </span>
                          </span>
                        </span>
                        </button>

                        <button
                          type="button"
                          className="cs-btn"
                          style={{ fontSize: '0.72rem', padding: '0.14rem 0.4rem' }}
                          aria-label={`Open ${skill.className}`}
                          onClick={() => onSelectSkill(skill.id)}
                        >
                          Open
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>

        {/* Centre divider: Focus axes */}
        <div
          className="cs-counters-divider"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-around',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '1.6rem 0.2rem 0.4rem',
            zIndex: 2,
          }}
        >
          {AXIS_ROWS.map((row) => {
            const color = ELEMENT_COLORS[row.element];
            return (
              <div
                key={row.axisTitle}
                style={{
                  width: '100%',
                  textAlign: 'center',
                  padding: '0.45rem 0.35rem',
                  background: 'rgba(19, 13, 9, 0.86)',
                  border: `1px solid ${color}`,
                  borderRadius: '2px',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.55)',
                }}
              >
                <div
                  style={{
                    fontFamily: 'var(--cs-font-display)',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    letterSpacing: '0.09em',
                    color,
                  }}
                >
                  {row.axisTitle}
                </div>
                <div className="cs-muted" style={{ fontSize: '0.72rem', marginTop: 2 }}>
                  ({row.axisSub})
                </div>
              </div>
            );
          })}
        </div>

        {/* Right column: Enemies grouped by ElementId */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
            zIndex: 2,
            minWidth: 0,
          }}
        >
          <div
            style={{
              fontFamily: 'var(--cs-font-display)',
              fontSize: '0.88rem',
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: '#e86b54',
            }}
          >
            Enemies by Element
          </div>

          {AXIS_ROWS.map((row) => {
            const groupEnemies = enemiesByElement[row.element];
            const elColor = ELEMENT_COLORS[row.element];
            return (
              <div
                key={row.element}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                  padding: '0.52rem',
                  background: 'rgba(19, 13, 9, 0.56)',
                  border: '1px solid var(--cs-border)',
                  borderRadius: '2px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    fontFamily: 'var(--cs-font-display)',
                    fontSize: '0.8rem',
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: elColor,
                  }}
                >
                  <img
                    src={ELEMENT_ART[row.element]}
                    alt=""
                    style={{ width: 32, height: 32, objectFit: 'contain' }}
                  />
                  <span>{row.element}</span>
                  <span className="cs-muted" style={{ fontSize: '0.74rem' }}>
                    ({groupEnemies.length})
                  </span>
                </div>

                {groupEnemies.length === 0 ? (
                  <span className="cs-muted" style={{ fontSize: '0.78rem' }}>
                    No {row.element} enemies
                  </span>
                ) : (
                  groupEnemies.map((enemy) => {
                    const art = resolveEnemyFramedArt(enemy, framing);
                    const isFocused =
                      focusedNode?.kind === 'enemy' && focusedNode.id === enemy.id;
                    const isHighlighted =
                      !activeFocus || connectedEnemyIds.has(enemy.id);

                    return (
                      <div
                        key={enemy.id}
                        data-counter-node-id={`enemy:${enemy.id}`}
                        className={`cs-counter-row${isHighlighted ? '' : ' is-dimmed'}`}
                        onDoubleClick={() => onSelectEnemy(enemy.id)}
                        onMouseEnter={() =>
                          setHoveredNode({ kind: 'enemy', id: enemy.id })
                        }
                        onMouseLeave={() => setHoveredNode(null)}
                        style={
                          isFocused
                            ? { background: 'rgba(232, 107, 84, 0.16)', borderColor: elColor }
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          className="cs-counter-row-trace"
                          aria-pressed={isFocused}
                          onClick={() => toggleFocus('enemy', enemy.id)}
                        >
                        <img
                          className="cs-portrait-frame"
                          src={art}
                          alt={enemy.name}
                          onLoad={measureGeometry}
                          style={{
                            width: artBoxStyle.width,
                            height: artBoxStyle.height,
                            objectFit: 'cover',
                            objectPosition: artBoxStyle.objectPosition,
                            flexShrink: 0,
                          }}
                        />

                        <span className="cs-counter-row-body">
                          <Tooltip
                            content={
                              <div>
                                <strong>{enemy.name}</strong> ({formatCreatureLabel(enemy.creatureKey)} {rankToRoman(enemy.rank)})
                                <div className="cs-muted" style={{ marginTop: 2 }}>
                                  {enemy.desc}
                                </div>
                                {enemy.counter && (
                                  <div style={{ marginTop: 4, color: 'var(--cs-quest-gold)' }}>
                                    Counter: {enemy.counter}
                                  </div>
                                )}
                              </div>
                            }
                          >
                            <span className="cs-counter-row-name">{enemy.name}</span>
                          </Tooltip>
                          <span className="cs-muted cs-counter-row-sub">
                            {formatCreatureLabel(enemy.creatureKey)} {rankToRoman(enemy.rank)} · HP {enemy.hp}%
                          </span>
                          {enemy.counter && (
                            <span className="cs-counter-row-note">{enemy.counter}</span>
                          )}
                        </span>
                        </button>

                        <button
                          type="button"
                          className="cs-btn"
                          style={{ fontSize: '0.72rem', padding: '0.14rem 0.4rem' }}
                          aria-label={`Open ${enemy.name}`}
                          onClick={() => onSelectEnemy(enemy.id)}
                        >
                          Open
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
