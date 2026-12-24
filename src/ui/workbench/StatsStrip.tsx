import { textSize } from '../textSize';
import { useEffect, useMemo, useState } from 'react';
import {
  LocalDevWordCountAdapter,
  buildRecentDateRange,
  mergeSheetWritingIntoDailyCounts,
  type DailyWordCountEntry,
  type WordHarnessId,
} from '../../adapters/wordCount';
import { addDaysIso } from '../../domain/belts';
import type { MeasureId } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { Tooltip } from '../components/Tooltip';
import { SECTION_EMBLEMS } from '../format';
import { useCapabilities } from '../capabilities';

interface StatsStripProps {
  onOpenDomain?: () => void;
}

const GAMEPLAY_IDS: readonly MeasureId[] = ['rest', 'move', 'nourish', 'care'];
const VITALS_IDS: readonly MeasureId[] = ['clarity', 'energy', 'health', 'connection'];

const HARNESS_META: readonly { id: WordHarnessId; label: string; color: string }[] = [
  { id: 'antigravity', label: 'Other AI', color: '#6ec4e8' },
  { id: 'claude', label: 'Claude', color: '#e08e5a' },
  { id: 'codex', label: 'Codex', color: '#72cf8d' },
  { id: 'journal', label: 'Journal', color: '#d4a948' },
];

function avgMeasures(measures: Partial<Record<MeasureId, number>>, keys: readonly MeasureId[]): number | null {
  const vals = keys
    .map((k) => measures[k])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (vals.length === 0) return null;
  const sum = vals.reduce((acc, v) => acc + v, 0);
  return Math.round(sum / vals.length);
}

