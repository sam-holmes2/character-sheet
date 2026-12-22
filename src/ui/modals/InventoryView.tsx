import './inventoryGallery.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { InventoryItem, InventoryKind } from '../../domain/types';
import { useCatalogueView } from '../../state/useCatalogueView';
import { coreItemFor, coreItemsOfKind } from '../../domain/armoury';
import { InventoryPair } from '../workbench/InventoryPanel';
import { inventoryItemArt, inventoryLabel } from '../../assets/inventoryArt';
import { EditorPopout } from '../components/EditorPopout';

/**
 * CS-432: the plot's user units are screen pixels. Its viewBox follows the rendered width, so every
 * label reads at PLOT_FONT CSS px at any panel width (CS-7) instead of shrinking with the SVG.
 */
const PLOT_FONT = 16;
const NODE_R = 18;
const NODE_GAP = 40;
/** Rows kept clear of nodes for the quadrant names inside the top and bottom corners. */
const LABEL_BAND = 30;

interface PlotLayout {
  w: number;
  h: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** `width` is the rendered width, unrounded, so one unit stays one pixel. The theme caps narrow plots at 360px tall. */
function plotLayout(width: number): PlotLayout {
  const w = width;
  const h = Math.round(Math.min(360, Math.max(280, w * 0.6)));
  return { w, h, left: 84, right: w - 16, top: 12, bottom: h - 36 };
}

/** Node centre for a 0 to 100 position inside the plot, kept clear of the edges and corner names. */
function qX(l: PlotLayout, pct: number): number {
  const clamped = Math.max(0, Math.min(100, pct));
  const min = l.left + NODE_R + 4;
  return min + (clamped / 100) * (l.right - NODE_R - 4 - min);
}

function qY(l: PlotLayout, pct: number): number {
  const clamped = Math.max(0, Math.min(100, pct));
  const max = l.bottom - LABEL_BAND - NODE_R;
  return max - (clamped / 100) * (max - (l.top + LABEL_BAND + NODE_R));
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

/** The core piece a saved item holds: any name `coreItemFor` knows, or the blank sheet's exact `Value (Tag)` starter label. */
function heldCoreItem(kind: InventoryKind, name: string) {
  const direct = coreItemFor(kind, name);
  if (direct) return direct;
  const label = name.trim().toLowerCase().replace(/’/g, "'");
  return coreItemsOfKind(kind).find((c) =>
    `${c.value} (${c.gearName.split(' of ')[0]})`.toLowerCase().replace(/’/g, "'") === label);
}

function spreadCollidingCoords<T>(
  layout: PlotLayout,
  items: readonly T[],
  getRaw: (item: T, idx: number) => { x: number; y: number },
  minDist = NODE_GAP,
): { item: T; cx: number; cy: number }[] {
  const placed: { item: T; cx: number; cy: number }[] = [];
  const minX = qX(layout, 0);
  const maxX = qX(layout, 100);
  const minY = qY(layout, 100);
  const maxY = qY(layout, 0);

  items.forEach((item, idx) => {
    const raw = getRaw(item, idx);
    let cx = Math.max(minX, Math.min(maxX, raw.x));
    let cy = Math.max(minY, Math.min(maxY, raw.y));

    for (let step = 0; step < 48; step += 1) {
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
  accent: string;
  quadLabels: readonly [string, string, string, string];
}

const SECTION_CONFIGS: readonly SectionConfig[] = [
  {
    kind: 'loot',
    title: 'Weapons · Values',
    subtitle: 'Core values ranked #1 upward against lived alignment.',
    metricLabel: 'Alignment',
    accent: '#f0c840',
    quadLabels: ['Realign Now', 'Living It', 'Hold Lightly', 'Steady Ground'],
  },
  {
    kind: 'essential',
    title: 'Armor · Needs',
    subtitle: 'Foundational needs ranked #1 upward against current sufficiency.',
    metricLabel: 'Sufficiency',
    accent: '#4a9ae8',
    quadLabels: ['Needs Attention', 'Well Supported', 'Monitor', 'Resourced'],
  },
] as const;

/**
 * One Inventory plot. CS-432: each node is a button in Tab order; Enter or Space, click and tap
 * all open the same item, and the editor returns focus to the node when it closes.
 */
function InventoryPlot({ cfg, items, onOpen }: {
  cfg: SectionConfig;
  items: readonly InventoryItem[];
  onOpen: (item: InventoryItem, from: Element) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(620);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => {
      const w = svg.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const layout = plotLayout(width);
  const rankIndexById = new Map(items.map((item, idx) => [item.id, idx]));
  const assessedItems = items.filter(
    (item): item is InventoryItem & { alignment: number } =>
      typeof item.alignment === 'number',
  );
  const xBounds = computeDisplayBounds(assessedItems.map((item) => item.alignment));
  const totalCount = items.length;
  const placedNodes = spreadCollidingCoords(layout, assessedItems, (item) => {
    const rankIdx = rankIndexById.get(item.id) ?? 0;
    const yPct = totalCount <= 1 ? 80 : 88 - (rankIdx / (totalCount - 1)) * 76;
    return {
      x: qX(layout, normalizeToPct(item.alignment, xBounds)),
      y: qY(layout, yPct),
    };
  });

  const { w, h, left, right, top, bottom } = layout;
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;
  const innerW = right - left;
  const innerH = bottom - top;
  const onKey = (item: InventoryItem) => (e: ReactKeyboardEvent<SVGGElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onOpen(item, e.currentTarget);
  };

  return (
    <svg
      ref={svgRef}
      className="cs-quadrant-svg"
      viewBox={`0 0 ${w} ${h}`}
      role="group"
      aria-label={`${cfg.title} quadrant`}
    >
      <rect x={left} y={top} width={innerW / 2} height={innerH / 2} fill={cfg.accent} fillOpacity={0.08} />
      <rect x={midX} y={top} width={innerW / 2} height={innerH / 2} fill="rgba(212,169,72,0.03)" />
      <rect x={left} y={top} width={innerW} height={innerH} fill="none" stroke="rgba(212, 169, 72, 0.28)" />
      <line x1={midX} y1={top} x2={midX} y2={bottom} stroke="rgba(212, 169, 72, 0.24)" strokeDasharray="4 4" />
      <line x1={left} y1={midY} x2={right} y2={midY} stroke="rgba(212, 169, 72, 0.24)" strokeDasharray="4 4" />

      <text x={left + 10} y={top + 21} fontSize={PLOT_FONT} fill={cfg.accent} fontWeight="700">
        {cfg.quadLabels[0]}
      </text>
      <text x={right - 10} y={top + 21} textAnchor="end" fontSize={PLOT_FONT} fill="#c8b48e" fontWeight="600">
        {cfg.quadLabels[1]}
      </text>
      <text x={left + 10} y={bottom - 9} fontSize={PLOT_FONT} fill="#9e8a67" fontWeight="600">
        {cfg.quadLabels[2]}
      </text>
      <text x={right - 10} y={bottom - 9} textAnchor="end" fontSize={PLOT_FONT} fill="#9e8a67" fontWeight="600">
        {cfg.quadLabels[3]}
      </text>

      <text x={left} y={h - 10} fontSize={PLOT_FONT} fill="#c8b48e">
        Lower ({xBounds.min}%)
      </text>
      <text x={right} y={h - 10} textAnchor="end" fontSize={PLOT_FONT} fill="#c8b48e">
        Higher {cfg.metricLabel} ({xBounds.max}%)
      </text>
      <text x={left - 8} y={top + 16} textAnchor="end" fontSize={PLOT_FONT} fill="#c8b48e">
        #1 Top
      </text>
      <text x={left - 8} y={bottom} textAnchor="end" fontSize={PLOT_FONT} fill="#c8b48e">
        #{Math.max(1, totalCount)} Low
      </text>

      {placedNodes.map(({ item, cx, cy }) => (
        <g
          key={item.id}
          className="cs-quad-node"
          role="button"
          tabIndex={0}
          aria-label={`Edit #${item.priority} ${inventoryLabel(item)}, ${cfg.metricLabel} ${item.alignment}%`}
          onClick={(e) => onOpen(item, e.currentTarget)}
          onKeyDown={onKey(item)}
          onFocus={() => setFocusedId(item.id)}
          onBlur={() => setFocusedId((id) => (id === item.id ? null : id))}
          style={{ cursor: 'pointer', outline: 'none' }}
        >
          <title>{`#${item.priority} ${inventoryLabel(item)} — ${cfg.metricLabel} ${item.alignment}%`}</title>
          {focusedId === item.id && (
            <circle cx={cx} cy={cy} r={NODE_R + 4} fill="none" stroke="#f2e5ca" strokeWidth={2} />
          )}
          <circle cx={cx} cy={cy} r={NODE_R} fill="#18110c" stroke={cfg.accent} strokeWidth={2} />
          <text x={cx} y={cy + 6} textAnchor="middle" fontSize={PLOT_FONT} fontWeight="700" fill="#f2e5ca">
            #{item.priority}
          </text>
        </g>
      ))}
    </svg>
  );
}

interface LinkedTarget {
  id: string;
  label: string;
  group: 'Skill' | 'Enemy' | 'Quest';
}

interface EditorState {
  gearArt?: InventoryItem['gearArt'];
  kind: InventoryKind;
  editingItem: InventoryItem | null;
  name: string;
  description: string;
  assessed: boolean;
  alignment: number;
  personalContext: string;
  linkedIds: string[];
}

export function InventoryView() {
  const {
    sheet,
    upsertInventoryItem,
    removeInventoryItem,
    reorderInventoryItem,
  } = useCatalogueView();

  const [gallery, setGallery] = useState<'item' | 'icon' | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [linksOpen, setLinksOpen] = useState(false);

  useEffect(() => {
    if (!editor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (gallery) setGallery(null);
        else if (linksOpen) setLinksOpen(false);
        else setEditor(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editor, gallery, linksOpen]);

  // CS-432: closing the editor puts focus back on the plot node or button that opened it.
  const opener = useRef<Element | null>(null);
  const editorOpen = editor !== null;
  useEffect(() => {
    if (editorOpen) return;
    const from = opener.current;
    opener.current = null;
    if ((from instanceof HTMLElement || from instanceof SVGElement) && from.isConnected) {
      from.focus({ preventScroll: true });
    }
  }, [editorOpen]);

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
    setLinksOpen(false);
    setGallery('item');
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

  const openEditEditor = (item: InventoryItem, forceAssess = false, from: Element | null = document.activeElement) => {
    opener.current = from;
    setLinksOpen(false);
    setGallery(null);
    const hasScore = typeof item.alignment === 'number';
    setEditor({
      kind: item.kind,
      editingItem: item,
      gearArt: item.gearArt,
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
    if (!editor || gallery) return;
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
      ...(editor.gearArt ? { gearArt: editor.gearArt } : {}),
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
    <div className="cs-inventory-view"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(430px, 100%), 1fr))',
        gap: '0.9rem',
        alignItems: 'start',
      }}
    >
      <div style={{ gridColumn: '1 / -1' }}>
        <InventoryPair onSelect={item => openEditEditor(item)} onAdd={openAddEditor} />
      </div>
      {SECTION_CONFIGS.map((cfg) => {
        const items = sheet.inventory
          .filter((item) => item.kind === cfg.kind)
          .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));

        const assessedCount = items.filter((item) => typeof item.alignment === 'number').length;
        const unassessedItems = items.filter(
          (item) => typeof item.alignment !== 'number',
        );

        return (
          <section
            key={cfg.kind}
            className="cs-panel"
            style={{ display: 'flex', flexDirection: 'column', gap: '0.68rem' }}
          >
            <h3 className="cs-gear-detail-heading" style={{ color: cfg.accent }}>
              {cfg.title}
              <small>{assessedCount} plotted · {unassessedItems.length} unassessed</small>
            </h3>

            <div className="cs-quadrant-wrap cs-gear-plot">
              <InventoryPlot cfg={cfg} items={items} onOpen={(item, from) => openEditEditor(item, false, from)} />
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
                      Assess #{item.priority} {inventoryLabel(item)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {items.length === 0 ? (
              <p className="cs-muted" style={{ margin: 0 }}>
                No items yet. Add one above.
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
                          {inventoryItemArt(item) && <img src={inventoryItemArt(item)} alt="" className="cs-gear-art" />}
                          <strong className="cs-inventory-name">
                            {inventoryLabel(item)}
                          </strong>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                          <button
                            type="button"
                            className="cs-btn"
                            aria-label={`Move ${inventoryLabel(item)} up`}
                            disabled={idx === 0}
                            style={{ fontSize: '0.74rem', padding: '0.14rem 0.4rem' }}
                            onClick={() => reorderInventoryItem(item.id, 'up')}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="cs-btn"
                            aria-label={`Move ${inventoryLabel(item)} down`}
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
            className="cs-modal cs-modal-wide cs-object-editor"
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
                  ? `Edit ${editor.kind === 'essential' ? 'Armor' : 'Weapon'}`
                  : `Add ${editor.kind === 'essential' ? 'Armor' : 'Weapon'}`}
              </strong>
              <button
                type="button"
                className="cs-btn"
                onClick={() => setEditor(null)}
              >
                Cancel
              </button>
            </div>

            <div className="cs-gear-preview">
              {inventoryItemArt(editor) && <img src={inventoryItemArt(editor)} alt="" />}
              <strong>{inventoryLabel(editor)}</strong>
              {!editor.editingItem && (
                <button type="button" className="cs-btn" aria-expanded={gallery === 'item'}
                  onClick={() => setGallery(gallery === 'item' ? null : 'item')}>
                  {gallery === 'item' ? (editor.name ? 'Back to details' : 'Custom item') : 'Browse gear'}
                </button>
              )}
              <button type="button" className="cs-btn" aria-expanded={gallery === 'icon'}
                onClick={() => setGallery(gallery === 'icon' ? null : 'icon')}>
                {gallery === 'icon' ? 'Back to details' : 'Choose icon'}
              </button>
            </div>
            {gallery ? (
              <div className="cs-gear-grid" role="group" aria-label={gallery === 'icon' ? 'Choose icon' : 'Choose gear'}>
                {coreItemsOfKind(editor.kind).map((piece) => {
                  if (gallery === 'item' && sheet.inventory.some(i =>
                    i.kind === editor.kind && heldCoreItem(i.kind, i.name) === piece)) return null;
                  const selected = gallery === 'icon' ? editor.gearArt === piece.icon
                    : coreItemFor(editor.kind, editor.name) === piece;
                  return (
                    <button type="button" key={piece.icon} aria-pressed={selected} title={piece.description}
                      onClick={() => {
                        const previous = coreItemFor(editor.kind, editor.name);
                        setEditor(gallery === 'icon' ? { ...editor, gearArt: piece.icon } : {
                          ...editor, name: piece.gearName, gearArt: undefined,
                          description: !editor.description.trim() || editor.description === previous?.description
                            ? piece.description : editor.description,
                        });
                        setGallery(null);
                      }}>
                      <img src={inventoryItemArt({ kind: editor.kind, name: piece.gearName })} alt="" />
                      {piece.gearName}
                    </button>
                  );
                })}
              </div>
            ) : (
              <>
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
                      .filter((c) => !sheet.inventory.some((i) => i.kind === c.kind && heldCoreItem(i.kind, i.name) === c))
                      .map((c) => (
                        <option key={c.icon} value={c.gearName} label={c.value} />
                      ))}
                  </datalist>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span className="cs-muted">Item icon</span>
                  <select
                    className="cs-input"
                    value={editor.gearArt ?? ''}
                    style={{ minWidth: 0, flex: 1 }}
                    onChange={(e) => setEditor({ ...editor, gearArt: e.target.value || undefined })}
                  >
                    <option value="">Automatic</option>
                    <option value="none">None</option>
                    {coreItemsOfKind(editor.kind).map((core) => (
                      <option key={core.icon} value={core.icon}>{core.gearName}</option>
                    ))}
                    {editor.kind === 'loot'
                      ? <option value="axe">Axe</option>
                      : <option value="plate">Plate</option>}
                  </select>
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

                <EditorPopout label={`Linked Skills, Enemies & Quests (${editor.linkedIds.length})`}
                  title="Linked Skills, Enemies & Quests" open={linksOpen} onOpenChange={setLinksOpen}>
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
                          aria-pressed={active}
                          onClick={() => toggleLinkedId(target.id)}
                        >
                          {target.group}: {target.label}
                        </button>
                      );
                    })}
                  </div>
                </EditorPopout>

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
              </>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
