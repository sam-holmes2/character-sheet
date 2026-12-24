import { useMemo, useState } from 'react';
import { habitCellStyle, type HabitCell } from '../../domain/habitHeatmap';
import {
  CORRELATION_MIN_GROUP,
  CORRELATION_MIN_TOTAL,
  buildQuestInsights,
} from '../../domain/questInsights';
import type { CheckInReading, Quest } from '../../domain/types';
import { useIsPhone } from '../mobile/useIsPhone';
import './questInsights.css';

interface QuestInsightsPanelProps {
  quest: Quest;
  checkInHistory: readonly CheckInReading[];
  todayIso: string;
  selectedDateIso?: string;
  onSelectDate?: (dateIso: string) => void;
}

function formatDayShort(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
  return dt.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function cellStatusText(cell: HabitCell): string {
  if (cell.status === 'done') return 'Done';
  if (cell.status === 'late') return 'Late';
  if (cell.status === 'missed') return "Didn't do";
  if (cell.status === 'pending') return 'Due today';
  return cell.scheduled ? 'Scheduled · no entry' : 'No entry';
}

export function QuestInsightsPanel({
  quest,
  checkInHistory,
  todayIso,
  selectedDateIso,
  onSelectDate,
}: QuestInsightsPanelProps) {
  const [hovered, setHovered] = useState<string | null>(null);
  const isPhone = useIsPhone();

  const insights = useMemo(
    () => buildQuestInsights(quest, checkInHistory, todayIso),
    [quest, checkInHistory, todayIso],
  );

  const startIso = insights.cells[0]?.dateIso ?? todayIso;
  const endIso = insights.cells[insights.cells.length - 1]?.dateIso ?? todayIso;
  const enoughSamples =
    insights.correlationWindowDays >= CORRELATION_MIN_TOTAL &&
    insights.correlationDoneDays >= CORRELATION_MIN_GROUP &&
    insights.correlationNotDoneDays >= CORRELATION_MIN_GROUP;

  const cadenceSummary =
    insights.rate30d !== null
      ? `${insights.rate30d}% (${insights.done30d}/${insights.scheduled30d})`
      : `${insights.cadence30dPerWeek}/wk`;

  const cadenceTitle = [
    `30d: ${insights.done30d} done (${insights.cadence30dPerWeek}/wk)`,
    insights.cadenceAllPerWeek !== null ? `All-time: ${insights.cadenceAllPerWeek}/wk` : null,
    insights.lastDoneIso ? `Last done: ${insights.lastDoneIso}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="cs-qi-card" aria-label="Quest history and check-in insights">
      <div className="cs-qi-head">
        <span className="cs-qi-readout">{hovered ?? `Last ${insights.cells.length} days`}</span>
        <div className="cs-qi-metrics">
          <span>
            <strong>{insights.totalCompletions}×</strong> total
          </span>
          <span title={cadenceTitle}>
            30d: <strong>{cadenceSummary}</strong>
            {insights.cadenceAllPerWeek !== null ? ` · ${insights.cadenceAllPerWeek}/wk all` : ''}
          </span>
          {insights.streak > 0 ? (
            <span className="cs-qi-streak" title="Current consecutive streak">
              {insights.streak} streak
            </span>
          ) : null}
        </div>
      </div>

      <div
        className="cs-qi-strip"
        role="group"
        aria-label={`Last ${insights.cells.length} days completion strip`}
        onMouseLeave={() => setHovered(null)}
      >
        {insights.cells.map((cell) => {
          const tip = `${formatDayShort(cell.dateIso)} · ${cellStatusText(cell)}`;
          const isSelected = selectedDateIso === cell.dateIso;
          return (
            <button
              key={cell.dateIso}
              type="button"
              className={`cs-qi-cell${cell.isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`}
              style={habitCellStyle(cell)}
              title={tip}
              aria-label={tip}
              data-status={cell.status}
              data-intensity={cell.intensity === null ? 'none' : String(cell.intensity)}
              onMouseEnter={() => setHovered(tip)}
              onFocus={() => setHovered(tip)}
              onBlur={() => setHovered(null)}
              onClick={() => onSelectDate?.(cell.dateIso)}
            />
          );
        })}
      </div>

      <div className="cs-qi-axis" aria-hidden="true">
        <span>{formatDayShort(startIso)}</span>
        <span>{endIso === todayIso ? 'Today' : formatDayShort(endIso)}</span>
      </div>

      {isPhone ? null : (
        <div className="cs-qi-corr-row" aria-label="Check-in measure correlations">
          <span className="cs-qi-corr-label">Check-in links:</span>
          {insights.topCorrelations.length > 0 ? (
            insights.topCorrelations.map((c) => {
              const sign = c.delta >= 0 ? '+' : '';
              const rSign = c.r >= 0 ? '+' : '';
              const tip = `${c.label}: ${c.meanWhenDone} on done days (n=${c.doneDays}) vs ${c.meanWhenNotDone} on off days (n=${c.notDoneDays}) · r = ${rSign}${c.r.toFixed(2)}`;
              return (
                <span
                  key={c.measureId}
                  className={`cs-qi-corr-pill ${c.delta >= 0 ? 'is-pos' : 'is-neg'}`}
                  title={tip}
                >
                  <span>{c.label}</span>
                  <strong>{`${sign}${c.delta.toFixed(1)}`}</strong>
                </span>
              );
            })
          ) : (
            <span className="cs-qi-empty">
              {enoughSamples
                ? `No clear link across ${insights.correlationWindowDays} paired check-in days.`
                : `Need ${CORRELATION_MIN_TOTAL}+ check-in days (${CORRELATION_MIN_GROUP}+ done, ${CORRELATION_MIN_GROUP}+ off) — currently ${insights.correlationDoneDays} done / ${insights.correlationNotDoneDays} off.`}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
