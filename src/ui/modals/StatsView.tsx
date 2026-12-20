import { memo, useEffect, useMemo, useState } from 'react';
import {
  LocalDevWordCountAdapter,
  buildRecentDateRange,
  mergeSheetWritingIntoDailyCounts,
  peekCachedDailyWordCounts,
  type DailyWordCountEntry,
  type WordHarnessId,
} from '../../adapters/wordCount';
import {
  BELT_TIERS,
  IMPORTANCE_TIERS,
  addDaysIso,
  dayOfWeekFromIso,
  getBeltProgress,
  getEnemyThreatScore,
  getSkillImportanceTier,
} from '../../domain/belts';
import {
  MEASURE_META,
  measureName,
  type ElementId,
  type EnemyRank,
  type MeasureId,
  type RoleId,
} from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { AiUsagePanel } from '../workbench/AiUsageStrip';
import { useCapabilities } from '../capabilities';
import { TimeSplitTab } from './TimeSplitTab';
import { TrainingTab } from './TrainingTab';
import { HabitHeatmapTab } from './HabitHeatmapTab';
import { DEFAULT_WORKDAY_END, outOfHoursMinutes } from '../../domain/modeInference';
import {
  ELEMENT_ART,
  ELEMENT_COLORS,
  ROLE_ART,
  WEEKDAY_SHORT,
  rankToRoman,
} from '../format';

type StatsSubView = 'time' | 'habits' | 'progress' | 'training' | 'usage' | 'patterns' | 'balance';
type ProgressRange = '30d' | '90d' | '180d' | 'all';
type UsageWindow = '7d' | '30d' | 'all';

const GAMEPLAY_IDS: readonly MeasureId[] = ['rest', 'move', 'nourish', 'care'];
const VITALS_IDS: readonly MeasureId[] = ['clarity', 'energy', 'health', 'connection'];
const MON_TO_SUN_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const HARNESS_META: readonly { id: WordHarnessId; label: string; color: string }[] = [
  { id: 'antigravity', label: 'AG', color: '#6ec4e8' },
  { id: 'claude', label: 'Claude', color: '#e08e5a' },
  { id: 'codex', label: 'Codex', color: '#72cf8d' },
  { id: 'samos', label: 'Journal', color: '#d4a948' },
];

const ROLES_ORDER: readonly RoleId[] = ['Lead', 'DPS', 'Tank', 'Support'];
const ELEMENTS_ORDER: readonly ElementId[] = ['air', 'fire', 'earth', 'water'];
const RANKS_ORDER: readonly EnemyRank[] = [1, 2, 3, 4, 5];

interface DailyCheckInPoint {
  date: string;
  measures: Partial<Record<MeasureId, number>>;
  gameplay: number | null;
  vitals: number | null;
}

function avgMeasures(
  measures: Partial<Record<MeasureId, number>>,
  keys: readonly MeasureId[],
): number | null {
  const vals = keys
    .map((k) => measures[k])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (vals.length === 0) return null;
  return Math.round((vals.reduce((acc, v) => acc + v, 0) / vals.length) * 10) / 10;
}

function meanNumbers(nums: readonly number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round((nums.reduce((acc, n) => acc + n, 0) / nums.length) * 10) / 10;
}

function pearsonCorrelation(
  pairs: readonly { x: number; y: number }[],
): { r: number | null; n: number } {
  const n = pairs.length;
  if (n < 3) return { r: null, n };
  let sumX = 0;
  let sumY = 0;
  for (const p of pairs) {
    sumX += p.x;
    sumY += p.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (const p of pairs) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom < 1e-9) return { r: null, n };
  return { r: Math.max(-1, Math.min(1, num / denom)), n };
}

function formatDelta(current: number | null, prev: number | null): {
  text: string;
  dir: 'up' | 'down' | 'flat';
} {
  if (current === null || prev === null) return { text: '—', dir: 'flat' };
  const diff = Math.round((current - prev) * 10) / 10;
  if (Math.abs(diff) < 0.1) return { text: '0.0', dir: 'flat' };
  return {
    text: `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff).toFixed(1)}`,
    dir: diff > 0 ? 'up' : 'down',
  };
}

