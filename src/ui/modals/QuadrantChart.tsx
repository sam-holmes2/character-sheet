import './quadrantChart.css';
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * CS-431: the Skill and Enemy quadrants. The SVG's user units are screen pixels (the CS-432 method), so
 * every label reads at CHART_FONT CSS px at any panel width and the whole chart stays in view. Nodes are
 * portraits; a name shows under a portrait only where it fits clear of everything else. Hover, keyboard
 * focus or a first tap opens a callout with the name and both scores; click, Enter or Space, or a second
 * tap opens the matching entry.
 */
export const CHART_FONT = 16;
const NODE_R = 22;
const LABEL_GAP = 4;
const LINE = 20;

export interface QuadrantPoint {
  id: string;
  name: string;
  /** Both values, e.g. `Mastery 62% · Importance 80%`. */
  scores: string;
  art: string;
  ring: string;
  /** 0 to 100 along each axis; 100 is right and top. */
  x: number;
  y: number;
}

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const hits = (a: Box, b: Box) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 0;
const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));

let canvas: HTMLCanvasElement | null = null;
/** Rendered width of a 16px label in the chart's font; a wide serif estimate where canvas is missing. */
function measure(text: string, weight: number, family: string): number {
  try {
    canvas ??= document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = `${weight} ${CHART_FONT}px ${family}`;
      return Math.ceil(ctx.measureText(text).width) + 2;
    }
  } catch {
    /* jsdom */
  }
  return Math.ceil(text.length * CHART_FONT * 0.6);
}

