import { useEffect, useMemo, useState } from 'react';
import type { InventoryItem, InventoryKind } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { coreItemFor, coreItemsOfKind } from '../../domain/armoury';

const Q_W = 620;
const Q_H = 360;
const Q_PAD_L = 88;
const Q_PAD_R = 42;
const Q_PAD_T = 30;
const Q_PAD_B = 44;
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

function computeDisplayBounds(
  values: readonly number[],
  pad = 8,
): { min: number; max: number } {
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

function spreadCollidingCoords<T>(
  items: readonly T[],
  getRaw: (item: T, idx: number) => { x: number; y: number },
  minDist = 42,
): { item: T; cx: number; cy: number }[] {
  const placed: { item: T; cx: number; cy: number }[] = [];
  const minX = Q_PAD_L + 22;
  const maxX = Q_PAD_L + Q_INNER_W - 22;
  const minY = Q_PAD_T + 22;
  const maxY = Q_PAD_T + Q_INNER_H - 26;

  items.forEach((item, idx) => {
    const raw = getRaw(item, idx);
    let cx = Math.max(minX, Math.min(maxX, raw.x));
    let cy = Math.max(minY, Math.min(maxY, raw.y));

    for (let step = 0; step < 30; step += 1) {
      const collides = placed.some(
        (p) => Math.hypot(p.cx - cx, p.cy - cy) < minDist,
      );
      if (!collides) break;
      const angle = (step * 2.39996) % (Math.PI * 2);
      const radius = 16 + Math.floor(step / 5) * 14;
      cx = Math.max(minX, Math.min(maxX, raw.x + Math.cos(angle) * radius));
      cy = Math.max(minY, Math.min(maxY, raw.y + Math.sin(angle) * radius));
    }
    placed.push({ item, cx, cy });
  });

  return placed;
}

interface SectionConfig {
  kind: InventoryKind;
  title: string;
  subtitle: string;
  metricLabel: string;
  addLabel: string;
  accent: string;
  quadLabels: readonly [string, string, string, string];
}

const SECTION_CONFIGS: readonly SectionConfig[] = [
  {
    kind: 'essential',
    title: 'Armor · Needs',
    subtitle: 'Foundational needs ranked #1 upward against current sufficiency.',
    metricLabel: 'Sufficiency',
    addLabel: '+ Add Armor',
    accent: '#4a9ae8',
    quadLabels: ['Needs Attention', 'Well Supported', 'Monitor', 'Resourced'],
  },
  {
    kind: 'loot',
    title: 'Weapons · Values',
    subtitle: 'Core values ranked #1 upward against lived alignment.',
    metricLabel: 'Alignment',
    addLabel: '+ Add Weapon',
    accent: '#f0c840',
    quadLabels: ['Realign Now', 'Living It', 'Hold Lightly', 'Steady Ground'],
  },
] as const;

interface LinkedTarget {
  id: string;
  label: string;
  group: 'Skill' | 'Enemy' | 'Quest';
}

interface EditorState {
  kind: InventoryKind;
  editingItem: InventoryItem | null;
  name: string;
  description: string;
  assessed: boolean;
  alignment: number;
  personalContext: string;
  linkedIds: string[];
}

function truncateLabel(text: string, maxLen = 18): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`;
}

export function InventoryView() {
  const {
    sheet,
    upsertInventoryItem,
    removeInventoryItem,
    reorderInventoryItem,
  } = useSheetStore();

  const [editor, setEditor] = useState<EditorState | null>(null);

  useEffect(() => {
    if (!editor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setEditor(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editor]);

  const linkedTargets = useMemo<LinkedTarget[]>(() => {
    const targets: LinkedTarget[] = [];
    for (const s of sheet.skills) {
      targets.push({ id: s.id, label: s.className, group: 'Skill' });
    }
    for (const e of sheet.enemies) {
      targets.push({ id: e.id, label: e.name, group: 'Enemy' });
    }
    for (const q of sheet.quests) {
      targets.push({ id: q.id, label: q.title, group: 'Quest' });
    }
    return targets;
  }, [sheet.skills, sheet.enemies, sheet.quests]);

  const linkedMap = useMemo(
    () => new Map(linkedTargets.map((t) => [t.id, t])),
    [linkedTargets],
  );

  const openAddEditor = (kind: InventoryKind) => {
    setEditor({
      kind,
      editingItem: null,
      name: '',
      description: '',
      assessed: true,
      alignment: 65,
      personalContext: '',
      linkedIds: [],
    });
  };

  const openEditEditor = (item: InventoryItem, forceAssess = false) => {
    const hasScore = typeof item.alignment === 'number';
    setEditor({
      kind: item.kind,
      editingItem: item,
      name: item.name,
      description: item.description,
      assessed: forceAssess ? true : hasScore,
      alignment: hasScore ? item.alignment! : 50,
      personalContext: item.personalContext ?? '',
      linkedIds: [...(item.linkedIds ?? [])],
    });
  };

  const toggleLinkedId = (targetId: string) => {
    setEditor((prev) => {
      if (!prev) return prev;
      const exists = prev.linkedIds.includes(targetId);
      return {
        ...prev,
        linkedIds: exists
          ? prev.linkedIds.filter((id) => id !== targetId)
          : [...prev.linkedIds, targetId],
      };
    });
  };

  const handleSaveEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const cleanName = editor.name.trim();
    if (!cleanName) return;

    const sameKindCount = sheet.inventory.filter(
      (i) => i.kind === editor.kind,
    ).length;
    const priority = editor.editingItem?.priority ?? sameKindCount + 1;
    const cleanCtx = editor.personalContext.trim();

    upsertInventoryItem({
      ...(editor.editingItem ? { id: editor.editingItem.id } : {}),
      kind: editor.kind,
      name: cleanName,
      description: editor.description.trim(),
      priority,
      ...(editor.assessed ? { alignment: editor.alignment } : {}),
      ...(cleanCtx ? { personalContext: cleanCtx } : {}),
      ...(editor.linkedIds.length > 0 ? { linkedIds: editor.linkedIds } : {}),
    });
    setEditor(null);
  };

  const editorConfig = editor
    ? SECTION_CONFIGS.find((c) => c.kind === editor.kind) ?? SECTION_CONFIGS[0]
    : null;

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(430px, 100%), 1fr))',
        gap: '0.9rem',
        alignItems: 'start',
      }}
    >
      {SECTION_CONFIGS.map((cfg) => {
        const items = sheet.inventory
          .filter((item) => item.kind === cfg.kind)
          .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));

        const rankIndexById = new Map(items.map((item, idx) => [item.id, idx]));
        const assessedItems = items.filter(
          (item): item is InventoryItem & { alignment: number } =>
            typeof item.alignment === 'number',
        );
        const unassessedItems = items.filter(
          (item) => typeof item.alignment !== 'number',
        );

        const xBounds = computeDisplayBounds(
          assessedItems.map((item) => item.alignment),
        );
        const totalCount = items.length;
        const placedNodes = spreadCollidingCoords(
          assessedItems,
          (item) => {
            const rankIdx = rankIndexById.get(item.id) ?? 0;
            const yPct =
              totalCount <= 1
                ? 80
                : 88 - (rankIdx / (totalCount - 1)) * 76;
            return {
              x: qX(normalizeToPct(item.alignment, xBounds)),
              y: qY(yPct),
            };
          },
          42,
        );

        const midX = qX(50);
        const midY = qY(50);

        return (
          <section
            key={cfg.kind}
            className="cs-panel"
            style={{ display: 'flex', flexDirection: 'column', gap: '0.68rem' }}
          >
            <div className="cs-fullscreen-toolbar">
              <div>
                <h3
                  style={{
                    margin: 0,
                    fontFamily: 'var(--cs-font-display)',
                    fontSize: '1.02rem',
                    letterSpacing: '0.07em',
                    textTransform: 'uppercase',
                    color: cfg.accent,
                  }}
                >
                  {cfg.title}
                </h3>
                <div className="cs-muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>
                  {assessedItems.length} plotted · {unassessedItems.length} unassessed
                </div>
              </div>

              <button
                type="button"
                className="cs-btn cs-btn-gold"
                onClick={() => openAddEditor(cfg.kind)}
              >
                {cfg.addLabel}
              </button>
            </div>

            <div className="cs-quadrant-wrap">
              <svg
                className="cs-quadrant-svg"
                viewBox={`0 0 ${Q_W} ${Q_H}`}
                role="img"
                aria-label={`${cfg.title} quadrant`}
              >
                <rect
                  x={Q_PAD_L}
                  y={Q_PAD_T}
                  width={Q_INNER_W / 2}
                  height={Q_INNER_H / 2}
                  fill={cfg.accent}
                  fillOpacity={0.08}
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

                <text
                  x={Q_PAD_L + 10}
                  y={Q_PAD_T + 18}
                  fontSize="14"
                  fill={cfg.accent}
                  fontWeight="700"
                >
                  {cfg.quadLabels[0]}
                </text>
                <text
                  x={Q_PAD_L + Q_INNER_W - 10}
                  y={Q_PAD_T + 18}
                  textAnchor="end"
                  fontSize="14"
                  fill="#c8b48e"
                  fontWeight="600"
                >
                  {cfg.quadLabels[1]}
                </text>
                <text
                  x={Q_PAD_L + 10}
                  y={Q_PAD_T + Q_INNER_H - 9}
                  fontSize="14"
                  fill="#9e8a67"
                  fontWeight="600"
                >
                  {cfg.quadLabels[2]}
                </text>
                <text
                  x={Q_PAD_L + Q_INNER_W - 10}
                  y={Q_PAD_T + Q_INNER_H - 9}
                  textAnchor="end"
                  fontSize="14"
                  fill="#9e8a67"
                  fontWeight="600"
                >
                  {cfg.quadLabels[3]}
                </text>

                <text x={Q_PAD_L} y={Q_H - 12} fontSize="13.5" fill="#c8b48e">
                  Lower ({xBounds.min}%)
                </text>
                <text
                  x={Q_PAD_L + Q_INNER_W}
                  y={Q_H - 12}
                  textAnchor="end"
                  fontSize="13.5"
                  fill="#c8b48e"
                >
                  Higher {cfg.metricLabel} ({xBounds.max}%)
                </text>
                <text
                  x={Q_PAD_L - 10}
                  y={Q_PAD_T + 12}
                  textAnchor="end"
                  fontSize="13.5"
                  fill="#c8b48e"
                >
                  #1 Top
                </text>
                <text
                  x={Q_PAD_L - 10}
                  y={Q_PAD_T + Q_INNER_H}
                  textAnchor="end"
                  fontSize="13.5"
                  fill="#c8b48e"
                >
                  #{Math.max(1, totalCount)} Low
                </text>

                {placedNodes.map(({ item, cx, cy }) => (
                  <g
                    key={item.id}
                    className="cs-quad-node"
                    onClick={() => openEditEditor(item)}
                    style={{ cursor: 'pointer' }}
                  >
                    <title>{`#${item.priority} ${item.name} — ${cfg.metricLabel} ${item.alignment}%`}</title>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={14}
                      fill="#18110c"
                      stroke={cfg.accent}
                      strokeWidth={2}
                    />
                    <text
                      x={cx}
                      y={cy + 4}
                      textAnchor="middle"
                      fontSize="12.5"
                      fontWeight="700"
                      fill="#f2e5ca"
                    >
                      #{item.priority}
                    </text>
                    <text
                      x={cx}
                      y={cy + 26}
                      textAnchor="middle"
                      fontSize="12.5"
                      fill="#e8d8b8"
                    >
                      {truncateLabel(item.name, 18)}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            {unassessedItems.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.32rem',
                  padding: '0.48rem 0.6rem',
                  background: 'rgba(19, 13, 9, 0.54)',
                  border: '1px dashed rgba(212, 169, 72, 0.35)',
                  borderRadius: '2px',
                }}
              >
                <div
                  className="cs-muted"
                  style={{ fontSize: '0.78rem', fontWeight: 600 }}
                >
                  Unassessed ({unassessedItems.length}) — not yet plotted
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                  {unassessedItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="cs-btn cs-btn-gold"
                      style={{ fontSize: '0.76rem', padding: '0.16rem 0.5rem' }}
                      onClick={() => openEditEditor(item, true)}
                    >
                      Assess #{item.priority} {item.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {items.length === 0 ? (
              <p className="cs-muted" style={{ margin: 0 }}>
                No items yet. Click {cfg.addLabel} to add one.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                {items.map((item, idx) => {
                  const hasScore = typeof item.alignment === 'number';
                  return (
                    <article
                      key={item.id}
                      className="cs-inv-card"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.38rem',
                        padding: '0.56rem 0.68rem',
                        background: 'rgba(19, 13, 9, 0.58)',
                        border: '1px solid var(--cs-border)',
                        borderRadius: '2px',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.45rem',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.42rem', minWidth: 0 }}>
                          <span className="cs-chip cs-chip-gold">
                            #{item.priority}
                          </span>
                          <strong style={{ color: 'var(--cs-ink)', fontSize: '0.96rem' }}>
                            {item.name}
                          </strong>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                          <button
                            type="button"
                            className="cs-btn"
                            aria-label={`Move ${item.name} up`}
                            disabled={idx === 0}
                            style={{ fontSize: '0.74rem', padding: '0.14rem 0.4rem' }}
                            onClick={() => reorderInventoryItem(item.id, 'up')}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="cs-btn"
                            aria-label={`Move ${item.name} down`}
                            disabled={idx === items.length - 1}
                            style={{ fontSize: '0.74rem', padding: '0.14rem 0.4rem' }}
                            onClick={() => reorderInventoryItem(item.id, 'down')}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="cs-btn"
                            style={{ fontSize: '0.74rem', padding: '0.14rem 0.46rem' }}
                            onClick={() => openEditEditor(item)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="cs-btn cs-btn-danger"
                            style={{ fontSize: '0.74rem', padding: '0.14rem 0.46rem' }}
                            onClick={() => removeInventoryItem(item.id)}
                          >
                            Remove
                          </button>
                        </div>
                      </div>

                      {item.description && (
                        <div style={{ fontSize: '0.86rem', color: 'var(--cs-ink-muted)' }}>
                          {item.description}
                        </div>
                      )}

                      {item.personalContext && (
                        <div
                          className="cs-muted"
                          style={{
                            fontSize: '0.82rem',
                            fontStyle: 'italic',
                            borderLeft: `2px solid ${cfg.accent}`,
                            paddingLeft: '0.45rem',
                          }}
                        >
                          {item.personalContext}
                        </div>
                      )}

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.5rem',
                        }}
                      >
                        {hasScore ? (
                          <>
                            <span
                              className="cs-muted"
                              style={{ fontSize: '0.76rem', minWidth: 102 }}
                            >
                              {cfg.metricLabel}: {item.alignment}%
                            </span>
                            <div
                              style={{
                                flex: 1,
                                height: 6,
                                background: 'var(--cs-bg-deep)',
                                border: '1px solid var(--cs-border)',
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                style={{
                                  width: `${item.alignment}%`,
                                  height: '100%',
                                  background: cfg.accent,
                                }}
                              />
                            </div>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="cs-btn cs-btn-gold"
                            style={{ fontSize: '0.74rem', padding: '0.12rem 0.45rem' }}
                            onClick={() => openEditEditor(item, true)}
                          >
                            Assess {cfg.metricLabel}
                          </button>
                        )}
                      </div>

                      {item.linkedIds && item.linkedIds.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.28rem' }}>
                          {item.linkedIds.map((lid) => {
                            const target = linkedMap.get(lid);
                            return (
                              <span key={lid} className="cs-chip">
                                {target ? `${target.group}: ${target.label}` : lid}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}

      {editor && editorConfig && (
        <div
          className="cs-backdrop is-center"
          role="dialog"
          aria-modal="true"
          aria-label={editor.editingItem ? 'Edit Inventory Item' : 'Add Inventory Item'}
          onClick={() => setEditor(null)}
        >
          <form
            className="cs-modal cs-modal-wide"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveEditor}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <strong
                style={{
                  fontFamily: 'var(--cs-font-display)',
                  fontSize: '1.05rem',
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: editorConfig.accent,
                }}
              >
                {editor.editingItem
                  ? `Edit ${editor.kind === 'essential' ? 'Essential' : 'Loot'}`
                  : `Add ${editor.kind === 'essential' ? 'Essential' : 'Loot'}`}
              </strong>
              <button
                type="button"
                className="cs-btn"
                onClick={() => setEditor(null)}
              >
                Cancel
              </button>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.18rem' }}>
              <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                Name
              </span>
              <input
                className="cs-input"
                type="text"
                required
                placeholder={
                  editor.kind === 'essential'
                    ? 'e.g. Deep Sleep & Lights Low'
                    : 'e.g. Unhurried Craft'
                }
                list={`cs-core-${editor.kind}`}
                value={editor.name}
                onChange={(e) => {
                  const name = e.target.value;
                  const core = coreItemFor(editor.kind, name);
                  setEditor((prev) =>
                    prev
                      ? {
                          ...prev,
                          name,
                          // Picking a common-core item fills its description unless one was typed.
                          description: core && !prev.description.trim() ? core.description : prev.description,
                        }
                      : prev,
                  );
                }}
              />
              <datalist id={`cs-core-${editor.kind}`}>
                {coreItemsOfKind(editor.kind)
                  .filter((c) => !sheet.inventory.some((i) => i.kind === c.kind && i.name.toLowerCase() === c.name.toLowerCase()))
                  .map((c) => (
                    <option key={c.name} value={c.name} />
                  ))}
              </datalist>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.18rem' }}>
              <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                Description
              </span>
              <input
                className="cs-input"
                type="text"
                placeholder="Short summary of this need or value"
                value={editor.description}
                onChange={(e) =>
                  setEditor((prev) =>
                    prev ? { ...prev, description: e.target.value } : prev,
                  )
                }
              />
            </label>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.35rem',
                padding: '0.55rem 0.65rem',
                background: 'var(--cs-bg-deep)',
                border: '1px solid var(--cs-border)',
                borderRadius: '2px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}
              >
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={editor.assessed}
                    onChange={(e) =>
                      setEditor((prev) =>
                        prev ? { ...prev, assessed: e.target.checked } : prev,
                      )
                    }
                  />
                  <span>Assessed ({editorConfig.metricLabel})</span>
                </label>
                {editor.assessed && (
                  <span className="cs-chip cs-chip-gold">{editor.alignment}%</span>
                )}
              </div>

              {editor.assessed && (
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={editor.alignment}
                  aria-label={editorConfig.metricLabel}
                  onChange={(e) =>
                    setEditor((prev) =>
                      prev
                        ? { ...prev, alignment: Number(e.target.value) }
                        : prev,
                    )
                  }
                />
              )}
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.18rem' }}>
              <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                Personal context
              </span>
              <textarea
                className="cs-textarea"
                rows={2}
                placeholder="How this shows up in your real week"
                value={editor.personalContext}
                onChange={(e) =>
                  setEditor((prev) =>
                    prev ? { ...prev, personalContext: e.target.value } : prev,
                  )
                }
              />
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
              <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                Linked Skills, Enemies &amp; Quests ({editor.linkedIds.length} selected)
              </span>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '0.3rem',
                  maxHeight: 150,
                  overflowY: 'auto',
                  padding: '0.42rem',
                  background: 'var(--cs-bg-deep)',
                  border: '1px solid var(--cs-border)',
                  borderRadius: '2px',
                }}
              >
                {linkedTargets.map((target) => {
                  const active = editor.linkedIds.includes(target.id);
                  return (
                    <button
                      key={target.id}
                      type="button"
                      className={`cs-btn ${active ? 'cs-btn-gold cs-btn-active' : ''}`}
                      style={{ fontSize: '0.74rem', padding: '0.16rem 0.45rem' }}
                      onClick={() => toggleLinkedId(target.id)}
                    >
                      {target.group}: {target.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.45rem' }}>
              <button
                type="button"
                className="cs-btn"
                onClick={() => setEditor(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cs-btn cs-btn-gold"
                disabled={!editor.name.trim()}
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
