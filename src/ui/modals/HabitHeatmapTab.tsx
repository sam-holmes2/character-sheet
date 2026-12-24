import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  buildHabitCalendarWeeks,
  buildHabitHeatmap,
  groupHabitRows,
  habitCellStyle,
  intensityTier,
  summarizeHabitRows,
  type HabitCell,
  type HabitGroupId,
  type HabitHeatmapMode,
  type HabitHeatmapRange,
  type HabitRow,
} from '../../domain/habitHeatmap';
import { useSheetStore } from '../../state/useSheetStore';
import './habitHeatmap.css';

const RANGES: readonly { id: HabitHeatmapRange; label: string }[] = [
  { id: '30d', label: '30d' },
  { id: '90d', label: '90d' },
  { id: '180d', label: '180d' },
  { id: 'all', label: 'All' },
];

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const WEEKDAYS_CAL = ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'] as const;
const DEFAULT_READOUT = 'Hover any day to inspect · Read-only';

const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const SHORT_DATE_CACHE = new Map<string, string>();

function formatShortDate(iso: string): string {
  const cached = SHORT_DATE_CACHE.get(iso);
  if (cached !== undefined) return cached;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
  const formatted = SHORT_DATE_FMT.format(dt);
  if (SHORT_DATE_CACHE.size > 1500) SHORT_DATE_CACHE.clear();
  SHORT_DATE_CACHE.set(iso, formatted);
  return formatted;
}

function statusLabel(cell: HabitCell): string {
  if (cell.status === 'done') return `Done (${cell.intensity ?? 100})`;
  if (cell.status === 'late') return `Late (${cell.intensity ?? 70})`;
  if (cell.status === 'missed') return 'Missed (0)';
  if (cell.status === 'pending') return 'Due today';
  return cell.scheduled ? 'Scheduled · no entry' : 'No entry';
}

function cellTooltip(row: HabitRow, cell: HabitCell): string {
  return `${formatShortDate(cell.dateIso)} · ${row.fullTitle} · ${statusLabel(cell)}`;
}

function cellVisualTier(cell: HabitCell): string {
  const tier = intensityTier(cell.intensity, cell.status);
  return tier === 'empty' && cell.scheduled ? 'scheduled' : tier;
}

function needsCustomCellStyle(cell: HabitCell): boolean {
  return cell.intensity !== null && cell.intensity !== 0 && cell.intensity !== 70 && cell.intensity !== 100;
}