export interface QuadrantLayout {
  w: number;
  h: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function quadrantLayout(width: number, yLabelWidth: number): QuadrantLayout {
  const w = width;
  const h = Math.round(Math.min(520, Math.max(320, w * 0.55)));
  return { w, h, left: Math.ceil(yLabelWidth) + 14, right: w - 12, top: 10, bottom: h - 36 };
}

/**
 * Places each portrait at its true spot or the nearest free one, clear of corner names and other
 * portraits, then keeps a name under (or over) a portrait only where it collides with nothing.
 */
export function placeQuadrant(
  layout: QuadrantLayout,
  points: readonly QuadrantPoint[],
  corners: readonly Box[],
  width: (text: string) => number,
): { point: QuadrantPoint; cx: number; cy: number; label: Box | null }[] {
  const { left, right, top, bottom } = layout;
  const minX = left + NODE_R + 4;
  const maxX = right - NODE_R - 4;
  const minY = top + NODE_R + 4;
  const maxY = bottom - NODE_R - 4;
  const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  const ring = (cx: number, cy: number): Box => ({ x1: cx - NODE_R - 3, y1: cy - NODE_R - 3, x2: cx + NODE_R + 3, y2: cy + NODE_R + 3 });

  const nodes: { point: QuadrantPoint; cx: number; cy: number; box: Box }[] = [];
  for (const point of points) {
    const rx = minX + (Math.max(0, Math.min(100, point.x)) / 100) * (maxX - minX);
    const ry = maxY - (Math.max(0, Math.min(100, point.y)) / 100) * (maxY - minY);
    let best = { cx: clampX(rx), cy: clampY(ry), cost: Number.POSITIVE_INFINITY };
    for (let step = 0; step < 480; step += 1) {
      const angle = step * 2.39996; // golden-angle spiral
      const radius = step === 0 ? 0 : 4 + Math.sqrt(step) * 9;
      const cx = clampX(rx + Math.cos(angle) * radius);
      const cy = clampY(ry + Math.sin(angle) * radius);
      const box = ring(cx, cy);
      let cost = 0;
      for (const c of corners) cost += area(box, c);
      for (const n of nodes) cost += area(box, n.box);
      if (cost < best.cost) best = { cx, cy, cost };
      if (cost === 0) break;
    }
    nodes.push({ point, cx: best.cx, cy: best.cy, box: ring(best.cx, best.cy) });
  }

  const shown: Box[] = [];
  return nodes.map(({ point, cx, cy }) => {
    const half = width(point.name) / 2 + 2;
    const options: Box[] = [
      { x1: cx - half, y1: cy + NODE_R + LABEL_GAP, x2: cx + half, y2: cy + NODE_R + LABEL_GAP + LINE },
      { x1: cx - half, y1: cy - NODE_R - LABEL_GAP - LINE, x2: cx + half, y2: cy - NODE_R - LABEL_GAP },
    ];
    const label =
      options.find(
        (b) =>
          b.x1 >= left + 2 &&
          b.x2 <= right - 2 &&
          b.y1 >= top + 2 &&
          b.y2 <= bottom - 2 &&
          !corners.some((c) => hits(b, c)) &&
          !nodes.some((n) => hits(b, n.box)) &&
          !shown.some((s) => hits(b, s)),
      ) ?? null;
    if (label) shown.push(label);
    return { point, cx, cy, label };
  });
}

export function QuadrantChart({
  label,
  points,
  xLabelLow,
  xLabelHigh,
  yLabelLow,
  yLabelHigh,
  quadLabels,
  accent,
  onOpen,
}: {
  label: string;
  points: readonly QuadrantPoint[];
  xLabelLow: string;
  xLabelHigh: string;
  yLabelLow: string;
  yLabelHigh: string;
  quadLabels: readonly [string, string, string, string];
  accent: string;
  onOpen: (id: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 900, family: 'serif' });
  const [active, setActive] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const lastPointer = useRef<string>('mouse');
  const shownAtPress = useRef<string | null>(null);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const read = () => {
      const width = svg.getBoundingClientRect().width;
      if (width > 0) setSize({ width, family: getComputedStyle(svg).fontFamily || 'serif' });
    };
    read();
    // Web fonts change label widths once they land.
    void document.fonts?.ready.then(read);
    // A press anywhere outside the chart closes a tapped callout.
    const outside = (e: PointerEvent) => {
      if (!svg.contains(e.target as Node)) setActive(null);
    };
    document.addEventListener('pointerdown', outside, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(svg);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      observer?.disconnect();
    };
  }, []);

  const textW = (text: string, weight = 600) => measure(text, weight, size.family);
  const layout = quadrantLayout(size.width, Math.max(textW(yLabelLow, 400), textW(yLabelHigh, 400)));
  const { w, h, left, right, top, bottom } = layout;
  const cornerW = quadLabels.map((q, i) => textW(q, i === 0 ? 700 : 600) + 22);
  const corners: Box[] = [
    { x1: left, y1: top, x2: left + cornerW[0]!, y2: top + 30 },
    { x1: right - cornerW[1]!, y1: top, x2: right, y2: top + 30 },
    { x1: left, y1: bottom - 30, x2: left + cornerW[2]!, y2: bottom },
    { x1: right - cornerW[3]!, y1: bottom - 30, x2: right, y2: bottom },
  ];
  const placed = placeQuadrant(layout, points, corners, (t) => textW(t));
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;
  const shownId = focused ?? active;
  const callout = placed.find((p) => p.point.id === shownId);

  const onKey = (id: string) => (e: ReactKeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(id);
    } else if (e.key === 'Escape' && active) {
      setActive(null);
    }
  };
  const onClick = (id: string) => () => {
    // A first tap shows the name and scores; a second tap, or any mouse click, opens the entry.
    if (lastPointer.current === 'touch' && shownAtPress.current !== id) {
      setActive(id);
      return;
    }
    onOpen(id);
  };
  const notePointer = (e: ReactPointerEvent) => {
    lastPointer.current = e.pointerType;
  };

  let bubble: { x: number; y: number; bw: number; name: string; scores: string; id: string } | null = null;
  if (callout) {
    const bw = Math.max(textW(callout.point.name, 700), textW(callout.point.scores, 400)) + 20;
    const bh = LINE * 2 + 14;
    const x = Math.max(4, Math.min(w - bw - 4, callout.cx - bw / 2));
    const above = callout.cy - NODE_R - 8 - bh;
    const y = above >= 2 ? above : callout.cy + NODE_R + 8;
    bubble = { x, y, bw, name: callout.point.name, scores: callout.point.scores, id: callout.point.id };
  }

  return (
    <div className="cs-quadrant-wrap cs-quadrant-chart">
      <svg
        ref={svgRef}
        className="cs-quadrant-svg"
        viewBox={`0 0 ${w} ${h}`}
        role="group"
        aria-label={label}
        onPointerDown={(e) => {
          notePointer(e);
          if (e.target === e.currentTarget || (e.target as Element).closest('.cs-quad-node') === null) setActive(null);
        }}
      >
        <rect x={left} y={top} width={(right - left) / 2} height={(bottom - top) / 2} fill={accent} fillOpacity={0.07} />
        <rect x={midX} y={top} width={(right - left) / 2} height={(bottom - top) / 2} fill="rgba(212,169,72,0.03)" />
        <rect x={left} y={top} width={right - left} height={bottom - top} fill="none" stroke="rgba(212, 169, 72, 0.28)" />
        <line x1={midX} y1={top} x2={midX} y2={bottom} stroke="rgba(212, 169, 72, 0.24)" strokeDasharray="4 4" />
        <line x1={left} y1={midY} x2={right} y2={midY} stroke="rgba(212, 169, 72, 0.24)" strokeDasharray="4 4" />

        <text x={left + 10} y={top + 21} fontSize={CHART_FONT} fill={accent} fontWeight="700">{quadLabels[0]}</text>
        <text x={right - 10} y={top + 21} textAnchor="end" fontSize={CHART_FONT} fill="#c8b48e" fontWeight="600">{quadLabels[1]}</text>
        <text x={left + 10} y={bottom - 9} fontSize={CHART_FONT} fill="#b4a07c" fontWeight="600">{quadLabels[2]}</text>
        <text x={right - 10} y={bottom - 9} textAnchor="end" fontSize={CHART_FONT} fill="#b4a07c" fontWeight="600">{quadLabels[3]}</text>

        <text x={left} y={h - 10} fontSize={CHART_FONT} fill="#c8b48e">{xLabelLow}</text>
        <text x={right} y={h - 10} textAnchor="end" fontSize={CHART_FONT} fill="#c8b48e">{xLabelHigh}</text>
        <text x={left - 8} y={top + 16} textAnchor="end" fontSize={CHART_FONT} fill="#c8b48e">{yLabelHigh}</text>
        <text x={left - 8} y={bottom} textAnchor="end" fontSize={CHART_FONT} fill="#c8b48e">{yLabelLow}</text>

        <defs>
          {placed.map(({ point, cx, cy }) => (
            <clipPath key={point.id} id={`clip-q-${point.id}`}>
              <circle cx={cx} cy={cy} r={NODE_R - 3} />
            </clipPath>
          ))}
        </defs>
        {placed.map(({ point, cx, cy, label: nameBox }) => (
          <g
            key={point.id}
            className="cs-quad-node"
            role="button"
            tabIndex={0}
            aria-label={`Open ${point.name}, ${point.scores}`}
            data-id={point.id}
            onPointerDown={() => {
              shownAtPress.current = shownId;
            }}
            onClick={onClick(point.id)}
            onKeyDown={onKey(point.id)}
            onMouseEnter={() => {
              if (lastPointer.current !== 'touch') setActive(point.id);
            }}
            onMouseLeave={() => setActive((id) => (id === point.id && lastPointer.current !== 'touch' ? null : id))}
            onFocus={() => setFocused(point.id)}
            onBlur={() => setFocused((id) => (id === point.id ? null : id))}
            style={{ cursor: 'pointer', outline: 'none' }}
          >
            {focused === point.id && <circle cx={cx} cy={cy} r={NODE_R + 4} fill="none" stroke="#f2e5ca" strokeWidth={2} />}
            <circle cx={cx} cy={cy} r={NODE_R} fill="#18110c" stroke={point.ring} strokeWidth={2.5} />
            <image
              href={point.art}
              x={cx - (NODE_R - 3)}
              y={cy - (NODE_R - 3)}
              width={(NODE_R - 3) * 2}
              height={(NODE_R - 3) * 2}
              clipPath={`url(#clip-q-${point.id})`}
              preserveAspectRatio="xMidYMid slice"
            />
            {nameBox && (
              <text
                className="cs-quad-name"
                x={cx}
                y={nameBox.y2 - 5}
                textAnchor="middle"
                fontSize={CHART_FONT}
                fontWeight="600"
                fill="#f2e5ca"
                style={{ paintOrder: 'stroke', stroke: '#130d09', strokeWidth: 4 }}
              >
                {point.name}
              </text>
            )}
          </g>
        ))}
        {bubble && (
          // The callout never takes a press, so portraits under it stay reachable.
          <g className="cs-quad-callout" data-id={bubble.id} aria-hidden="true" style={{ pointerEvents: 'none' }}>
            <rect x={bubble.x} y={bubble.y} width={bubble.bw} height={LINE * 2 + 14} rx={6} fill="#130d09" fillOpacity={0.96} stroke={accent} />
            <text x={bubble.x + 10} y={bubble.y + 5 + LINE - 4} fontSize={CHART_FONT} fontWeight="700" fill="#f2e5ca">{bubble.name}</text>
            <text x={bubble.x + 10} y={bubble.y + 5 + LINE * 2 - 2} fontSize={CHART_FONT} fill="#e0cfa9">{bubble.scores}</text>
          </g>
        )}
      </svg>
    </div>
  );
}