export function StatsView() {
  const [subview, setSubview] = useState<StatsSubView>('time');
  const { sheet, todayIso } = useSheetStore();

  const needsReadings = subview === 'progress' || subview === 'patterns';
  const readings = useMemo<DailyCheckInPoint[]>(() => {
    if (!needsReadings) return [];
    const byDate = new Map<string, Partial<Record<MeasureId, number>>>();
    for (const r of sheet.checkInHistory) {
      byDate.set(r.date.slice(0, 10), r.measures);
    }
    byDate.set(todayIso, sheet.checkIn);

    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, measures]) => ({
        date,
        measures,
        gameplay: avgMeasures(measures, GAMEPLAY_IDS),
        vitals: avgMeasures(measures, VITALS_IDS),
      }));
  }, [needsReadings, sheet.checkInHistory, sheet.checkIn, todayIso]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <nav className="cs-stats-subnav" aria-label="Stats views">
        {(
          [
            ['time', 'Time'],
            ['habits', 'Regular quests'],
            ['progress', 'Progress'],
            ['training', 'Movement'],
            ['usage', 'Usage'],
            ['patterns', 'Patterns'],
            ['balance', 'Balance'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`cs-btn ${subview === id ? 'cs-btn-gold' : ''}`}
            onClick={() => setSubview(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {subview === 'time' && <TimeSplitTab />}
      {subview === 'habits' && <HabitHeatmapTab />}
      {subview === 'progress' && <StatsProgressTab readings={readings} todayIso={todayIso} />}
      {subview === 'training' && <TrainingTab />}
      {subview === 'usage' && <StatsUsageTab />}
      {subview === 'patterns' && <StatsPatternsTab readings={readings} />}
      {subview === 'balance' && <StatsBalanceTab />}
    </div>
  );
}

function StatsProgressTab({
  readings,
  todayIso,
}: {
  readings: readonly DailyCheckInPoint[];
  todayIso: string;
}) {
  const [range, setRange] = useState<ProgressRange>('30d');
  const [overlayMeasure, setOverlayMeasure] = useState<'none' | MeasureId>('none');

  const kpis = useMemo(() => {
    const windowStats = (days: number | 'today' | 'all') => {
      const pick = (items: readonly DailyCheckInPoint[]) => ({
        gameplay: meanNumbers(items.map((r) => r.gameplay).filter((v): v is number => v !== null)),
        vitals: meanNumbers(items.map((r) => r.vitals).filter((v): v is number => v !== null)),
        n: items.length,
      });

      if (days === 'today') {
        const todayPts = readings.filter((r) => r.date === todayIso);
        const yestIso = addDaysIso(todayIso, -1);
        const prevPts = readings.filter((r) => r.date === yestIso);
        const fallbackPrev =
          prevPts.length > 0 ? prevPts : readings.filter((r) => r.date < todayIso).slice(-1);
        return { cur: pick(todayPts), prev: pick(fallbackPrev) };
      }

      if (days === 'all') {
        const mid = Math.floor(readings.length / 2);
        const cur = pick(readings);
        const prev = readings.length >= 4 ? pick(readings.slice(0, mid)) : { gameplay: null, vitals: null, n: 0 };
        return { cur, prev };
      }

      const startCur = addDaysIso(todayIso, -(days - 1));
      const startPrev = addDaysIso(todayIso, -(days * 2 - 1));
      const curPts = readings.filter((r) => r.date >= startCur && r.date <= todayIso);
      const prevPts = readings.filter((r) => r.date >= startPrev && r.date < startCur);
      return { cur: pick(curPts), prev: pick(prevPts) };
    };

    return [
      { label: 'Today', ...windowStats('today') },
      { label: '7d', ...windowStats(7) },
      { label: '30d', ...windowStats(30) },
      { label: 'All time', ...windowStats('all') },
    ];
  }, [readings, todayIso]);

  const chartReadings = useMemo(() => {
    if (range === 'all') return readings;
    const days = range === '30d' ? 30 : range === '90d' ? 90 : 180;
    const cutoff = addDaysIso(todayIso, -(days - 1));
    return readings.filter((r) => r.date >= cutoff);
  }, [readings, range, todayIso]);

  const W = 820;
  const H = 260;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const toX = (idx: number, len: number) =>
    len <= 1 ? padL + innerW / 2 : padL + (idx / (len - 1)) * innerW;
  const toY = (val: number) => padT + innerH - (Math.max(0, Math.min(100, val)) / 100) * innerH;

  const { gameplayPts, vitalsPts } = useMemo(() => {
    const build = (getter: (r: DailyCheckInPoint) => number | null) =>
      chartReadings
        .map((r, i) => {
          const val = getter(r);
          return val !== null ? `${toX(i, chartReadings.length)},${toY(val)}` : null;
        })
        .filter((pt): pt is string => pt !== null);
    return {
      gameplayPts: build((r) => r.gameplay),
      vitalsPts: build((r) => r.vitals),
    };
  }, [chartReadings]);

  const overlayMeta = overlayMeasure === 'none' ? null : MEASURE_META.find((m) => m.id === overlayMeasure);
  const overlayPts = useMemo(() => {
    if (overlayMeasure === 'none') return [];
    return chartReadings
      .map((r, i) => {
        const val = r.measures[overlayMeasure] ?? null;
        return val !== null ? `${toX(i, chartReadings.length)},${toY(val)}` : null;
      })
      .filter((pt): pt is string => pt !== null);
  }, [chartReadings, overlayMeasure]);

  const labelStep = Math.max(1, Math.ceil(chartReadings.length / 8));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="cs-stats-kpi-grid">
        {kpis.map((k) => {
          const gpDelta = formatDelta(k.cur.gameplay, k.prev.gameplay);
          const vtDelta = formatDelta(k.cur.vitals, k.prev.vitals);
          return (
            <div key={k.label} className="cs-chart-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '0.35rem' }}>
                <strong style={{ fontSize: '0.84rem', color: 'var(--cs-brass)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {k.label}
                </strong>
                <span className="cs-muted" style={{ fontSize: '0.72rem' }}>
                  {k.cur.n}d
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: '0.86rem' }}>
                <span style={{ color: '#d4a948' }}>
                  Play: <strong>{k.cur.gameplay !== null ? Math.round(k.cur.gameplay) : '—'}</strong>
                </span>
                <span
                  style={{
                    fontSize: '0.76rem',
                    color:
                      gpDelta.dir === 'up'
                        ? '#7ee39f'
                        : gpDelta.dir === 'down'
                          ? '#f29f8f'
                          : 'var(--cs-ink-dim)',
                  }}
                >
                  {gpDelta.text}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: '0.86rem', marginTop: '0.18rem' }}>
                <span style={{ color: '#7cb6d9' }}>
                  Vitals: <strong>{k.cur.vitals !== null ? Math.round(k.cur.vitals) : '—'}</strong>
                </span>
                <span
                  style={{
                    fontSize: '0.76rem',
                    color:
                      vtDelta.dir === 'up'
                        ? '#7ee39f'
                        : vtDelta.dir === 'down'
                          ? '#f29f8f'
                          : 'var(--cs-ink-dim)',
                  }}
                >
                  {vtDelta.text}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
        <div className="cs-fullscreen-toolbar" style={{ marginBottom: '0.55rem' }}>
          <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
            {(['30d', '90d', '180d', 'all'] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={`cs-btn ${range === r ? 'cs-btn-gold' : ''}`}
                onClick={() => setRange(r)}
              >
                {r === 'all' ? 'All' : r}
              </button>
            ))}
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem' }}>
            <span className="cs-muted">Measure overlay:</span>
            <select
              className="cs-select"
              value={overlayMeasure}
              onChange={(e) => setOverlayMeasure(e.target.value as 'none' | MeasureId)}
            >
              <option value="none">None</option>
              {MEASURE_META.map((m) => (
                <option key={m.id} value={m.id}>
                  {measureName(m)} ({m.group})
                </option>
              ))}
            </select>
          </label>
        </div>

        <svg className="cs-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Gameplay and Vitals long-term trend">
          {[0, 25, 50, 75, 100].map((tick) => {
            const y = toY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="rgba(212, 169, 72, 0.14)"
                  strokeDasharray="3 3"
                />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize="10.5" fill="#9e8a67">
                  {tick}
                </text>
              </g>
            );
          })}

          {gameplayPts.length > 1 && (
            <polyline fill="none" stroke="#d4a948" strokeWidth="2.4" points={gameplayPts.join(' ')} />
          )}
          {vitalsPts.length > 1 && (
            <polyline fill="none" stroke="#7cb6d9" strokeWidth="2.4" points={vitalsPts.join(' ')} />
          )}
          {overlayPts.length > 1 && overlayMeta && (
            <polyline
              fill="none"
              stroke={ELEMENT_COLORS[overlayMeta.element]}
              strokeWidth="2"
              strokeDasharray="5 3"
              points={overlayPts.join(' ')}
            />
          )}

          {chartReadings.map((r, i) => {
            const cx = toX(i, chartReadings.length);
            const overlayVal = overlayMeasure === 'none' ? null : (r.measures[overlayMeasure] ?? null);
            return (
              <g key={r.date}>
                {r.gameplay !== null && (
                  <circle cx={cx} cy={toY(r.gameplay)} r="3.2" fill="#d4a948">
                    <title>{`${r.date} · Gameplay: ${r.gameplay}`}</title>
                  </circle>
                )}
                {r.vitals !== null && (
                  <circle cx={cx} cy={toY(r.vitals)} r="3.2" fill="#7cb6d9">
                    <title>{`${r.date} · Vitals: ${r.vitals}`}</title>
                  </circle>
                )}
                {overlayVal !== null && overlayMeta && (
                  <circle cx={cx} cy={toY(overlayVal)} r="2.8" fill={ELEMENT_COLORS[overlayMeta.element]}>
                    <title>{`${r.date} · ${measureName(overlayMeta)}: ${overlayVal}`}</title>
                  </circle>
                )}
                {(i % labelStep === 0 || i === chartReadings.length - 1) && (
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize="10" fill="#9e8a67">
                    {r.date.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        <div style={{ display: 'flex', gap: '0.9rem', flexWrap: 'wrap', fontSize: '0.78rem', marginTop: '0.35rem' }}>
          <span style={{ color: '#d4a948' }}>● Gameplay avg</span>
          <span style={{ color: '#7cb6d9' }}>● Vitals avg</span>
          {overlayMeta && (
            <span style={{ color: ELEMENT_COLORS[overlayMeta.element] }}>
              ┄ {measureName(overlayMeta)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** CS nudge: how much Work happened out of hours (weekends, after the work day ends). */
const OutOfHoursWork = memo(function OutOfHoursWork() {
  const { sheet } = useSheetStore();
  const end = sheet.headerConfig.workdayEnd ?? DEFAULT_WORKDAY_END;
  const log = sheet.modeLog ?? [];
  const [minuteBucket] = useState(() => Math.floor(Date.now() / 60_000));
  const { week, month } = useMemo(() => {
    const now = minuteBucket * 60_000;
    return {
      week: outOfHoursMinutes(log, 'Work', now - 7 * 86_400_000, now, end),
      month: outOfHoursMinutes(log, 'Work', now - 30 * 86_400_000, now, end),
    };
  }, [log, end, minuteBucket]);
  const fmt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);
  return (
    <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
      <strong>Work out of hours</strong>
      <p style={{ margin: '0.3rem 0 0' }}>
        Last 7 days: <b>{fmt(week)}</b> · Last 30 days: <b>{fmt(month)}</b>
      </p>
      <p className="cs-muted" style={{ margin: '0.2rem 0 0' }}>
        Weekends and weekdays after {end}. Only counts Work while you're at the Mac. Change the time in Settings.
      </p>
    </div>
  );
});

function StatsUsageTab() {
  const { sheet, todayIso } = useSheetStore();
  const caps = useCapabilities();
  const [windowMode, setWindowMode] = useState<UsageWindow>('30d');

  const numDays = useMemo(() => {
    if (windowMode === '7d') return 7;
    if (windowMode === '30d') return 30;
    let earliestIso = '';
    const consider = (raw: string) => {
      const iso = raw.slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && (!earliestIso || iso < earliestIso)) {
        earliestIso = iso;
      }
    };
    for (const e of sheet.xpLog) consider(e.date);
    for (const e of sheet.rawLog) consider(e.at);
    for (const e of sheet.checkInHistory) consider(e.date);
    for (const e of sheet.story.journal) consider(e.date);
    if (!earliestIso) return 90;
    const earliest = new Date(`${earliestIso}T12:00:00Z`).getTime();
    const today = new Date(`${todayIso}T12:00:00Z`).getTime();
    const diff = Math.round((today - earliest) / 86_400_000) + 1;
    return Math.max(90, Math.min(365, diff));
  }, [windowMode, sheet.xpLog, sheet.rawLog, sheet.checkInHistory, sheet.story.journal, todayIso]);

  const [rawDays, setRawDays] = useState<DailyWordCountEntry[]>(() => {
    const range = buildRecentDateRange(todayIso, numDays);
    return peekCachedDailyWordCounts(range) ?? range.map((date) => ({ date, total: 0, byHarness: {} }));
  });

  useEffect(() => {
    if (!caps.wordCounts) return;
    let active = true;
    const range = buildRecentDateRange(todayIso, numDays);
    const cached = peekCachedDailyWordCounts(range);
    if (cached) {
      setRawDays(cached);
      return;
    }
    const adapter = new LocalDevWordCountAdapter();
    void adapter.fetchDailyWordCounts(range).then((days) => {
      if (active) setRawDays(days);
    });
    return () => {
      active = false;
    };
  }, [caps.wordCounts, todayIso, numDays]);

  const wordDays = useMemo(() => {
    const sliced = rawDays.length > numDays ? rawDays.slice(-numDays) : rawDays;
    return mergeSheetWritingIntoDailyCounts(sliced, sheet);
  }, [rawDays, numDays, sheet]);

  const harnessTotals = useMemo(() => {
    const totals: Record<WordHarnessId, number> = {
      antigravity: 0,
      claude: 0,
      codex: 0,
      samos: 0,
    };
    for (const d of wordDays) {
      for (const h of HARNESS_META) {
        totals[h.id] += d.byHarness[h.id] ?? 0;
      }
    }
    return totals;
  }, [wordDays]);

  const { totalWords, maxWords, midWords } = useMemo(() => {
    let total = 0;
    let max = 200;
    for (const d of wordDays) {
      total += d.total;
      if (d.total > max) max = d.total;
    }
    return { totalWords: total, maxWords: max, midWords: Math.round(max / 2) };
  }, [wordDays]);

  const checkInDaysCount = useMemo(() => {
    const dates = new Set(sheet.checkInHistory.map((r) => r.date.slice(0, 10)));
    if (sheet.lastCheckInAt) dates.add(sheet.lastCheckInAt.slice(0, 10));
    return dates.size;
  }, [sheet.checkInHistory, sheet.lastCheckInAt]);

  const questsCompletedCount = useMemo(
    () => sheet.quests.reduce((acc, q) => acc + q.completedDates.length, 0),
    [sheet.quests],
  );

  const totalXpEarned = useMemo(
    () => sheet.xpLog.reduce((acc, e) => acc + (e.amount > 0 ? e.amount : 0), 0),
    [sheet.xpLog],
  );

  const W = 820;
  const H = 220;
  const padL = 48;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const labelStep = Math.max(1, Math.ceil(wordDays.length / 8));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      {caps.aiUsage && <AiUsagePanel />}
      <OutOfHoursWork />
      <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
        <div className="cs-fullscreen-toolbar" style={{ marginBottom: '0.55rem' }}>
          <div style={{ display: 'flex', gap: '0.3rem', alignItems: 'center' }}>
            {(['7d', '30d', 'all'] as const).map((w) => (
              <button
                key={w}
                type="button"
                className={`cs-btn ${windowMode === w ? 'cs-btn-gold' : ''}`}
                onClick={() => setWindowMode(w)}
              >
                {w === 'all' ? 'All' : w}
              </button>
            ))}
          </div>
          <span style={{ color: 'var(--cs-quest-gold)', fontWeight: 700, fontSize: '0.88rem' }}>
            Total: {totalWords.toLocaleString()} words ({wordDays.length}d)
          </span>
        </div>

        <svg className="cs-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Cross-harness stacked word counts">
          {[0, midWords, maxWords].map((tick) => {
            const y = padT + innerH - (tick / maxWords) * innerH;
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="rgba(110, 196, 232, 0.14)"
                  strokeDasharray="3 3"
                />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="#9e8a67">
                  {tick >= 1000 ? `${(tick / 1000).toFixed(1)}k` : tick}
                </text>
              </g>
            );
          })}

          {wordDays.map((d, i) => {
            const slotW = innerW / Math.max(1, wordDays.length);
            const barW = Math.max(2, Math.min(26, slotW * 0.68));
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
                    fill="rgba(212, 169, 72, 0.2)"
                  />
                ) : (
                  HARNESS_META.map((h) => {
                    const val = d.byHarness[h.id] ?? 0;
                    if (val <= 0) return null;
                    const segH = Math.max(1.5, (val / maxWords) * innerH);
                    const segY = curBottomY - segH;
                    curBottomY = segY;
                    return (
                      <rect key={h.id} x={x} y={segY} width={barW} height={segH} fill={h.color} />
                    );
                  })
                )}
                {(i % labelStep === 0 || i === wordDays.length - 1) && (
                  <text x={x + barW / 2} y={H - 8} textAnchor="middle" fontSize="9.5" fill="#9e8a67">
                    {d.date.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        <div className="cs-stats-kpi-grid" style={{ marginTop: '0.65rem' }}>
          {HARNESS_META.map((h) => (
            <div key={h.id} className="cs-chart-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.84rem' }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: h.color, display: 'inline-block' }} />
                {h.label}
              </span>
              <strong style={{ color: h.color }}>{harnessTotals[h.id].toLocaleString()}w</strong>
            </div>
          ))}
        </div>
      </div>

      <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
        <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.88rem', color: 'var(--cs-brass)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Check-ins & Activity Summary
        </h3>
        <table className="cs-corr-table">
          <thead>
            <tr>
              <th>Metric</th>
              <th style={{ textAlign: 'right' }}>Total</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Check-in days</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{checkInDaysCount}</td>
            </tr>
            <tr>
              <td>Quests completed</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{questsCompletedCount}</td>
            </tr>
            <tr>
              <td>Journal entries</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{sheet.story.journal.length}</td>
            </tr>
            <tr>
              <td>Total XP earned</td>
              <td style={{ textAlign: 'right', fontWeight: 700, color: '#dcc2ff' }}>
                {totalXpEarned.toLocaleString()} XP
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatsPatternsTab({ readings }: { readings: readonly DailyCheckInPoint[] }) {
  const weekdayStats = useMemo(() => {
    const buckets = new Map<number, { gameplay: number[]; vitals: number[] }>();
    for (const dow of MON_TO_SUN_ORDER) {
      buckets.set(dow, { gameplay: [], vitals: [] });
    }
    for (const r of readings) {
      const dow = dayOfWeekFromIso(r.date);
      const b = buckets.get(dow);
      if (!b) continue;
      if (r.gameplay !== null) b.gameplay.push(r.gameplay);
      if (r.vitals !== null) b.vitals.push(r.vitals);
    }

    const rows = MON_TO_SUN_ORDER.map((dow) => {
      const b = buckets.get(dow)!;
      const gp = meanNumbers(b.gameplay);
      const vt = meanNumbers(b.vitals);
      const combined = meanNumbers(
        [gp, vt].filter((v): v is number => v !== null),
      );
      return {
        dow,
        label: WEEKDAY_SHORT[dow],
        n: Math.max(b.gameplay.length, b.vitals.length),
        gameplay: gp,
        vitals: vt,
        combined,
      };
    });

    const weekdayVals = rows
      .filter((r) => r.dow >= 1 && r.dow <= 5 && r.combined !== null)
      .map((r) => r.combined!);
    const weekendVals = rows
      .filter((r) => (r.dow === 0 || r.dow === 6) && r.combined !== null)
      .map((r) => r.combined!);

    const weekdayMean = meanNumbers(weekdayVals);
    const weekendMean = meanNumbers(weekendVals);
    const weekendDelta =
      weekdayMean !== null && weekendMean !== null
        ? Math.round((weekendMean - weekdayMean) * 10) / 10
        : null;

    const ranked = rows.filter((r) => r.combined !== null).sort((a, b) => b.combined! - a.combined!);
    return {
      rows,
      bestDay: ranked[0] ?? null,
      lowestDay: ranked.length > 1 ? ranked[ranked.length - 1] : null,
      weekendDelta,
    };
  }, [readings]);

  const { sameDay, nextDay, strongestSameDay } = useMemo(() => {
    const byDate = new Map(readings.map((r) => [r.date, r]));
    const nextRowByDate = new Map<string, DailyCheckInPoint>();
    for (const r of readings) {
      const next = byDate.get(addDaysIso(r.date, 1));
      if (next) nextRowByDate.set(r.date, next);
    }
    const calcMatrix = (lagDays: 0 | 1) => {
      const matrix = new Map<string, { r: number | null; n: number }>();
      let bestPair: { a: string; b: string; r: number; n: number } | null = null;

      for (let i = 0; i < MEASURE_META.length; i += 1) {
        for (let j = 0; j < MEASURE_META.length; j += 1) {
          const mA = MEASURE_META[i];
          const mB = MEASURE_META[j];
          if (lagDays === 0 && i === j) {
            matrix.set(`${mA.id}:${mB.id}`, { r: 1, n: readings.length });
            continue;
          }
          const pairs: { x: number; y: number }[] = [];
          for (const row of readings) {
            const targetRow = lagDays === 0 ? row : nextRowByDate.get(row.date);
            if (!targetRow) continue;
            const x = row.measures[mA.id];
            const y = targetRow.measures[mB.id];
            if (typeof x === 'number' && typeof y === 'number') {
              pairs.push({ x, y });
            }
          }
          const res = pearsonCorrelation(pairs);
          matrix.set(`${mA.id}:${mB.id}`, res);
          if (
            lagDays === 0 &&
            i < j &&
            res.r !== null &&
            res.n >= 3 &&
            (!bestPair || Math.abs(res.r) > Math.abs(bestPair.r))
          ) {
            bestPair = { a: measureName(mA), b: measureName(mB), r: res.r, n: res.n };
          }
        }
      }
      return { matrix, bestPair };
    };

    const s = calcMatrix(0);
    const n = calcMatrix(1);
    return { sameDay: s.matrix, nextDay: n.matrix, strongestSameDay: s.bestPair };
  }, [readings]);

  const corrCellStyle = (r: number | null, n: number) => {
    if (n < 3 || r === null) {
      return { color: 'var(--cs-ink-dim)', opacity: 0.48 };
    }
    const alpha = Math.min(0.42, Math.abs(r) * 0.42);
    const bg =
      r >= 0
        ? `rgba(56, 183, 100, ${alpha.toFixed(2)})`
        : `rgba(200, 82, 60, ${alpha.toFixed(2)})`;
    return {
      background: bg,
      color: Math.abs(r) >= 0.45 ? '#f2e5ca' : 'var(--cs-ink-muted)',
      fontWeight: Math.abs(r) >= 0.5 ? 700 : 400,
    };
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="cs-story-revisit">
        <strong style={{ color: 'var(--cs-quest-gold)', fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Pattern Summary
        </strong>
        <p style={{ margin: '0.28rem 0 0', fontSize: '0.94rem', color: 'var(--cs-ink)' }}>
          {weekdayStats.bestDay
            ? `Highest check-in average lands on ${weekdayStats.bestDay.label} (${weekdayStats.bestDay.combined?.toFixed(1)})`
            : 'Record more daily check-ins to reveal weekday patterns'}
          {weekdayStats.lowestDay
            ? `, and lowest on ${weekdayStats.lowestDay.label} (${weekdayStats.lowestDay.combined?.toFixed(1)}). `
            : '. '}
          {strongestSameDay
            ? `Strongest same-day link: ${strongestSameDay.a} & ${strongestSameDay.b} (r = ${strongestSameDay.r.toFixed(2)}, n = ${strongestSameDay.n}).`
            : 'Need at least 3 paired check-in days to compute reliable measure correlations.'}
        </p>
      </div>

      <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
          <h3 style={{ margin: 0, fontSize: '0.88rem', color: 'var(--cs-brass)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Day-of-Week Averages
          </h3>
          <span className="cs-chip">
            Weekend vs Weekday:{' '}
            {weekdayStats.weekendDelta === null
              ? '—'
              : `${weekdayStats.weekendDelta >= 0 ? '+' : ''}${weekdayStats.weekendDelta.toFixed(1)}`}
          </span>
        </div>

        <table className="cs-corr-table">
          <thead>
            <tr>
              <th>Day</th>
              <th style={{ textAlign: 'right' }}>Days</th>
              <th style={{ textAlign: 'right' }}>Gameplay</th>
              <th style={{ textAlign: 'right' }}>Vitals</th>
            </tr>
          </thead>
          <tbody>
            {weekdayStats.rows.map((r) => (
              <tr key={r.dow}>
                <td style={{ fontWeight: 600 }}>{r.label}</td>
                <td style={{ textAlign: 'right' }} className="cs-muted">
                  {r.n}
                </td>
                <td style={{ textAlign: 'right', color: '#d4a948' }}>
                  {r.gameplay !== null ? r.gameplay.toFixed(1) : '—'}
                </td>
                <td style={{ textAlign: 'right', color: '#7cb6d9' }}>
                  {r.vitals !== null ? r.vitals.toFixed(1) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(
        [
          {
            title: 'Same-Day Measure Correlations (Pearson r)',
            subtitle: 'Pairs with < 3 recorded days are dimmed',
            matrix: sameDay,
          },
          {
            title: 'Next-Day Lag Correlations (Today row → Tomorrow d+1 column)',
            subtitle: 'Measures whether today’s foundation/vital predicts tomorrow’s',
            matrix: nextDay,
          },
        ] as const
      ).map((block) => (
        <div key={block.title} className="cs-chart-box" style={{ padding: '0.75rem 0.9rem', overflowX: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.45rem' }}>
            <h3 style={{ margin: 0, fontSize: '0.86rem', color: 'var(--cs-brass)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              {block.title}
            </h3>
            <span className="cs-muted" style={{ fontSize: '0.74rem' }}>
              {block.subtitle}
            </span>
          </div>

          <table className="cs-corr-table">
            <thead>
              <tr>
                <th />
                {MEASURE_META.map((m) => (
                  <th key={m.id} title={measureName(m)}>
                    {measureName(m).slice(0, 4)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MEASURE_META.map((rowM) => (
                <tr key={rowM.id}>
                  <th scope="row" style={{ textAlign: 'left', fontWeight: 600 }}>
                    {measureName(rowM)}
                  </th>
                  {MEASURE_META.map((colM) => {
                    const cell = block.matrix.get(`${rowM.id}:${colM.id}`) ?? { r: null, n: 0 };
                    const isSelfSame =
                      block.matrix === sameDay && rowM.id === colM.id;
                    return (
                      <td
                        key={colM.id}
                        style={corrCellStyle(cell.r, cell.n)}
                        title={`${measureName(rowM)} vs ${measureName(colM)}: ${cell.r !== null ? `r=${cell.r.toFixed(2)}` : 'n/a'} (n=${cell.n})`}
                      >
                        {isSelfSame
                          ? '1.0'
                          : cell.n < 3 || cell.r === null
                            ? `· (${cell.n})`
                            : `${cell.r.toFixed(2)}`}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function StatsBalanceTab() {
  const { sheet } = useSheetStore();

  const roleStats = useMemo(() => {
    const total = Math.max(1, sheet.skills.length);
    return ROLES_ORDER.map((role) => {
      const members = sheet.skills
        .filter((s) => s.role === role)
        .sort((a, b) => b.mastery - a.mastery);
      const avgMastery =
        members.length > 0
          ? Math.round(members.reduce((acc, s) => acc + s.mastery, 0) / members.length)
          : 0;
      const pct = Math.round((members.length / total) * 100);
      return { role, members, avgMastery, pct };
    });
  }, [sheet.skills]);

  const skillBeltStats = useMemo(() => {
    const grouped = BELT_TIERS.map((tier) => {
      const members = sheet.skills
        .filter((s) => getBeltProgress(s.mastery).belt.index === tier.index)
        .sort((a, b) => b.mastery - a.mastery);
      const avgImportance =
        members.length > 0
          ? Math.round(members.reduce((acc, s) => acc + s.importance, 0) / members.length)
          : 0;
      return { tier, members, avgImportance };
    });
    const maxCount = Math.max(1, ...grouped.map((g) => g.members.length));
    return grouped.map((g) => ({
      ...g,
      pct: Math.round((g.members.length / maxCount) * 100),
    }));
  }, [sheet.skills]);

  const skillImportanceStats = useMemo(() => {
    const grouped = IMPORTANCE_TIERS.map((tier) => {
      const members = sheet.skills
        .filter((s) => getSkillImportanceTier(s.importance) === tier.tier)
        .sort((a, b) => b.importance - a.importance);
      const avgMastery =
        members.length > 0
          ? Math.round(members.reduce((acc, s) => acc + s.mastery, 0) / members.length)
          : 0;
      return { tier, members, avgMastery };
    });
    const maxCount = Math.max(1, ...grouped.map((g) => g.members.length));
    return grouped.map((g) => ({
      ...g,
      pct: Math.round((g.members.length / maxCount) * 100),
    }));
  }, [sheet.skills]);

  const elementStats = useMemo(() => {
    const total = Math.max(1, sheet.enemies.length);
    return ELEMENTS_ORDER.map((element) => {
      const members = sheet.enemies
        .filter((e) => e.element === element)
        .sort((a, b) => getEnemyThreatScore(b) - getEnemyThreatScore(a));
      const avgHp =
        members.length > 0
          ? Math.round(members.reduce((acc, e) => acc + e.hp, 0) / members.length)
          : 0;
      const pct = Math.round((members.length / total) * 100);
      return { element, members, avgHp, pct };
    });
  }, [sheet.enemies]);

  const rankStats = useMemo(() => {
    const maxCount = Math.max(
      1,
      ...RANKS_ORDER.map((r) => sheet.enemies.filter((e) => e.rank === r).length),
    );
    return RANKS_ORDER.map((rank) => {
      const members = sheet.enemies.filter((e) => e.rank === rank);
      const avgHp =
        members.length > 0
          ? Math.round(members.reduce((acc, e) => acc + e.hp, 0) / members.length)
          : 0;
      const pct = Math.round((members.length / maxCount) * 100);
      return { rank, members, avgHp, pct };
    });
  }, [sheet.enemies]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
        <h3 style={{ margin: '0 0 0.55rem', fontSize: '0.88rem', color: '#c99dff', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Skill Role Distribution ({sheet.skills.length} skills)
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          {roleStats.map((r) => (
            <div key={r.role} className="cs-balance-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'space-between' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700 }}>
                  <img
                    src={ROLE_ART[r.role]}
                    alt=""
                    style={{ width: 24, height: 24, objectFit: 'contain' }}
                  />
                  <span>{r.role}</span>
                </span>
                <span className="cs-muted" style={{ fontSize: '0.8rem' }}>
                  {r.members.length} ({r.pct}%) · Avg mastery {r.avgMastery}%
                </span>
              </div>
              <div className="cs-balance-track">
                <div
                  className="cs-balance-fill"
                  style={{ width: `${r.pct}%`, background: '#b684ff' }}
                />
              </div>
              {r.members.length > 0 && (
                <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                  {r.members.map((s) => {
                    const belt = getBeltProgress(s.mastery).belt;
                    return (
                      <span key={s.id} className="cs-chip">
                        {s.className} ({belt.roman} · {s.mastery}%)
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="cs-stats-grid">
        <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
          <h3 style={{ margin: '0 0 0.55rem', fontSize: '0.88rem', color: '#c99dff', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Skills by Belt Rank (I–V)
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {skillBeltStats.map((b) => {
              const range = b.tier.nextThreshold !== null ? `${b.tier.minMastery}–${b.tier.nextThreshold - 1}%` : `${b.tier.minMastery}–100%`;
              return (
                <div key={b.tier.rank} className="cs-balance-row">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.45rem' }}>
                    <span style={{ fontWeight: 700, color: 'var(--cs-ink)' }}>
                      {b.tier.roman} · {b.tier.label} <span className="cs-muted" style={{ fontWeight: 400, fontSize: '0.76rem' }}>({range})</span>
                    </span>
                    <span className="cs-muted" style={{ fontSize: '0.78rem' }}>
                      {b.members.length} {b.members.length === 1 ? 'class' : 'classes'}
                      {b.members.length > 0 ? ` · Avg imp ${b.avgImportance}%` : ''}
                    </span>
                  </div>
                  <div className="cs-balance-track">
                    <div
                      className="cs-balance-fill"
                      style={{ width: `${b.pct}%`, background: b.tier.trim ?? b.tier.fill }}
                    />
                  </div>
                  {b.members.length > 0 && (
                    <div className="cs-muted" style={{ fontSize: '0.76rem' }}>
                      {b.members.map((s) => `${s.className} (${s.mastery}%)`).join(', ')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
          <h3 style={{ margin: '0 0 0.55rem', fontSize: '0.88rem', color: '#c99dff', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Skills by Importance (1–5)
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {skillImportanceStats.map((imp) => (
              <div key={imp.tier.tier} className="cs-balance-row">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.45rem' }}>
                  <span style={{ fontWeight: 700, color: 'var(--cs-ink)' }}>
                    {imp.tier.tier} · {imp.tier.label} <span className="cs-muted" style={{ fontWeight: 400, fontSize: '0.76rem' }}>({imp.tier.min}–{imp.tier.max}%)</span>
                  </span>
                  <span className="cs-muted" style={{ fontSize: '0.78rem' }}>
                    {imp.members.length} {imp.members.length === 1 ? 'class' : 'classes'}
                    {imp.members.length > 0 ? ` · Avg mastery ${imp.avgMastery}%` : ''}
                  </span>
                </div>
                <div className="cs-balance-track">
                  <div
                    className="cs-balance-fill"
                    style={{ width: `${imp.pct}%`, background: '#b684ff' }}
                  />
                </div>
                {imp.members.length > 0 && (
                  <div className="cs-muted" style={{ fontSize: '0.76rem' }}>
                    {imp.members.map((s) => `${s.className} (${s.importance}%)`).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="cs-stats-grid">
        <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
          <h3 style={{ margin: '0 0 0.55rem', fontSize: '0.88rem', color: '#e86b54', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Enemies by Element ({sheet.enemies.length})
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {elementStats.map((el) => (
              <div key={el.element} className="cs-balance-row">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.45rem' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, textTransform: 'capitalize' }}>
                    <img
                      src={ELEMENT_ART[el.element]}
                      alt=""
                      style={{ width: 22, height: 22, objectFit: 'contain' }}
                    />
                    <span style={{ color: ELEMENT_COLORS[el.element] }}>{el.element}</span>
                  </span>
                  <span className="cs-muted" style={{ fontSize: '0.78rem' }}>
                    {el.members.length} ({el.pct}%) · Avg {el.avgHp} HP
                  </span>
                </div>
                <div className="cs-balance-track">
                  <div
                    className="cs-balance-fill"
                    style={{ width: `${el.pct}%`, background: ELEMENT_COLORS[el.element] }}
                  />
                </div>
                {el.members.length > 0 && (
                  <div className="cs-muted" style={{ fontSize: '0.76rem' }}>
                    {el.members.map((e) => e.name).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
          <h3 style={{ margin: '0 0 0.55rem', fontSize: '0.88rem', color: '#e86b54', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Threat by Rank (I–V)
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {rankStats.map((rk) => (
              <div key={rk.rank} className="cs-balance-row">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.45rem' }}>
                  <span style={{ fontWeight: 700, color: 'var(--cs-ink)' }}>
                    Rank {rankToRoman(rk.rank)}
                  </span>
                  <span className="cs-muted" style={{ fontSize: '0.78rem' }}>
                    {rk.members.length} {rk.members.length === 1 ? 'enemy' : 'enemies'}
                    {rk.members.length > 0 ? ` · Avg ${rk.avgHp} HP` : ''}
                  </span>
                </div>
                <div className="cs-balance-track">
                  <div
                    className="cs-balance-fill"
                    style={{ width: `${rk.pct}%`, background: '#e86b54' }}
                  />
                </div>
                {rk.members.length > 0 && (
                  <div className="cs-muted" style={{ fontSize: '0.76rem' }}>
                    {rk.members.map((e) => `${e.name} (${e.hp}%)`).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