const PREF_GROUPED_KEY = 'cs-habits-grouped-v1';
const PREF_HIDDEN_KEY = 'cs-habits-hidden-v1';
const PREF_COLLAPSED_KEY = 'cs-habits-collapsed-v1';

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readListPref(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function rowTooltip(row: HabitRow, isHidden: boolean): string {
  const base = row.quest.recurrence?.text ? `${row.fullTitle} (${row.quest.recurrence.text})` : row.fullTitle;
  return isHidden ? `${base} · Hidden` : base;
}

interface AxisTick {
  index: number;
  label: string;
}

function buildDateTicks(dates: readonly string[], range: HabitHeatmapRange): AxisTick[] {
  if (dates.length === 0) return [];
  const ticks: AxisTick[] = [];
  if (range === '30d') {
    const step = 7;
    for (let i = 0; i < dates.length; i += step) {
      const iso = dates[i]!;
      ticks.push({ index: i, label: `${Number(iso.slice(8, 10))} ${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]}` });
    }
    return ticks;
  }
  let prevMonth = '';
  const minGap = dates.length > 150 ? 14 : 9;
  let lastIdx = -minGap;
  for (let i = 0; i < dates.length; i += 1) {
    const ym = dates[i]!.slice(0, 7);
    if (ym !== prevMonth) {
      prevMonth = ym;
      if (i - lastIdx >= minGap) {
        ticks.push({ index: i, label: MONTHS_SHORT[Number(ym.slice(5, 7)) - 1]! });
        lastIdx = i;
      }
    }
  }
  return ticks;
}

const LEGEND_ITEMS: readonly { label: string; style: { background: string; borderColor: string } }[] = [
  { label: 'No entry', style: habitCellStyle({ intensity: null, status: 'unscheduled', scheduled: false }) },
  { label: 'Due today', style: habitCellStyle({ intensity: null, status: 'pending', scheduled: true }) },
  { label: 'Missed (0)', style: habitCellStyle({ intensity: 0, status: 'missed', scheduled: true }) },
  { label: 'Late (70)', style: habitCellStyle({ intensity: 70, status: 'late', scheduled: true }) },
  { label: '25', style: habitCellStyle({ intensity: 25, status: 'done', scheduled: false }) },
  { label: '50', style: habitCellStyle({ intensity: 50, status: 'done', scheduled: false }) },
  { label: '75', style: habitCellStyle({ intensity: 75, status: 'done', scheduled: false }) },
  { label: 'Done (100)', style: habitCellStyle({ intensity: 100, status: 'done', scheduled: false }) },
];

/** CS-72 / CS-73 Stats > Regular quests: read-only, grouped or priority-ordered heatmap. */
export const HabitHeatmapTab = memo(function HabitHeatmapTab() {
  const { sheet, todayIso } = useSheetStore();
  const [range, setRange] = useState<HabitHeatmapRange>('all');
  const [mode, setMode] = useState<HabitHeatmapMode>('timeline');
  const [grouped, setGrouped] = useState<boolean>(() => readBoolPref(PREF_GROUPED_KEY, true));
  const [hiddenIds, setHiddenIds] = useState<string[]>(() => readListPref(PREF_HIDDEN_KEY));
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(() => readListPref(PREF_COLLAPSED_KEY));
  const [showHidden, setShowHidden] = useState<boolean>(false);
  const readoutRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    writePref(PREF_GROUPED_KEY, grouped ? '1' : '0');
  }, [grouped]);

  useEffect(() => {
    writePref(PREF_HIDDEN_KEY, JSON.stringify(hiddenIds));
  }, [hiddenIds]);

  useEffect(() => {
    writePref(PREF_COLLAPSED_KEY, JSON.stringify(collapsedGroups));
  }, [collapsedGroups]);

  const model = useMemo(
    () => buildHabitHeatmap(sheet.quests, todayIso, range, sheet.workoutLog, sheet.workoutPlan),
    [sheet.quests, todayIso, range, sheet.workoutLog, sheet.workoutPlan],
  );
  const ticks = useMemo(() => buildDateTicks(model.dates, range), [model.dates, range]);
  const tickSet = useMemo(() => new Map(ticks.map((t) => [t.index, t.label])), [ticks]);
  const rowById = useMemo(() => new Map(model.rows.map((r) => [r.id, r])), [model.rows]);

  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const collapsedSet = useMemo(() => new Set(collapsedGroups), [collapsedGroups]);

  const visibleRows = useMemo(
    () => model.rows.filter((r) => !hiddenSet.has(r.id)),
    [model.rows, hiddenSet],
  );
  const hiddenCount = model.rows.length - visibleRows.length;
  const displayRows = showHidden ? model.rows : visibleRows;
  const displayGroups = useMemo(() => groupHabitRows(displayRows), [displayRows]);
  const kpiSummary = useMemo(() => summarizeHabitRows(visibleRows), [visibleRows]);
  const calendarWeeksById = useMemo(() => {
    if (mode !== 'calendar') return new Map<string, (HabitCell | null)[][]>();
    return new Map(displayRows.map((row) => [row.id, buildHabitCalendarWeeks(row.cells)]));
  }, [mode, displayRows]);

  const handleCellHover = useCallback((e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const cStr = target?.dataset.c;
    if (!target || cStr === undefined) return;
    const rowEl = target.closest<HTMLElement>('[data-row-id]');
    const rowId = rowEl?.dataset.rowId;
    if (!rowId) return;
    const row = rowById.get(rowId);
    const cell = row?.cells[Number(cStr)];
    if (!row || !cell) return;
    const tip = cellTooltip(row, cell);
    if (!target.title) target.title = tip;
    if (readoutRef.current && readoutRef.current.textContent !== tip) {
      readoutRef.current.textContent = tip;
    }
  }, [rowById]);

  const clearReadout = useCallback(() => {
    if (readoutRef.current && readoutRef.current.textContent !== DEFAULT_READOUT) {
      readoutRef.current.textContent = DEFAULT_READOUT;
    }
  }, []);

  const hideRow = (rowId: string) => {
    setHiddenIds((prev) => (prev.includes(rowId) ? prev : [...prev, rowId]));
  };

  const unhideRow = (rowId: string) => {
    setHiddenIds((prev) => {
      const next = prev.filter((id) => id !== rowId);
      if (next.length === 0) setShowHidden(false);
      return next;
    });
  };

  const restoreAll = () => {
    setHiddenIds([]);
    setShowHidden(false);
  };

  const toggleGroup = (groupId: HabitGroupId) => {
    setCollapsedGroups((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId],
    );
  };

  if (model.rows.length === 0) {
    return (
      <div className="cs-chart-box cs-habits-empty">
        <p className="cs-muted">No regular quests yet. Add a regular quest to track its daily consistency here.</p>
      </div>
    );
  }

  const startLabel = model.dates[0] ?? todayIso;
  const endLabel = model.dates[model.dates.length - 1] ?? todayIso;

  const renderTimelineRow = (row: HabitRow) => {
    const isHidden = hiddenSet.has(row.id);
    return (
      <div
        key={row.id}
        className={`cs-habits-row${isHidden ? ' is-hidden' : ''}`}
        data-row-id={row.id}
      >
        <div className="cs-habits-label-col" title={rowTooltip(row, isHidden)}>
          <span className={`cs-habits-prio cs-habits-prio-${row.priority}`}>P{row.priority}</span>
          <span className="cs-habits-title">{row.shortTitle}</span>
          <button
            type="button"
            className="cs-habits-hide-btn"
            title={isHidden ? `Restore ${row.shortTitle}` : `Hide ${row.shortTitle} from heatmap`}
            aria-label={isHidden ? `Restore ${row.shortTitle}` : `Hide ${row.shortTitle}`}
            onClick={() => (isHidden ? unhideRow(row.id) : hideRow(row.id))}
          >
            {isHidden ? 'Show' : '×'}
          </button>
        </div>
        <div className="cs-habits-strip" onMouseLeave={clearReadout}>
          {row.cells.map((cell, ci) => (
            <div
              key={cell.dateIso}
              className={`cs-habits-cell${cell.isToday ? ' is-today' : ''}${cell.isWeekend ? ' is-weekend' : ''}`}
              style={needsCustomCellStyle(cell) ? habitCellStyle(cell) : undefined}
              data-tier={cellVisualTier(cell)}
              data-intensity={cell.intensity === null ? 'none' : String(cell.intensity)}
              data-status={cell.status}
              data-c={ci}
            />
          ))}
        </div>
        <div className="cs-habits-stat-col">
          <span>{row.completedCount}</span>
          {row.streak > 1 ? <span className="cs-habits-streak" title={`${row.streak} streak`}>{row.streak}🔥</span> : null}
        </div>
      </div>
    );
  };

  const renderCalendarCard = (row: HabitRow) => {
    const isHidden = hiddenSet.has(row.id);
    const weeks = calendarWeeksById.get(row.id) ?? [];
    let cellIdx = 0;
    return (
      <div
        key={row.id}
        className={`cs-habits-cal-card${isHidden ? ' is-hidden' : ''}`}
        data-row-id={row.id}
      >
        <div className="cs-habits-cal-head">
          <div className="cs-habits-label-col" style={{ width: 'auto', minWidth: 0 }} title={rowTooltip(row, isHidden)}>
            <span className={`cs-habits-prio cs-habits-prio-${row.priority}`}>P{row.priority}</span>
            <span className="cs-habits-title">{row.shortTitle}</span>
            <button
              type="button"
              className="cs-habits-hide-btn"
              title={isHidden ? `Restore ${row.shortTitle}` : `Hide ${row.shortTitle} from heatmap`}
              aria-label={isHidden ? `Restore ${row.shortTitle}` : `Hide ${row.shortTitle}`}
              onClick={() => (isHidden ? unhideRow(row.id) : hideRow(row.id))}
            >
              {isHidden ? 'Show' : '×'}
            </button>
          </div>
          <span className="cs-muted cs-habits-cal-meta">
            {row.completedCount} done{row.averageIntensity !== null ? ` · ${row.averageIntensity}%` : ''}
          </span>
        </div>
        <div className="cs-habits-cal-body" onMouseLeave={clearReadout}>
          <div className="cs-habits-cal-weekdays" aria-hidden="true">
            {WEEKDAYS_CAL.map((w, i) => (
              <span key={i}>{w}</span>
            ))}
          </div>
          <div className="cs-habits-cal-weeks">
            {weeks.map((week, wi) => (
              <div key={wi} className="cs-habits-cal-week">
                {week.map((cell, di) => {
                  if (!cell) {
                    return <div key={`pad-${wi}-${di}`} className="cs-habits-cal-pad" aria-hidden="true" />;
                  }
                  const ci = cellIdx;
                  cellIdx += 1;
                  return (
                    <div
                      key={cell.dateIso}
                      className={`cs-habits-cal-cell${cell.isToday ? ' is-today' : ''}`}
                      style={needsCustomCellStyle(cell) ? habitCellStyle(cell) : undefined}
                      data-tier={cellVisualTier(cell)}
                      data-intensity={cell.intensity === null ? 'none' : String(cell.intensity)}
                      data-c={ci}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  return (
    <section className="cs-habits" aria-label="Regular quests consistency heatmap">
      <div className="cs-stats-kpi-grid">
        <div className="cs-chart-box cs-training-kpi">
          <span className="cs-muted">Regular quests</span>
          <strong>{visibleRows.length}</strong>
          <span className="cs-muted">
            {kpiSummary.activeHabits} active{hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ' in window'}
          </span>
        </div>
        <div className="cs-chart-box cs-training-kpi">
          <span className="cs-muted">Completions</span>
          <strong>{kpiSummary.totalLogged}</strong>
          <span className="cs-muted">{model.dates.length} days ({startLabel.slice(5)} to {endLabel.slice(5)})</span>
        </div>
        <div className="cs-chart-box cs-training-kpi">
          <span className="cs-muted">Mean intensity</span>
          <strong>{kpiSummary.overallAverageIntensity !== null ? `${kpiSummary.overallAverageIntensity}%` : '—'}</strong>
          <span className="cs-muted">0–100 across logged days</span>
        </div>
        <div className="cs-chart-box cs-training-kpi">
          <span className="cs-muted">Done today</span>
          <strong>{kpiSummary.doneToday}</strong>
          <span className="cs-muted">{kpiSummary.totalMissed > 0 ? `${kpiSummary.totalMissed} missed in range` : 'Read-only view'}</span>
        </div>
      </div>

      <div className="cs-chart-box cs-habits-panel" onMouseOver={handleCellHover}>
        <div className="cs-habits-toolbar">
          <div className="cs-habits-btn-group" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`cs-btn ${range === r.id ? 'cs-btn-gold' : ''}`}
                onClick={() => setRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>

          <div className="cs-habits-toolbar-right">
            <div className="cs-habits-btn-group" role="group" aria-label="Grouping">
              <button
                type="button"
                className={`cs-btn ${grouped ? 'cs-btn-gold' : ''}`}
                onClick={() => setGrouped(true)}
              >
                Grouped
              </button>
              <button
                type="button"
                className={`cs-btn ${!grouped ? 'cs-btn-gold' : ''}`}
                onClick={() => setGrouped(false)}
              >
                Flat
              </button>
            </div>

            <div className="cs-habits-btn-group" role="group" aria-label="Heatmap layout">
              <button
                type="button"
                className={`cs-btn ${mode === 'timeline' ? 'cs-btn-gold' : ''}`}
                onClick={() => setMode('timeline')}
              >
                Timeline
              </button>
              <button
                type="button"
                className={`cs-btn ${mode === 'calendar' ? 'cs-btn-gold' : ''}`}
                onClick={() => setMode('calendar')}
              >
                Calendar
              </button>
            </div>

            {hiddenCount > 0 ? (
              <div className="cs-habits-btn-group">
                <button
                  type="button"
                  className={`cs-btn ${showHidden ? 'cs-btn-gold' : ''}`}
                  onClick={() => setShowHidden((v) => !v)}
                >
                  {showHidden ? `Hide hidden (${hiddenCount})` : `Show hidden (${hiddenCount})`}
                </button>
                {showHidden && hiddenCount > 1 ? (
                  <button type="button" className="cs-btn" onClick={restoreAll}>
                    Restore all
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {displayRows.length === 0 ? (
          <div className="cs-habits-all-hidden">
            <p className="cs-muted">All {hiddenCount} regular quests are currently hidden.</p>
            <button type="button" className="cs-btn cs-btn-gold" onClick={() => setShowHidden(true)}>
              Show hidden ({hiddenCount})
            </button>
          </div>
        ) : mode === 'timeline' ? (
          <div className="cs-habits-heatmap" role="region" aria-label="Shared daily regular quests timeline">
            <div className="cs-habits-axis-row">
              <div className="cs-habits-label-col cs-muted">Priority · Quest</div>
              <div className="cs-habits-strip cs-habits-axis-strip">
                {model.dates.map((d, idx) => {
                  const lbl = tickSet.get(idx);
                  return (
                    <div key={d} className="cs-habits-axis-slot">
                      {lbl ? <span className="cs-habits-axis-lbl">{lbl}</span> : null}
                    </div>
                  );
                })}
              </div>
              <div className="cs-habits-stat-col cs-muted">Done</div>
            </div>

            {grouped ? (
              <div className="cs-habits-groups">
                {displayGroups.map((group) => {
                  const isCollapsed = collapsedSet.has(group.id);
                  return (
                    <div key={group.id} className="cs-habits-group" data-group={group.id}>
                      <button
                        type="button"
                        className="cs-habits-group-head"
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleGroup(group.id)}
                      >
                        <span className="cs-habits-group-chevron" aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                        <span className="cs-habits-group-title">{group.label}</span>
                        <span className="cs-habits-group-meta cs-muted">
                          {group.rows.length} · {group.totalLogged} done
                        </span>
                      </button>
                      {!isCollapsed ? (
                        <div className="cs-habits-rows">
                          {group.rows.map(renderTimelineRow)}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="cs-habits-rows">
                {displayRows.map(renderTimelineRow)}
              </div>
            )}
          </div>
        ) : grouped ? (
          <div className="cs-habits-groups">
            {displayGroups.map((group) => {
              const isCollapsed = collapsedSet.has(group.id);
              return (
                <div key={group.id} className="cs-habits-group" data-group={group.id}>
                  <button
                    type="button"
                    className="cs-habits-group-head"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleGroup(group.id)}
                  >
                    <span className="cs-habits-group-chevron" aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                    <span className="cs-habits-group-title">{group.label}</span>
                    <span className="cs-habits-group-meta cs-muted">
                      {group.rows.length} · {group.totalLogged} done
                    </span>
                  </button>
                  {!isCollapsed ? (
                    <div className="cs-habits-cal-grid">
                      {group.rows.map(renderCalendarCard)}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cs-habits-cal-grid">
            {displayRows.map(renderCalendarCard)}
          </div>
        )}

        <div className="cs-habits-footer">
          <div ref={readoutRef} className="cs-habits-readout cs-muted">{DEFAULT_READOUT}</div>
          <div className="cs-habits-legend" aria-label="Intensity legend">
            {LEGEND_ITEMS.map((item) => (
              <span key={item.label} className="cs-habits-legend-item">
                <i className="cs-habits-legend-swatch" style={item.style} aria-hidden="true" />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
});
