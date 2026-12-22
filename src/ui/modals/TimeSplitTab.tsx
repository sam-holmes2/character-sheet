import './timeReading.css';
import { useEffect, useMemo, useState } from 'react';
import { shownModes, XP_MODES, minutesByMode, modeGaps, modeSegments, modeXpEarned, type ModeId, type ModeSegment } from '../../domain/modeInference';
import { useSheetStore } from '../../state/useSheetStore';
import { MODE_ART } from '../modeArt';
import { ModeDonut, formatMins } from '../components/ModeDonut';

const DAY_MS = 86_400_000;
const hm = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dur = formatMins;

/** Local midnight for an ISO day. */
function dayStart(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}
function nextDayStart(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d + 1).getTime();
}
function localTimeMs(iso: string, hh: number, mm: number): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
}
function isoOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function TimeSplitTab() {
  const { sheet, todayIso, applyOperations } = useSheetStore();
  const [day, setDay] = useState(todayIso);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const liveTodayIso = isoOf(nowMs);
  const from = dayStart(day);
  const nextMidnight = nextDayStart(day);
  const dayLen = Math.max(1, nextMidnight - from);
  const to = Math.min(nextMidnight, nowMs);
  const modes = shownModes(sheet.modeLog);
  const segments = useMemo(() => modeSegments(sheet.modeLog ?? [], from, to), [sheet.modeLog, from, to]);
  const mins = useMemo(() => minutesByMode(segments), [segments]);
  const totalLoggedMins = useMemo(() => Object.values(mins).reduce<number>((a, b) => a + (b ?? 0), 0), [mins]);
  const xp = useMemo(() => modeXpEarned(segments), [segments]);
  // Waking hours only: 07:00 to 23:00 (or now, today).
  const gaps = useMemo(
    () => modeGaps(segments, localTimeMs(day, 7, 0), Math.min(to, localTimeMs(day, 23, 0))),
    [segments, day, to],
  );
  const unloggedMins = useMemo(
    () => gaps.reduce((a, g) => a + Math.round((g.endMs - g.startMs) / 60_000), 0),
    [gaps],
  );
  type Row = { kind: 'seg'; s: ModeSegment } | { kind: 'gap'; startMs: number; endMs: number };
  const rows = useMemo<Row[]>(
    () =>
      [
        ...segments.map((s) => ({ kind: 'seg' as const, s })),
        ...gaps.map((g) => ({ kind: 'gap' as const, ...g })),
      ].sort((a, b) => (a.kind === 'seg' ? a.s.startMs : a.startMs) - (b.kind === 'seg' ? b.s.startMs : b.startMs)),
    [segments, gaps],
  );
  const [add, setAdd] = useState({ from: '', to: '', mode: 'Gaming' as ModeId });

  const relabel = (s: ModeSegment, mode: ModeId) => applyOperations([{ type: 'setModeSpan', fromMs: s.startMs, toMs: s.endMs, mode }]);
  const addSpan = () => {
    const [fh, fm] = add.from.split(':').map(Number);
    const [th, tm] = add.to.split(':').map(Number);
    const f = localTimeMs(day, fh, fm);
    const rawT = localTimeMs(day, th, tm);
    const t = day === liveTodayIso ? Math.min(rawT, Date.now()) : rawT;
    if (!(t > f)) return;
    applyOperations([{ type: 'setModeSpan', fromMs: f, toMs: t, mode: add.mode }]);
    setAdd({ ...add, from: '', to: '' });
  };

  return (
    <section className="cs-time">
      <div className="cs-time-nav">
        <button type="button" className="cs-btn" onClick={() => setDay(isoOf(from - DAY_MS / 2))} aria-label="Previous day">‹</button>
        <strong>{new Date(from).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}</strong>
        <button type="button" className="cs-btn" disabled={day >= liveTodayIso} onClick={() => setDay(isoOf(from + DAY_MS * 1.5))} aria-label="Next day">›</button>
      </div>

      <div className="cs-time-top">
        {Object.keys(mins).length ? (
          <ModeDonut mins={mins} label={dur(totalLoggedMins)} sub="logged" />
        ) : (
          <p className="cs-time-empty">Nothing logged this day.</p>
        )}
        <ul className="cs-time-legend">
          {modes.filter((m) => mins[m]).map((m) => (
            <li key={m}>
              <img src={(MODE_ART[m] ?? MODE_ART.Create).icon} alt="" />
              <span>{m}</span>
              <b>{dur(mins[m] ?? 0)}</b>
              {xp.byMode[m] ? <em className="cs-time-xp">+{xp.byMode[m]} XP</em> : null}
            </li>
          ))}
        </ul>
      </div>

      <p className="cs-time-xp-line">
        <strong>+{xp.total} XP</strong> from time in {XP_MODES.join(', ')}. Other modes log time only.
      </p>

      <div className="cs-time-strip" aria-hidden="true">
        {segments.map((s) => (
          <span
            key={s.startMs}
            title={`${s.mode} ${hm(s.startMs)} to ${hm(s.endMs)}`}
            style={{ left: `${((s.startMs - from) / dayLen) * 100}%`, width: `${((s.endMs - s.startMs) / dayLen) * 100}%`, background: (MODE_ART[s.mode] ?? MODE_ART.Create).colour }}
          />
        ))}
        {[6, 12, 18].map((h) => <i key={h} style={{ left: `${(h / 24) * 100}%` }}>{h}:00</i>)}
      </div>

      {unloggedMins > 0 ? (
        <p className="cs-time-unlogged-line">
          <strong>{dur(unloggedMins)} unlogged</strong> between 07:00 and 23:00. Say what filled it so the split stays honest.
        </p>
      ) : null}

      <ol className="cs-time-list">
        {rows.map((r) =>
          r.kind === 'seg' ? (
            <li key={`s${r.s.startMs}`}>
              <span className="cs-time-when">{hm(r.s.startMs)} to {hm(r.s.endMs)}</span>
              <span className="cs-time-len">{dur(Math.round((r.s.endMs - r.s.startMs) / 60_000))}</span>
              <select className="cs-select" value={r.s.mode} aria-label={`Mode from ${hm(r.s.startMs)}`} onChange={(e) => relabel(r.s, e.target.value as ModeId)}>
                {modes.map((m) => <option key={m}>{m}</option>)}
              </select>
            </li>
          ) : (
            <li key={`g${r.startMs}`} className="is-gap">
              <span className="cs-time-when">{hm(r.startMs)} to {hm(r.endMs)}</span>
              <span className="cs-time-len">{dur(Math.round((r.endMs - r.startMs) / 60_000))}</span>
              <select
                className="cs-select"
                value=""
                aria-label={`What filled ${hm(r.startMs)} to ${hm(r.endMs)}`}
                onChange={(e) => e.target.value && applyOperations([{ type: 'setModeSpan', fromMs: r.startMs, toMs: r.endMs, mode: e.target.value as ModeId }])}
              >
                <option value="">Unlogged: what was this?</option>
                {modes.map((m) => <option key={m}>{m}</option>)}
              </select>
            </li>
          ),
        )}
      </ol>

      <div className="cs-time-add">
        <span>Missing time?</span>
        <input type="time" value={add.from} onChange={(e) => setAdd({ ...add, from: e.target.value })} aria-label="From" />
        <span>to</span>
        <input type="time" value={add.to} onChange={(e) => setAdd({ ...add, to: e.target.value })} aria-label="To" />
        <select className="cs-select" value={add.mode} onChange={(e) => setAdd({ ...add, mode: e.target.value as ModeId })} aria-label="Mode">
          {modes.map((m) => <option key={m}>{m}</option>)}
        </select>
        <button type="button" className="cs-btn" disabled={!add.from || !add.to} onClick={addSpan}>Log it</button>
      </div>
      <p className="cs-time-note">When nothing is detected (Mac idle, no session) the time shows as unlogged instead of stretching the last mode. Every change can be undone.</p>
    </section>
  );
}
