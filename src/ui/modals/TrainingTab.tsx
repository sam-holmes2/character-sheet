import { useMemo, useState } from 'react';
import { exerciseHistories, sessionsPerWeek, trainingTotals, type ExerciseHistory } from '../../domain/trainingStats';
import { OPEN_WORKOUT_EVENT, workoutDayName } from '../../domain/workout';
import { useSheetStore } from '../../state/useSheetStore';

const GOLD = '#d4a948';
const BLUE = '#7cb6d9';
const GREEN = '#7fb98a';
const WEEKS = 12;

type Metric = 'reps' | 'load';

function valueOf(p: ExerciseHistory['points'][number], m: Metric): number | null {
  return m === 'reps' ? p.bestReps : p.load;
}

/** CS-68 Stats > Training: what has been done and what has improved. No streaks, no misses. */
export function TrainingTab() {
  const { sheet, todayIso } = useSheetStore();
  const log = sheet.workoutLog;
  const totals = useMemo(() => trainingTotals(log, todayIso), [log, todayIso]);
  const weeks = useMemo(() => sessionsPerWeek(log, todayIso, WEEKS), [log, todayIso]);
  const histories = useMemo(
    () => exerciseHistories(log).filter((h) => h.section === 'main' && h.points.some((p) => p.bestReps !== null || p.load !== null)),
    [log],
  );
  const [pick, setPick] = useState<string | null>(null);
  const chosen = histories.find((h) => h.key === pick) ?? histories.find((h) => /pull-up|chin-up/.test(h.key)) ?? histories[0];
  const hasReps = !!chosen?.points.some((p) => p.bestReps !== null);
  const hasLoad = !!chosen?.points.some((p) => p.load !== null);
  const [metricPick, setMetric] = useState<Metric>('reps');
  const metric: Metric = metricPick === 'reps' && !hasReps ? 'load' : metricPick === 'load' && !hasLoad ? 'reps' : metricPick;

  const notes = useMemo(
    () =>
      [...(log ?? [])]
        .filter((s) => s.finishedAt && s.note?.trim())
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, 3),
    [log],
  );

  if (totals.sessions === 0 && histories.length === 0) {
    return (
      <div className="cs-chart-box cs-training-empty">
        <p>No finished workouts yet. Start one and type your reps (like pull-ups); every session you finish draws here.</p>
        <button type="button" className="cs-btn cs-btn-gold" onClick={() => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))}>
          Start a workout
        </button>
      </div>
    );
  }

  const monthDelta = totals.thisMonth - totals.lastMonth;
  const dayName = { pull: workoutDayName(sheet.workoutPlan, 'pull'), push: workoutDayName(sheet.workoutPlan, 'push') };
  const maxWeek = Math.max(1, ...weeks.map((w) => w.pull + w.push + w.other));

  // Line chart for the chosen exercise.
  const W = 640;
  const H = 220;
  const padL = 36;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const pts = useMemo(
    () => (chosen?.points ?? []).map((p) => ({ date: p.date, v: valueOf(p, metric) })).filter((p): p is { date: string; v: number } => p.v !== null),
    [chosen, metric],
  );
  const vMax = Math.max(1, ...pts.map((p) => p.v));
  const vMin = Math.min(vMax, ...pts.map((p) => p.v));
  const lo = Math.max(0, Math.floor(vMin - (vMax - vMin) * 0.2 - 1));
  const hi = Math.ceil(vMax + (vMax - vMin) * 0.1 + 1);
  const toX = (i: number) => (pts.length <= 1 ? (padL + W - padR) / 2 : padL + (i / (pts.length - 1)) * (W - padL - padR));
  const toY = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const best = metric === 'reps' ? chosen?.bestReps : chosen?.bestLoad;
  const color = metric === 'reps' ? GOLD : BLUE;
  const unit = metric === 'reps' ? ' reps' : 'kg';
  const first = pts[0]?.v;
  const lastV = pts[pts.length - 1]?.v;
  const gain = first !== undefined && lastV !== undefined ? lastV - first : 0;

  return (
    <div className="cs-training">
      <div className="cs-stats-kpi-grid">
        <div className="cs-chart-box cs-training-kpi">
          <span className="cs-muted">This month</span>
          <strong>{totals.thisMonth}</strong>
          <span className="cs-muted">{monthDelta > 0 ? `${monthDelta} more than last month` : `last month ${totals.lastMonth}`}</span>
        </div>
        <div className="cs-chart-box cs-training-kpi">
          <span className="cs-muted">Sessions logged</span>
          <strong>{totals.sessions}</strong>
        </div>
        <div className="cs-chart-box cs-training-kpi">
          <span className="cs-muted">Personal bests</span>
          <strong>{totals.personalBests}</strong>
        </div>
      </div>

      <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
        <h3 className="cs-training-h">Sessions per week</h3>
        <svg className="cs-chart-svg" viewBox={`0 0 ${W} 120`} role="img" aria-label="Workout sessions per week">
          {weeks.map((w, i) => {
            const bw = (W - padL - padR) / WEEKS;
            const x = padL + i * bw + bw * 0.18;
            const unitH = 84 / maxWeek;
            const pullH = w.pull * unitH;
            const pushH = w.push * unitH;
            const otherH = w.other * unitH;
            return (
              <g key={w.weekStart}>
                <rect x={x} y={96 - pullH} width={bw * 0.64} height={pullH} fill={GOLD} rx="2">
                  <title>{`Week of ${w.weekStart}: ${w.pull} ${dayName.pull}`}</title>
                </rect>
                <rect x={x} y={96 - pullH - pushH} width={bw * 0.64} height={pushH} fill={BLUE} rx="2">
                  <title>{`Week of ${w.weekStart}: ${w.push} ${dayName.push}`}</title>
                </rect>
                <rect x={x} y={96 - pullH - pushH - otherH} width={bw * 0.64} height={otherH} fill={GREEN} rx="2">
                  <title>{`Week of ${w.weekStart}: ${w.other} of your own`}</title>
                </rect>
                {(i % 3 === 0 || i === WEEKS - 1) && (
                  <text x={x + bw * 0.32} y={114} textAnchor="middle" fontSize="10" fill="#9e8a67">
                    {w.weekStart.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="cs-training-legend">
          {weeks.some((w) => w.pull) && <span style={{ color: GOLD }}>● {dayName.pull}</span>}
          {weeks.some((w) => w.push) && <span style={{ color: BLUE }}>● {dayName.push}</span>}
          {weeks.some((w) => w.other) && <span style={{ color: GREEN }}>● Your own workouts</span>}
        </div>
      </div>

      {chosen && (
        <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
          <div className="cs-fullscreen-toolbar" style={{ marginBottom: '0.55rem' }}>
            <select className="cs-select" value={chosen.key} onChange={(e) => setPick(e.target.value)} aria-label="Exercise">
              {histories.map((h) => (
                <option key={h.key} value={h.key}>
                  {h.name} ({h.points.length})
                </option>
              ))}
            </select>
            <div style={{ display: 'flex', gap: '0.3rem' }}>
              {(['reps', 'load'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`cs-btn ${metric === m ? 'cs-btn-gold' : ''}`}
                  disabled={m === 'reps' ? !hasReps : !hasLoad}
                  onClick={() => setMetric(m)}
                >
                  {m === 'reps' ? 'Best set reps' : 'Weight'}
                </button>
              ))}
            </div>
          </div>
          <p className="cs-training-headline">
            {best ? `Best ${best.value}${unit} on ${best.date.slice(5)}` : 'No numbers logged yet'}
            {pts.length > 1 && gain > 0 && <span style={{ color }}>{` · up ${gain}${unit} since ${pts[0]!.date.slice(5)}`}</span>}
          </p>
          <svg className="cs-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${chosen.name} ${metric} over time`}>
            {[lo, Math.round((lo + hi) / 2), hi].map((tick) => (
              <g key={tick}>
                <line x1={padL} y1={toY(tick)} x2={W - padR} y2={toY(tick)} stroke="rgba(212, 169, 72, 0.14)" strokeDasharray="3 3" />
                <text x={padL - 8} y={toY(tick) + 3.5} textAnchor="end" fontSize="10.5" fill="#9e8a67">
                  {tick}
                </text>
              </g>
            ))}
            {pts.length > 1 && <polyline fill="none" stroke={color} strokeWidth="2.6" points={pts.map((p, i) => `${toX(i)},${toY(p.v)}`).join(' ')} />}
            {pts.map((p, i) => {
              const isBest = best && p.v === best.value && p.date === best.date;
              return (
                <g key={`${p.date}-${i}`}>
                  <circle cx={toX(i)} cy={toY(p.v)} r={isBest ? 6 : 3.4} fill={isBest ? '#f6d77a' : color}>
                    <title>{`${p.date}: ${p.v}${unit}${isBest ? ' (best)' : ''}`}</title>
                  </circle>
                  {(i === 0 || i === pts.length - 1 || pts.length <= 8) && (
                    <text x={toX(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="#9e8a67">
                      {p.date.slice(5)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {notes.length > 0 && (
        <div className="cs-chart-box" style={{ padding: '0.75rem 0.9rem' }}>
          <h3 className="cs-training-h">Recent brain dumps</h3>
          <ul className="cs-training-notes">
            {notes.map((s) => (
              <li key={s.id}>
                <span className="cs-muted">
                  {s.date.slice(5)} {s.day}
                </span>{' '}
                {s.note}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