export function StatsStrip({ onOpenDomain }: StatsStripProps = {}) {
  const { sheet, todayIso } = useSheetStore();
  const caps = useCapabilities();
  const [rawWordDays, setRawWordDays] = useState<DailyWordCountEntry[]>(() =>
    buildRecentDateRange(todayIso, 7).map((date) => ({ date, total: 0, byHarness: {} })),
  );

  useEffect(() => {
    if (!caps.wordCounts) return;
    let active = true;
    const range = buildRecentDateRange(todayIso, 7);
    const adapter = new LocalDevWordCountAdapter();
    void adapter.fetchDailyWordCounts(range).then((days) => {
      if (active) setRawWordDays(days);
    });
    return () => {
      active = false;
    };
  }, [caps.wordCounts, todayIso]);

  const wordDays = useMemo(
    () => mergeSheetWritingIntoDailyCounts(rawWordDays, sheet),
    [rawWordDays, sheet],
  );

  const checkInPoints = useMemo(() => {
    const byDate = new Map<string, Partial<Record<MeasureId, number>>>();
    for (const r of sheet.checkInHistory) {
      byDate.set(r.date, r.measures);
    }

    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7)
      .map(([date, m]) => ({
        date,
        label: date.slice(5),
        gameplay: avgMeasures(m, GAMEPLAY_IDS),
        vitals: avgMeasures(m, VITALS_IDS),
      }));
  }, [sheet.checkInHistory]);

  const xpBars = useMemo(() => {
    const days: { date: string; label: string; xp: number }[] = [];
    for (let i = -6; i <= 0; i += 1) {
      const date = addDaysIso(todayIso, i);
      const xp = sheet.xpLog
        .filter((e) => e.date === date && e.amount > 0)
        .reduce((acc, e) => acc + e.amount, 0);
      days.push({ date, label: date.slice(5), xp });
    }
    return days;
  }, [sheet.xpLog, todayIso]);

  const maxXp = Math.max(50, ...xpBars.map((d) => d.xp));
  const midXp = Math.round(maxXp / 2);

  const maxWords = Math.max(200, ...wordDays.map((d) => d.total));
  const midWords = Math.round(maxWords / 2);
  const totalWords7d = wordDays.reduce((acc, d) => acc + d.total, 0);

  // Chart coordinate geometry
  const W = 360;
  const H = 136;
  const padL = 38;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const toX = (idx: number, count: number) =>
    count <= 1 ? padL + innerW / 2 : padL + (idx / (count - 1)) * innerW;
  const toY = (val: number, maxVal: number) =>
    padT + innerH - (Math.max(0, Math.min(maxVal, val)) / maxVal) * innerH;

  const gameplayPts = checkInPoints
    .map((p, i) => (p.gameplay !== null ? { idx: i, val: p.gameplay } : null))
    .filter((p): p is { idx: number; val: number } => p !== null);
  const vitalsPts = checkInPoints
    .map((p, i) => (p.vitals !== null ? { idx: i, val: p.vitals } : null))
    .filter((p): p is { idx: number; val: number } => p !== null);

  const gameplayLine = gameplayPts
    .map((p) => `${toX(p.idx, checkInPoints.length)},${toY(p.val, 100)}`)
    .join(' ');
  const vitalsLine = vitalsPts
    .map((p) => `${toX(p.idx, checkInPoints.length)},${toY(p.val, 100)}`)
    .join(' ');

  return (
    <section className="cs-panel" aria-label="Stats">
      <h2 className="cs-panel-title">
        <Tooltip content="Open full-screen Stats, Progress, Words, Patterns & Balance">
          <button
            type="button"
            className="cs-heading-link is-gold"
            onClick={onOpenDomain}
          >
            <img className="cs-section-emblem" src={SECTION_EMBLEMS.stats} alt="" />
            <span>Stats</span>
            <span className="cs-heading-count">↗</span>
          </button>
        </Tooltip>
        <span className="cs-muted" style={{ fontSize: textSize('0.78rem'), textTransform: 'none', letterSpacing: 0 }}>
          Last 7 days
        </span>
      </h2>

      <div className="cs-stats-grid cs-stats-grid-3">
        <div className="cs-chart-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: textSize('0.78rem'), marginBottom: '0.25rem' }}>
            <span>Gameplay vs Vitals</span>
            <span>
              <span style={{ color: '#d4a948' }}>● Play</span>{' '}
              <span style={{ color: '#7cb6d9', marginLeft: '0.35rem' }}>● Vitals</span>
            </span>
          </div>

          <svg className="cs-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Gameplay vs Vitals trend">
            {[0, 50, 100].map((tick) => {
              const y = toY(tick, 100);
              return (
                <g key={tick}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(212,169,72,0.14)" strokeDasharray="3 3" />
                  <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#9e8a67">
                    {tick}
                  </text>
                </g>
              );
            })}

            {gameplayPts.length > 1 && (
              <polyline fill="none" stroke="#d4a948" strokeWidth="2" points={gameplayLine} />
            )}
            {vitalsPts.length > 1 && (
              <polyline fill="none" stroke="#7cb6d9" strokeWidth="2" points={vitalsLine} />
            )}

            {checkInPoints.map((p, i) => {
              const cx = toX(i, checkInPoints.length);
              return (
                <g key={p.date}>
                  {p.gameplay !== null && (
                    <circle cx={cx} cy={toY(p.gameplay, 100)} r="3" fill="#d4a948" />
                  )}
                  {p.vitals !== null && (
                    <circle cx={cx} cy={toY(p.vitals, 100)} r="3" fill="#7cb6d9" />
                  )}
                  <text x={cx} y={H - 6} textAnchor="middle" fontSize="9.5" fill="#9e8a67">
                    {p.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="cs-chart-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: textSize('0.78rem'), marginBottom: '0.25rem' }}>
            <span>XP Earned / Day</span>
            <span style={{ color: '#b684ff' }}>
              7d: {xpBars.reduce((acc, d) => acc + d.xp, 0)} XP
            </span>
          </div>

          <svg className="cs-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Daily XP bar chart">
            {[0, midXp, maxXp].map((tick) => {
              const y = toY(tick, maxXp);
              return (
                <g key={tick}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(182,132,255,0.14)" strokeDasharray="3 3" />
                  <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#9e8a67">
                    {tick}
                  </text>
                </g>
              );
            })}

            {xpBars.map((d, i) => {
              const slotW = innerW / xpBars.length;
              const barW = Math.max(12, slotW * 0.54);
              const x = padL + i * slotW + (slotW - barW) / 2;
              const y = toY(d.xp, maxXp);
              const barH = Math.max(2, padT + innerH - y);
              const isToday = d.date === todayIso;

              return (
                <g key={d.date}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx="1.5"
                    fill={isToday ? '#b684ff' : '#7a49c4'}
                  />
                  <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize="9.5" fill="#9e8a67">
                    {d.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="cs-chart-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: textSize('0.78rem'), marginBottom: '0.25rem', gap: '0.25rem', flexWrap: 'wrap' }}>
            <span>Words Written</span>
            <span style={{ color: '#d4a948', fontSize: textSize('0.74rem') }}>
              7d: {totalWords7d.toLocaleString()}w
            </span>
          </div>

          <svg className="cs-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Cross-harness daily word count chart">
            {[0, midWords, maxWords].map((tick) => {
              const y = toY(tick, maxWords);
              return (
                <g key={tick}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(110,196,232,0.14)" strokeDasharray="3 3" />
                  <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#9e8a67">
                    {tick >= 1000 ? `${(tick / 1000).toFixed(1)}k` : tick}
                  </text>
                </g>
              );
            })}

            {wordDays.map((d, i) => {
              const slotW = innerW / Math.max(1, wordDays.length);
              const barW = Math.max(12, slotW * 0.54);
              const x = padL + i * slotW + (slotW - barW) / 2;
              const breakdown = HARNESS_META.filter((h) => (d.byHarness[h.id] ?? 0) > 0)
                .map((h) => `${h.label} ${d.byHarness[h.id]}`)
                .join(' · ');

              let curBottomY = padT + innerH;
              return (
                <g key={d.date}>
                  <title>{`${d.date}: ${d.total.toLocaleString()} words${breakdown ? ` (${breakdown})` : ''}`}</title>
                  {d.total === 0 ? (
                    <rect
                      x={x}
                      y={padT + innerH - 2}
                      width={barW}
                      height={2}
                      rx="1"
                      fill="rgba(212, 169, 72, 0.25)"
                    />
                  ) : (
                    HARNESS_META.map((h) => {
                      const val = d.byHarness[h.id] ?? 0;
                      if (val <= 0) return null;
                      const segH = Math.max(1.5, (val / maxWords) * innerH);
                      const segY = curBottomY - segH;
                      curBottomY = segY;
                      return (
                        <rect
                          key={h.id}
                          x={x}
                          y={segY}
                          width={barW}
                          height={segH}
                          fill={h.color}
                        />
                      );
                    })
                  )}
                  <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize="9.5" fill="#9e8a67">
                    {d.date.slice(5)}
                  </text>
                </g>
              );
            })}
          </svg>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', fontSize: textSize('0.7rem'), color: 'var(--cs-ink-muted)', marginTop: '0.15rem' }}>
            {HARNESS_META.filter((h) => h.id === 'journal' || wordDays.some((d) => (d.byHarness[h.id] ?? 0) > 0)).map((h) => (
              <span key={h.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.22rem' }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: h.color, display: 'inline-block' }} />
                {h.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
