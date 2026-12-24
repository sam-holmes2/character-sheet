import { textSize } from '../textSize';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  buildFeltSeries,
  buildTicks,
  categoryColor,
  FELT_ELEMENTS,
  feltBucketFor,
  isoToMs,
  lastDay,
  KEY_IMPORTANCE,
  LIFE_LANES,
  laneCategory,
  laneOf,
  msToIso,
  packTracks,
  TIMELINE_LEGEND,
  type FeltElement,
  type LifeLane,
  type Span,
} from '../../domain/lifeTimeline';
import { FOUR_ELEMENTS } from '../../domain/periodActivity';
import { makeId } from '../../domain/actions';
import type { LifePeriod, TimelineEvent } from '../../domain/types';
import { useCloseSaveUndo } from '../modals/useCloseSaveUndo';
import { ItemDialog, ItemHead, ItemWords } from '../components/ItemPage';
import { dropDraft, useKeptDraft } from '../useKeptDraft';
import { agoLabel, hoverDateLabel } from './timelineWords';
import { useSheetStore } from '../../state/useSheetStore';
import './timelineReading.css';

const DAY_MS = 86_400_000;
/** CS-433: every timeline label reads at 16px (timelineReading.css); layout below makes room for it. */
const LABEL_PX = 16;
const MIN_GUTTER = 96;
const TICK_Y = 20;
const NOW_Y = 42;
const AXIS_H = 50;
const TRACK_H = 24;
const LANE_PAD = 6;
const LANE_GAP = 4;
const MAX_TRACKS = 6;
const FELT_H = 124;
const FELT_ROW = 20;
const MIN_SPAN_MS = 3 * DAY_MS;
const VIEW_KEY = 'cs-story-timeline-view';
const SECTION_TRACKING = 0.16;
/** Lanes blurred in Sensitive mode: names and help-seeking are nobody else's business. */
const SENSITIVE_LANES = new Set<LifeLane>(['People', 'Getting help']);

type Preset = 'week' | 'month' | 'quarter' | 'year' | '5y' | 'life';
const PRESETS: { id: Preset; label: string; days: number }[] = [
  { id: 'week', label: 'Week', days: 7 },
  { id: 'month', label: 'Month', days: 31 },
  { id: 'quarter', label: 'Quarter', days: 92 },
  { id: 'year', label: 'Year', days: 365 },
  { id: '5y', label: '5 years', days: 365 * 5 },
  { id: 'life', label: 'Life', days: 0 },
];

interface View {
  startMs: number;
  endMs: number;
}

type Selection = { kind: 'event'; item: TimelineEvent } | { kind: 'period'; item: LifePeriod } | null;

interface PlacedItem {
  id: string;
  kind: 'event' | 'period';
  lane: LifeLane;
  x0: number;
  x1: number;
  label: string;
  showLabel: boolean;
  key: boolean;
  color: string;
  tooltip: string;
  event?: TimelineEvent;
  eventIndex?: number;
  period?: LifePeriod;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Rendered width of one line of label text; a generous estimate where canvas is missing (tests). */
function textWidth(text: string, family: string, weight = 400): number {
  if (measureCtx === undefined) measureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * LABEL_PX * 0.6;
  measureCtx.font = `${weight} ${LABEL_PX}px ${family}`;
  return measureCtx.measureText(text).width + 1;
}

function loadView(): View | null {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as View | null;
    return v && Number.isFinite(v.startMs) && Number.isFinite(v.endMs) && v.endMs > v.startMs ? v : null;
  } catch {
    return null;
  }
}

