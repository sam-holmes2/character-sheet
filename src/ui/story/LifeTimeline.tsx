import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  buildFeltSeries,
  buildTicks,
  FELT_ELEMENTS,
  feltBucketFor,
  isoToMs,
  KEY_IMPORTANCE,
  LIFE_LANES,
  laneCategory,
  laneOf,
  msToIso,
  packTracks,
  type FeltElement,
  type LifeLane,
  type Span,
} from '../../domain/lifeTimeline';
import { FOUR_ELEMENTS } from '../../domain/periodActivity';
import { makeId } from '../../domain/actions';
import type { LifePeriod, TimelineCategory, TimelineEvent } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';

const DAY_MS = 86_400_000;
const GUTTER = 112;
const AXIS_H = 28;
const TRACK_H = 20;
const LANE_PAD = 6;
const MAX_TRACKS = 6;
const FELT_H = 100;
const MIN_SPAN_MS = 3 * DAY_MS;
const VIEW_KEY = 'cs-story-timeline-view';
const CHAR_W = 6.4;
/** Lanes blurred in Sensitive mode: names and help-seeking are nobody else's business. */
const SENSITIVE_LANES = new Set<LifeLane>(['People', 'Getting help']);

const CATEGORY_COLOR: Record<TimelineCategory, string> = {
  air: '#8fa3c4',
  work: '#d4a948',
  foundation: '#6fbf4a',
  pursuits: '#b684ff',
};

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
  period?: LifePeriod;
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
function hoverDateLabel(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** "3 years 2 months ago", "5 days ago", "in 4 months" (cs-legacy style). */
export function agoLabel(ms: number, nowMs: number): string {
  const future = ms > nowMs;
  const a = new Date(Math.min(ms, nowMs));
  const b = new Date(Math.max(ms, nowMs));
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months -= 1;
  const years = Math.floor(months / 12);
  months %= 12;
  const days = Math.round((b.getTime() - a.getTime()) / 86_400_000);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const body =
    years > 0
      ? `${plural(years, 'year')}${months ? ` ${plural(months, 'month')}` : ''}`
      : months > 0
        ? plural(months, 'month')
        : days === 0
          ? 'today'
          : plural(days, 'day');
  if (body === 'today') return 'today';
  return future ? `in ${body}` : `${body} ago`;
}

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
  const [width, setWidth] = useState(960);
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ ms: number; px: number; py: number } | null>(null);
  const [hoverItem, setHoverItem] = useState<{ label: string; sub: string } | null>(null);
  const drag = useRef<{ x: number; view: View; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(480, el.clientWidth)));
    ro.observe(el);
    setWidth(Math.max(480, el.clientWidth));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  }, [view]);

  const plotW = width - GUTTER - 14;
  const span = view.endMs - view.startMs;
  const pxPerDay = plotW / (span / DAY_MS);
  const x = (ms: number) => GUTTER + ((ms - view.startMs) / span) * plotW;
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
        const frac = Math.min(1, Math.max(0, (e.clientX - rect.left - GUTTER) / plotW));
        const anchor = v.startMs + frac * s;
        const next = Math.min(Math.max(s * Math.exp(e.deltaY * 0.0015), MIN_SPAN_MS), maxSpan);
        return { startMs: anchor - frac * next, endMs: anchor + (1 - frac) * next };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [plotW, maxSpan]);

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    drag.current = { x: e.clientX, view, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - (wrapRef.current?.getBoundingClientRect().top ?? r.top);
    setHover(px >= GUTTER ? { ms: view.startMs + ((px - GUTTER) / plotW) * (view.endMs - view.startMs), px, py } : null);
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
      if (item.x1 < GUTTER - 40 || item.x0 > width + 40) return;
      const list = byLane.get(item.lane) ?? [];
      list.push(item);
      byLane.set(item.lane, list);
    };
    for (const p of lifePeriods) {
      const lane = laneOf(p);
      const x0 = x(isoToMs(p.startDate));
      const x1 = Math.max(x0 + 4, x(p.endDate ? isoToMs(p.endDate) + DAY_MS : todayMs + DAY_MS));
      const labelW = p.name.length * CHAR_W + 10;
      add({
        id: p.id,
        kind: 'period',
        lane,
        x0,
        x1,
        label: p.name,
        showLabel: x1 - x0 >= labelW,
        key: (p.importance ?? 0) >= KEY_IMPORTANCE,
        color: CATEGORY_COLOR[p.category],
        tooltip: `${p.name} · ${p.startDate} to ${p.endDate ?? 'now'}${p.description ? `\n${p.description}` : ''}`,
        period: p,
      });
    }
    for (const ev of timelineEvents) {
      const key = (ev.importance ?? 0) >= KEY_IMPORTANCE;
      if (!showAllEvents && !key) continue;
      const lane = laneOf(ev);
      const cx = x(isoToMs(ev.date) + DAY_MS / 2);
      if (cx < GUTTER || cx > width) continue;
      add({
        id: ev.id,
        kind: 'event',
        lane,
        x0: cx - 5,
        x1: cx + 5,
        label: ev.title.length > 26 ? `${ev.title.slice(0, 25)}…` : ev.title,
        showLabel: false,
        key,
        color: CATEGORY_COLOR[ev.category],
        tooltip: `${ev.title} · ${ev.date}${ev.description ? `\n${ev.description}` : ''}`,
        event: ev,
      });
    }
    return byLane;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lifePeriods, timelineEvents, view, width, todayMs]);

  // Rows: Chapters band, then each lane with items, packed into tracks.
  let y = AXIS_H + 6;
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
      const want = { x0: ev.x0 + 11, x1: ev.x0 + 14 + ev.label.length * CHAR_W };
      const list = taken.get(ev.track) ?? [];
      ev.showLabel = !list.some((o) => o.x0 < want.x1 + 4 && o.x1 > want.x0 - 2 && !(o.x0 === ev.x0));
      if (ev.showLabel) list.push(want);
    }
    const trackCount = Math.max(1, ...shown.map((i) => i.track + 1));
    const h = trackCount * TRACK_H + LANE_PAD * 2;
    rows.push({ lane, y, h, items: shown, hidden: items.length - shown.length });
    y += h + (lane === 'Chapters' ? 14 : 2);
  }
  const eventsBottom = y;
  const feltTop = eventsBottom + 22;
  const height = feltTop + FELT_H + 18;

  const ticks = useMemo(() => buildTicks(view.startMs, view.endMs, pxPerDay), [view, pxPerDay]);
  const felt = useMemo(() => buildFeltSeries(sheet.checkInHistory, feltBucketFor(pxPerDay)), [sheet.checkInHistory, pxPerDay]);
  const feltY = (v: number) => feltTop + 8 + (1 - v / 100) * (FELT_H - 26);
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

  return (
    <div className="cs-life-timeline" ref={wrapRef}>
      <div className="cs-life-toolbar">
        <div className="cs-life-presets">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="cs-btn" onClick={() => applyPreset(p.id)}>
              {p.label}
            </button>
          ))}
          <button type="button" className="cs-btn" disabled={!back.length} onClick={() => { setView(back.at(-1)!); setBack((b) => b.slice(0, -1)); }}>
            ← Back
          </button>
        </div>
        <span className="cs-life-span" aria-live="polite">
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

      {!lifePeriods.length && !timelineEvents.length ? (
        <p className="cs-life-empty">No Story yet. Add an Event or Period, or import your life timeline from Data.</p>
      ) : null}

      <svg
        ref={svgRef}
        className="cs-life-svg"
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
            <rect x={GUTTER} y={0} width={plotW + 14} height={height} />
          </clipPath>
        </defs>

        {/* Calendar rules and clickable labels */}
        <g clipPath="url(#cs-life-plot)">
          {ticks.map((t) => (
            <g key={t.ms}>
              <line x1={x(t.ms)} x2={x(t.ms)} y1={AXIS_H - 6} y2={height - 14} className="cs-life-rule" />
              <text
                x={x(t.ms) + 4}
                y={AXIS_H - 10}
                className="cs-life-tick"
                onClick={() => !wasDrag() && jump({ startMs: t.ms, endMs: t.spanEndMs })}
              >
                {t.label}
              </text>
            </g>
          ))}
        </g>

        {/* Events: one row per life lane */}
        <text x={8} y={AXIS_H - 10} className="cs-life-section">EVENTS</text>
        {rows.map((row) => (
          <g key={row.lane}>
            <rect x={0} y={row.y} width={width} height={row.h} className={row.lane === 'Chapters' ? 'cs-life-lane is-chapters' : 'cs-life-lane'} />
            <text x={8} y={row.y + row.h / 2 + 4} className="cs-life-lane-label">
              {row.lane}
              {row.hidden ? ` +${row.hidden}` : ''}
            </text>
            <g clipPath="url(#cs-life-plot)">
              {row.items.map((item) => {
                const top = row.y + LANE_PAD + item.track * TRACK_H;
                const isSelected = selection?.item.id === item.id;
                if (item.kind === 'period') {
                  const x0 = Math.max(item.x0, GUTTER - 2);
                  return (
                    <g
                      key={item.id}
                      className="cs-life-item"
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
                        <text x={x0 + 6} y={top + TRACK_H / 2 + 3.5} className="cs-life-bar-label">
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
                    className="cs-life-item"
                    data-sensitive={SENSITIVE_LANES.has(row.lane) ? '' : undefined}
                    onClick={() => select(item)}
                    onPointerEnter={() => setHoverItem({ label: item.label, sub: item.tooltip.split('\n')[0].replace(`${item.label} · `, '') })}
                    onPointerLeave={() => setHoverItem(null)}
                  >
                    <circle cx={cx} cy={cy} r={item.key ? 5.5 : 4.5} fill={item.color} stroke={isSelected ? '#f2e5ca' : item.key ? '#e2563c' : 'none'} strokeWidth={2} />
                    {item.showLabel ? (
                      <text x={cx + 9} y={cy + 4} className={item.key ? 'cs-life-ev-label is-key' : 'cs-life-ev-label'}>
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
          <text key={el.id} x={8} y={feltTop + 16 + i * 15} className="cs-life-lane-label" style={{ fill: el.color }}>
            {el.label}
          </text>
        ))}
        <text x={8} y={feltTop + FELT_H - 10} className="cs-life-lane-label">Reflections</text>
        <g clipPath="url(#cs-life-plot)">
          <line x1={GUTTER} x2={width} y1={feltY(50)} y2={feltY(50)} className="cs-life-mid" />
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
            <circle key={j.id} cx={x(isoToMs(j.date) + DAY_MS / 2)} cy={feltTop + FELT_H - 13} r={3.5} className="cs-life-reflection">
              <title>{`${j.date} · ${j.text.slice(0, 200)}`}</title>
            </circle>
          ))}
          {/* Today */}
          <line x1={x(todayMs + DAY_MS / 2)} x2={x(todayMs + DAY_MS / 2)} y1={AXIS_H - 6} y2={height - 14} className="cs-life-today" />
          <text x={x(todayMs + DAY_MS / 2) + 4} y={AXIS_H + 4} className="cs-life-tick" style={{ fill: 'var(--cs-quest-gold)', fontWeight: 700 }}>
            Now
          </text>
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
      <p className="cs-life-hint">Scroll to zoom, drag to pan, click a date to drill in, click anything to edit.</p>

      {selection ? (
        <StoryItemEditor
          key={selection.item.id}
          selection={selection}
          onClose={() => setSelection(null)}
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
    </div>
  );
}

interface EditorProps {
  selection: NonNullable<Selection>;
  exists: boolean;
  onClose: () => void;
  onSave: (sel: NonNullable<Selection>) => void;
  onDelete: (sel: NonNullable<Selection>) => void;
}

function StoryItemEditor({ selection, exists, onClose, onSave, onDelete }: EditorProps) {
  const isEvent = selection.kind === 'event';
  const item = selection.item;
  const [title, setTitle] = useState(isEvent ? (item as TimelineEvent).title : (item as LifePeriod).name);
  const [start, setStart] = useState(isEvent ? (item as TimelineEvent).date : (item as LifePeriod).startDate);
  const [end, setEnd] = useState((isEvent ? (item as TimelineEvent).endDate : (item as LifePeriod).endDate) ?? '');
  const [lane, setLane] = useState<LifeLane>(laneOf(item));
  const [description, setDescription] = useState(item.description ?? '');
  const [key, setKey] = useState((item.importance ?? 0) >= KEY_IMPORTANCE);

  const save = () => {
    if (!title.trim() || !start) return;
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

  return (
    <div className="cs-life-editor">
      <div className="cs-life-editor-grid">
        <label>
          {isEvent ? 'Event' : 'Period'}
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!exists} />
        </label>
        <label>
          {isEvent ? 'Date' : 'From'}
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          {isEvent ? 'Until (optional)' : 'To (blank = ongoing)'}
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label>
          Lane
          <select value={lane} onChange={(e) => setLane(e.target.value as LifeLane)}>
            {LIFE_LANES.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label className="cs-life-editor-key">
          <input type="checkbox" checked={key} onChange={(e) => setKey(e.target.checked)} /> Key moment
        </label>
      </div>
      <textarea value={description} placeholder="What happened" onChange={(e) => setDescription(e.target.value)} rows={2} />
      <div className="cs-life-editor-actions">
        <button type="button" className="cs-btn cs-btn-gold" onClick={save}>Save</button>
        {exists ? (
          <button type="button" className="cs-btn" onClick={() => onDelete(selection)}>Delete</button>
        ) : null}
        <button type="button" className="cs-btn" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