/** Life as a zoomable timeline: Chapters on top, Events by lane, Felt (Check-ins) below. */
export function LifeTimeline() {
  const { sheet, todayIso, applyOperations } = useSheetStore();
  const { lifePeriods, timelineEvents, journal } = sheet.story;
  const todayMs = isoToMs(todayIso);

  const lifeView = useMemo<View>(() => {
    // Life fits every period, event and journal entry (start and end), plus a margin past Now.
    const dates = [
      ...lifePeriods.flatMap((p) => [p.startDate, p.endDate ?? '']),
      ...timelineEvents.flatMap((e) => [e.date, e.endDate ?? '']),
      ...journal.map((j) => j.date),
    ]
      .filter(Boolean)
      .map(isoToMs)
      .filter(Number.isFinite);
    const first = dates.length ? Math.min(...dates) : todayMs - 365 * DAY_MS;
    const last = Math.max(todayMs, ...dates);
    const margin = Math.max(60 * DAY_MS, (last - first) * 0.03);
    return { startMs: first - margin, endMs: last + margin };
  }, [lifePeriods, timelineEvents, journal, todayMs]);

  const [view, setView] = useState<View>(() => loadView() ?? lifeView);
  const [back, setBack] = useState<View[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const { announce, node: undoNotice } = useCloseSaveUndo();
  const [width, setWidth] = useState(960);
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ ms: number; px: number; py: number } | null>(null);
  const [hoverItem, setHoverItem] = useState<{ label: string; sub: string } | null>(null);
  const drag = useRef<{ x: number; view: View; moved: boolean } | null>(null);
  const [fonts, setFonts] = useState({ body: 'Georgia, serif', display: 'Georgia, serif', epoch: 0 });

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    // Fill the panel exactly: a wider SVG is cropped by the panel and cuts labels at its edge.
    const ro = new ResizeObserver(() => setWidth(Math.max(240, el.clientWidth)));
    ro.observe(el);
    setWidth(Math.max(240, el.clientWidth));
    const css = getComputedStyle(el);
    const read = () =>
      setFonts((f) => ({
        body: css.getPropertyValue('--cs-font-body').trim() || f.body,
        display: css.getPropertyValue('--cs-font-display').trim() || f.display,
        epoch: f.epoch + 1,
      }));
    read();
    // Measure again once web fonts arrive, so label room matches the glyphs on screen.
    void document.fonts?.ready.then(read);
    return () => ro.disconnect();
  }, []);

  // The gutter fits the longest lane name (with a "+N" overflow count) and stays put on pan and zoom.
  const gutter = useMemo(() => {
    const lanes = new Set<string>([...lifePeriods.map(laneOf), ...timelineEvents.map(laneOf)]);
    const names = [...lanes].map((l) => textWidth(`${l} +99`, fonts.body));
    const felt = [...FOUR_ELEMENTS.map((e) => e.label), 'Reflections'].map((l) => textWidth(l, fonts.body));
    const sections = ['EVENTS', 'FELT'].map((l) => textWidth(l, fonts.display) + l.length * SECTION_TRACKING * LABEL_PX);
    return Math.ceil(Math.max(MIN_GUTTER, ...names, ...felt, ...sections) + 18);
  }, [lifePeriods, timelineEvents, fonts]);

  useEffect(() => {
    localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  }, [view]);

  const plotW = width - gutter - 14;
  const span = view.endMs - view.startMs;
  const pxPerDay = plotW / (span / DAY_MS);
  const x = (ms: number) => gutter +((ms - view.startMs) / span) * plotW;
  const maxSpan = Math.max(lifeView.endMs - lifeView.startMs, 400 * DAY_MS) * 1.4;

  const clampView = (v: View): View => {
    let s = Math.min(Math.max(v.endMs - v.startMs, MIN_SPAN_MS), maxSpan);
    if (!Number.isFinite(s)) s = MIN_SPAN_MS;
    const mid = (v.startMs + v.endMs) / 2;
    return { startMs: mid - s / 2, endMs: mid + s / 2 };
  };

  const jump = (next: View) => {
    setBack((b) => [...b.slice(-20), view]);
    setView(clampView(next));
  };

  const applyPreset = (p: Preset) => {
    if (p === 'life') {
      jump(lifeView);
      return;
    }
    const days = PRESETS.find((x) => x.id === p)!.days;
    const end = todayMs + Math.round(days * 0.15) * DAY_MS + DAY_MS;
    jump({ startMs: end - days * DAY_MS, endMs: end });
  };

  // Wheel zoom anchored on the cursor's date; needs a non-passive listener.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      setView((v) => {
        const s = v.endMs - v.startMs;
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          const d = ((e.shiftKey ? e.deltaY : e.deltaX) / plotW) * s;
          return { startMs: v.startMs + d, endMs: v.endMs + d };
        }
        const frac = Math.min(1, Math.max(0, (e.clientX - rect.left - gutter) / plotW));
        const anchor = v.startMs + frac * s;
        const next = Math.min(Math.max(s * Math.exp(e.deltaY * 0.0015), MIN_SPAN_MS), maxSpan);
        return { startMs: anchor - frac * next, endMs: anchor + (1 - frac) * next };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [plotW, maxSpan, gutter]);

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    drag.current = { x: e.clientX, view, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - (wrapRef.current?.getBoundingClientRect().top ?? r.top);
    setHover(px >= gutter ? { ms: view.startMs + ((px - gutter) / plotW) * (view.endMs - view.startMs), px, py } : null);
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 3) d.moved = true;
    if (!d.moved) return;
    const shift = (-dx / plotW) * (d.view.endMs - d.view.startMs);
    setView({ startMs: d.view.startMs + shift, endMs: d.view.endMs + shift });
  };
  const endHover = () => {
    setHover(null);
    setHoverItem(null);
    endDrag();
  };
  const endDrag = () => {
    setTimeout(() => (drag.current = null), 0);
  };
  const wasDrag = () => drag.current?.moved === true;

  // Level of detail: at life zoom only key events show; labels appear when there is room.
  const showAllEvents = pxPerDay >= 0.25;
  const placed = useMemo(() => {
    const byLane = new Map<LifeLane, PlacedItem[]>();
    const add = (item: PlacedItem) => {
      if (item.x1 < gutter - 40 || item.x0 > width + 40) return;
      const list = byLane.get(item.lane) ?? [];
      list.push(item);
      byLane.set(item.lane, list);
    };
    for (const p of lifePeriods) {
      const lane = laneOf(p);
      const x0 = x(isoToMs(p.startDate));
      const x1 = Math.max(x0 + 4, x(p.endDate ? isoToMs(lastDay(p.endDate)) + DAY_MS : todayMs + DAY_MS));
      // A bar label must fit inside the part of the bar on screen, or it stays hidden.
      const shownW = Math.min(x1, width) - Math.max(x0, gutter - 2);
      add({
        id: p.id,
        kind: 'period',
        lane,
        x0,
        x1,
        label: p.name,
        showLabel: shownW >= textWidth(p.name, fonts.body) + 12,
        key: (p.importance ?? 0) >= KEY_IMPORTANCE,
        color: categoryColor(p.category),
        tooltip: `${p.name} · ${p.startDate} to ${p.endDate ?? 'now'}${p.description ? `\n${p.description}` : ''}`,
        period: p,
      });
    }
    for (const [eventIndex, ev] of timelineEvents.entries()) {
      const key = (ev.importance ?? 0) >= KEY_IMPORTANCE;
      if (!showAllEvents && !key) continue;
      const lane = laneOf(ev);
      const cx = x(isoToMs(ev.date) + DAY_MS / 2);
      if (cx < gutter || cx > width) continue;
      add({
        id: ev.id,
        kind: 'event',
        lane,
        x0: cx - 5,
        x1: cx + 5,
        label: ev.title.length > 26 ? `${ev.title.slice(0, 25)}…` : ev.title,
        showLabel: false,
        key,
        color: categoryColor(ev.category),
        tooltip: `${ev.title} · ${ev.date}${ev.description ? `\n${ev.description}` : ''}`,
        event: ev,
        eventIndex,
      });
    }
    return byLane;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lifePeriods, timelineEvents, view, width, todayMs, gutter, fonts]);

  // Rows: Chapters band, then each lane with items, packed into tracks.
  let y = AXIS_H + 4;
  const rows: { lane: LifeLane; y: number; h: number; items: (PlacedItem & { track: number })[]; hidden: number }[] = [];
  for (const lane of LIFE_LANES) {
    const items = placed.get(lane);
    if (!items?.length) continue;
    // Pass 1: place marks without event labels so labels never push items out of view.
    const spans: Span[] = items.map((i) => ({ id: i.id, x0: i.x0, x1: i.kind === 'period' ? i.x1 : i.x0 + 10 }));
    const tracks = packTracks(spans);
    const shown = items.map((i) => ({ ...i, track: tracks.get(i.id) ?? 0 })).filter((i) => i.track < MAX_TRACKS);
    // Pass 2: show an event label only where it overlaps nothing on its track (key events first).
    const taken = new Map<number, { x0: number; x1: number }[]>();
    for (const i of shown) {
      const list = taken.get(i.track) ?? [];
      list.push({ x0: i.x0, x1: i.kind === 'period' ? i.x1 : i.x0 + 10 });
      taken.set(i.track, list);
    }
    const events = shown.filter((i) => i.kind === 'event').sort((a, b) => Number(b.key) - Number(a.key) || a.x0 - b.x0);
    for (const ev of events) {
      const want = { x0: ev.x0 + 11, x1: ev.x0 + 14 + textWidth(ev.label, fonts.body, ev.key ? 600 : 400) };
      const list = taken.get(ev.track) ?? [];
      // Labels never run past the plot's right edge, where they would be cut.
      ev.showLabel = want.x1 <= width - 4 && !list.some((o) => o.x0 < want.x1 + 4 && o.x1 > want.x0 - 2 && !(o.x0 === ev.x0));
      if (ev.showLabel) list.push(want);
    }
    const trackCount = Math.max(1, ...shown.map((i) => i.track + 1));
    const h = trackCount * TRACK_H + LANE_PAD * 2;
    rows.push({ lane, y, h, items: shown, hidden: items.length - shown.length });
    y += h + (lane === 'Chapters' ? 14 : LANE_GAP);
  }
  const eventsBottom = y;
  const feltTop = eventsBottom + 26;
  const height = feltTop + FELT_H + 18;

  // A tick label shows whole or not at all: never cut by the gutter or the right edge, never on its neighbour.
  const ticks = useMemo(() => {
    let lastEnd = -Infinity;
    return buildTicks(view.startMs, view.endMs, pxPerDay).map((t) => {
      const lx = x(t.ms) + 4;
      const end = lx + textWidth(t.label, fonts.body);
      const showLabel = lx >= gutter + 2 && end <= width - 4 && lx >= lastEnd + 10;
      if (showLabel) lastEnd = end;
      return { ...t, showLabel };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, pxPerDay, gutter, width, fonts]);
  const todayX = x(todayMs + DAY_MS / 2);
  const nowW = textWidth('Now', fonts.body, 700);
  // "Now" sits on its own row under the ticks; it flips left of the line near the right edge.
  const nowSide = todayX + 4 + nowW <= width - 4 ? todayX + 4 : todayX - 4 - nowW;
  const nowX = todayX < gutter || todayX > width || nowSide < gutter + 2 ? null : nowSide;
  const felt = useMemo(() => buildFeltSeries(sheet.checkInHistory, feltBucketFor(pxPerDay)), [sheet.checkInHistory, pxPerDay]);
  const feltY = (v: number) => feltTop + 8 + (1 - v / 100) * (FELT_H - 34);
  const feltPath = (key: FeltElement | 'legacy') =>
    felt
      .filter((p) => p[key] !== null)
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.ms).toFixed(1)},${feltY(p[key] as number).toFixed(1)}`)
      .join(' ');
  const reflections = journal.filter((j) => j.kind !== 'experience');

  const select = (item: PlacedItem) => {
    if (wasDrag()) return;
    setSelection(item.event ? { kind: 'event', item: item.event } : item.period ? { kind: 'period', item: item.period } : null);
  };

  const newDraft = (kind: 'event' | 'period') => {
    const lane: LifeLane = 'People';
    setSelection(
      kind === 'event'
        ? { kind, item: { id: makeId('le'), date: todayIso, title: '', category: laneCategory(lane), lane } }
        : { kind, item: { id: makeId('lp'), name: '', startDate: todayIso, category: laneCategory(lane), lane } },
    );
  };

  const spanLabel = (() => {
    const days = span / DAY_MS;
    if (days < 20) return `${Math.round(days)} days`;
    if (days < 120) return `${Math.round(days / 7)} weeks`;
    if (days < 900) return `${Math.round(days / 30.4)} months`;
    return `${(days / 365).toFixed(days < 3650 ? 1 : 0)} years`;
  })();

  /** Nothing at all to draw yet, so only the way to add the first thing shows. */
  const bare = !lifePeriods.length && !timelineEvents.length && !journal.length && !sheet.checkInHistory.length;

  return (
    <div className="cs-life-timeline" ref={wrapRef}>
      <div className="cs-life-toolbar">
        <div className="cs-life-presets" style={bare ? { display: 'none' } : undefined}>
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="cs-btn" onClick={() => applyPreset(p.id)}>
              {p.label}
            </button>
          ))}
          {back.length ? (
            <button type="button" className="cs-btn" onClick={() => { setView(back.at(-1)!); setBack((b) => b.slice(0, -1)); }}>
              ← Back
            </button>
          ) : null}
        </div>
        <span className="cs-life-span" aria-live="polite" style={bare ? { display: 'none' } : undefined}>
          {hover ? (
            <>
              <strong>{hoverDateLabel(hover.ms)}</strong> · {agoLabel(hover.ms, todayMs)}
            </>
          ) : (
            <>
              {msToIso(view.startMs)} to {msToIso(view.endMs)} · {spanLabel}
            </>
          )}
        </span>
        <div className="cs-life-presets">
          <button type="button" className="cs-btn" onClick={() => newDraft('event')}>+ Event</button>
          <button type="button" className="cs-btn" onClick={() => newDraft('period')}>+ Period</button>
        </div>
      </div>

      <ul className="cs-life-legend" aria-label="Event categories" style={{ display: bare ? 'none' : 'flex', flexWrap: 'wrap', gap: '4px 14px', margin: '0 2px 8px', padding: 0, listStyle: 'none', fontSize: textSize('0.85rem'), color: 'var(--cs-ink-dim)' }}>
        {TIMELINE_LEGEND.map((l) => (
          <li key={l.category} data-category={l.category} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <svg width={10} height={10} aria-hidden="true">
              <circle cx={5} cy={5} r={4.5} fill={l.color} />
            </svg>
            {l.label}
          </li>
        ))}
      </ul>

      {!lifePeriods.length && !timelineEvents.length ? (
        <p className="cs-life-empty">Add the first event or period of your story.</p>
      ) : null}

      <svg
        ref={svgRef}
        className="cs-life-svg"
        style={bare ? { display: 'none' } : undefined}
        width={width}
        height={height}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endHover}
        role="img"
        aria-label="Life timeline"
      >
        <defs>
          <clipPath id="cs-life-plot">
            <rect x={gutter} y={0} width={plotW + 14} height={height} />
          </clipPath>
        </defs>

        {/* Calendar rules and clickable labels */}
        <g clipPath="url(#cs-life-plot)">
          {ticks.map((t) => (
            <g key={t.ms}>
              <line x1={x(t.ms)} x2={x(t.ms)} y1={6} y2={height - 14} className="cs-life-rule" />
              {t.showLabel ? (
                <text
                  x={x(t.ms) + 4}
                  y={TICK_Y}
                  className="cs-life-tick"
                  onClick={() => !wasDrag() && jump({ startMs: t.ms, endMs: t.spanEndMs })}
                >
                  {t.label}
                </text>
              ) : null}
            </g>
          ))}
        </g>

        {/* Events: one row per life lane */}
        <text x={8} y={TICK_Y} className="cs-life-section">EVENTS</text>
        {rows.map((row) => (
          <g key={row.lane}>
            <rect x={0} y={row.y} width={width} height={row.h} className={row.lane === 'Chapters' ? 'cs-life-lane is-chapters' : 'cs-life-lane'} />
            <text x={8} y={row.y + row.h / 2 + 5.5} className="cs-life-lane-label">
              {row.lane}
              {row.hidden ? ` +${row.hidden}` : ''}
            </text>
            <g clipPath="url(#cs-life-plot)">
              {row.items.map((item) => {
                const top = row.y + LANE_PAD + item.track * TRACK_H;
                const isSelected = selection?.item.id === item.id;
                if (item.kind === 'period') {
                  const x0 = Math.max(item.x0, gutter - 2);
                  return (
                    <g
                      key={item.id}
                      className="cs-life-item cs-life-period"
                      data-id={item.id}
                      data-date={item.period?.startDate}
                      data-sensitive={SENSITIVE_LANES.has(row.lane) ? '' : undefined}
                      onClick={() => select(item)}
                      onPointerEnter={() => setHoverItem({ label: item.label, sub: item.tooltip.split('\n')[0].replace(`${item.label} · `, '') })}
                      onPointerLeave={() => setHoverItem(null)}
                    >
                      <rect
                        x={x0}
                        y={top + 1}
                        width={Math.max(4, item.x1 - x0)}
                        height={TRACK_H - 4}
                        rx={4}
                        fill={item.color}
                        fillOpacity={row.lane === 'Chapters' ? 0.34 : 0.24}
                        stroke={isSelected ? '#f2e5ca' : item.key ? '#f0c840' : item.color}
                        strokeOpacity={isSelected ? 1 : 0.8}
                        strokeWidth={isSelected || item.key ? 1.6 : 1}
                      />
                      {item.showLabel ? (
                        <text x={x0 + 6} y={top + TRACK_H / 2 + 5} className="cs-life-bar-label">
                          {item.label}
                        </text>
                      ) : null}
                    </g>
                  );
                }
                const cx = item.x0 + 5;
                const cy = top + TRACK_H / 2;
                return (
                  <g
                    key={item.id}
                    className="cs-life-item cs-life-event"
                    data-category={item.event?.category}
                    data-event-index={item.eventIndex}
                    data-id={item.id}
                    data-date={item.event?.date}
                    data-sensitive={SENSITIVE_LANES.has(row.lane) ? '' : undefined}
                    onClick={() => select(item)}
                    onPointerEnter={() => setHoverItem({ label: item.label, sub: item.tooltip.split('\n')[0].replace(`${item.label} · `, '') })}
                    onPointerLeave={() => setHoverItem(null)}
                  >
                    <circle cx={cx} cy={cy} r={item.key ? 5.5 : 4.5} fill={item.color} stroke={isSelected ? '#f2e5ca' : item.key ? '#e2563c' : 'none'} strokeWidth={2} />
                    {item.showLabel ? (
                      <text x={cx + 9} y={cy + 5.5} className={item.key ? 'cs-life-ev-label is-key' : 'cs-life-ev-label'}>
                        {item.label}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </g>
          </g>
        ))}

        {/* Felt: Check-in averages and reflections */}
        <text x={8} y={feltTop - 6} className="cs-life-section">FELT</text>
        <rect x={0} y={feltTop} width={width} height={FELT_H} className="cs-life-lane is-felt" />
        {FOUR_ELEMENTS.map((el, i) => (
          <text key={el.id} x={8} y={feltTop + FELT_ROW * (i + 1)} className="cs-life-lane-label" style={{ fill: el.color }}>
            {el.label}
          </text>
        ))}
        <text x={8} y={feltTop + FELT_H - 8} className="cs-life-lane-label">Reflections</text>
        <g clipPath="url(#cs-life-plot)">
          <line x1={gutter} x2={width} y1={feltY(50)} y2={feltY(50)} className="cs-life-mid" />
          {/* Pre-4-element history (Rest, Move, Nourish, Care only) as one faint dashed line */}
          <path d={feltPath('legacy')} className="cs-life-felt" style={{ stroke: '#8a8070', strokeDasharray: '3 3', opacity: 0.7 }} />
          {FOUR_ELEMENTS.map((el) => (
            <path key={el.id} d={feltPath(el.id as FeltElement)} className="cs-life-felt" style={{ stroke: el.color }} />
          ))}
          {felt.map((p) => (
            <g key={p.ms}>
              {FELT_ELEMENTS.map((id) => {
                const v = p[id];
                const el = FOUR_ELEMENTS.find((e) => e.id === id)!;
                return v !== null ? (
                  <circle key={id} cx={x(p.ms)} cy={feltY(v)} r={2.4} style={{ fill: el.color }}>
                    <title>{`${msToIso(p.ms)} · ${el.label}: ${Math.round(v)}`}</title>
                  </circle>
                ) : null;
              })}
              {p.legacy !== null ? (
                <circle cx={x(p.ms)} cy={feltY(p.legacy)} r={2} style={{ fill: '#8a8070' }}>
                  <title>{`${msToIso(p.ms)} · Earlier Check-in (before the 4 elements): ${Math.round(p.legacy)}`}</title>
                </circle>
              ) : null}
            </g>
          ))}
          {reflections.map((j) => (
            <circle key={j.id} cx={x(isoToMs(j.date) + DAY_MS / 2)} cy={feltTop + FELT_H - 13} r={3.5} className="cs-life-reflection" data-date={j.date}>
              <title>{`${j.date} · ${j.text.slice(0, 200)}`}</title>
            </circle>
          ))}
          {/* Today */}
          <line x1={todayX} x2={todayX} y1={TICK_Y + 6} y2={height - 14} className="cs-life-today" />
          {nowX !== null ? (
            <text x={nowX} y={NOW_Y} className="cs-life-tick cs-life-now">
              Now
            </text>
          ) : null}
        </g>
        {hover ? (
          <g pointerEvents="none">
            <line x1={hover.px} x2={hover.px} y1={AXIS_H - 6} y2={height - 14} className="cs-life-hover-line" />
          </g>
        ) : null}
      </svg>
      {hover && hoverItem ? (
        <div className="cs-life-hover-tip" style={{ left: Math.min(hover.px + 14, width - 260), top: hover.py + 14 }}>
          <strong>{hoverItem.label}</strong>
          <span>{hoverItem.sub}</span>
        </div>
      ) : null}
      <p className="cs-life-hint">Scroll to zoom, drag to move.</p>

      {selection ? (
        <StoryItemEditor
          key={selection.item.id}
          selection={selection}
          onClose={() => setSelection(null)}
          onAnnounce={announce}
          onSave={(sel) => {
            applyOperations([sel.kind === 'event' ? { type: 'upsertTimelineEvent', event: sel.item } : { type: 'upsertLifePeriod', period: sel.item }]);
            setSelection(null);
          }}
          onDelete={(sel) => {
            applyOperations([sel.kind === 'event' ? { type: 'removeTimelineEvent', eventId: sel.item.id } : { type: 'removeLifePeriod', periodId: sel.item.id }]);
            setSelection(null);
          }}
          exists={
            selection.kind === 'event'
              ? timelineEvents.some((e) => e.id === selection.item.id)
              : lifePeriods.some((p) => p.id === selection.item.id)
          }
        />
      ) : null}
      {undoNotice}
    </div>
  );
}

interface EditorProps {
  selection: NonNullable<Selection>;
  exists: boolean;
  onClose: () => void;
  onAnnounce: (text: string) => void;
  onSave: (sel: NonNullable<Selection>) => void;
  onDelete: (sel: NonNullable<Selection>) => void;
}

function StoryItemEditor({ selection, exists, onClose, onAnnounce, onSave, onDelete }: EditorProps) {
  const isEvent = selection.kind === 'event';
  const item = selection.item;
  const draftKey = `${selection.kind}:${exists ? item.id : 'new'}`;
  const saved = {
    title: isEvent ? (item as TimelineEvent).title : (item as LifePeriod).name,
    start: isEvent ? (item as TimelineEvent).date : (item as LifePeriod).startDate,
    end: (isEvent ? (item as TimelineEvent).endDate : (item as LifePeriod).endDate) ?? '',
    lane: laneOf(item) as LifeLane,
    description: item.description ?? '',
    key: (item.importance ?? 0) >= KEY_IMPORTANCE,
  };
  const [draft, setDraft] = useKeptDraft(draftKey, saved);
  const { title, start, end, lane, description, key } = draft;

  const save = () => {
    if (!title.trim() || !start) return;
    dropDraft(draftKey);
    const common = {
      category: laneCategory(lane),
      lane,
      description: description.trim() || undefined,
      importance: key ? KEY_IMPORTANCE : undefined,
      endDate: end || undefined,
    };
    onSave(
      isEvent
        ? { kind: 'event', item: { ...(item as TimelineEvent), ...common, title: title.trim(), date: start } }
        : { kind: 'period', item: { ...(item as LifePeriod), ...common, name: title.trim(), startDate: start } },
    );
  };

  /** Closing a changed one saves it, as everywhere else; a new one keeps its words for next time. */
  const close = () => {
    const changed = JSON.stringify(draft) !== JSON.stringify(saved);
    if (exists && changed && title.trim() && start) {
      onAnnounce(`Saved ${title.trim()}`);
      save();
    } else {
      if (!changed) dropDraft(draftKey);
      onClose();
    }
  };

  return (
    <ItemDialog label={isEvent ? 'event details' : 'period details'} onClose={close}>
      <ItemHead onClose={close}>{isEvent ? 'Life event' : 'Life period'}</ItemHead>
      <ItemWords name={title} onName={(text) => setDraft({ title: text })} nameLabel={isEvent ? 'Event' : 'Period'} autoFocus={!exists}
        description={description} onDescription={(text) => setDraft({ description: text })} placeholder="What happened"
        sensitive={SENSITIVE_LANES.has(lane)} />
      <div className="cs-item-fields">
        <label>
          {isEvent ? 'Date' : 'From'}
          <input className="cs-input" type="date" value={start} onChange={(e) => setDraft({ start: e.target.value })} />
        </label>
        <label>
          {isEvent ? 'Until (optional)' : 'To (blank = ongoing)'}
          <input className="cs-input" type="date" value={end} onChange={(e) => setDraft({ end: e.target.value })} />
        </label>
        <label>
          Lane
          <select className="cs-select" value={lane} onChange={(e) => setDraft({ lane: e.target.value as LifeLane })}>
            {LIFE_LANES.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label className="cs-item-tick">
          <input type="checkbox" checked={key} onChange={(e) => setDraft({ key: e.target.checked })} /> Key moment
        </label>
      </div>
      <div className="cs-item-more">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!title.trim() || !start} onClick={save}>Save</button>
        {exists ? (
          <button type="button" className="cs-btn cs-btn-danger" onClick={() => { dropDraft(draftKey); onDelete(selection); }}>Delete</button>
        ) : null}
      </div>
    </ItemDialog>
  );
}
