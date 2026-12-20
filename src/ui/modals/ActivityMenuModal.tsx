import type React from 'react';
import { useMemo, useState } from 'react';
import { isTimeInWindow } from '../../domain/activityMenu';
import { MODES, MODE_META, MOVE_SUBS, XP_MODES, shownModes, shownMoveSubs, typicalDay, type MoveSub } from '../../domain/modeInference';
import { MODE_ART } from '../modeArt';
import { useSheetStore } from '../../state/useSheetStore';
import { useCurrentMode } from '../useCurrentMode';
import { useEscapeClose } from '../components/useEscapeClose';
import { ModeDonut, formatMins } from '../components/ModeDonut';

export interface ActivityMenuModalProps {
  open: boolean;
  initialWindowId?: string | null;
  onClose: (dismissedWindowId?: string) => void;
}

const DAY_MINS = 24 * 60;

/**
 * CS-31: one visual menu. A big pie of a typical day, then every mode once as a painted tile.
 * Mode time is always tracked from switch to switch, so there is no separate rest timer.
 */
export function ActivityMenuModal({ open, initialWindowId, onClose }: ActivityMenuModalProps) {
  const { sheet, todayIso, applyOperations, logActivityChoice } = useSheetStore();
  const now = new Date();
  const mode = useCurrentMode(now);
  const [moveOpen, setMoveOpen] = useState(false);

  // A time window (e.g. the 22:30 wind-down) only adds its few suggestions; editing windows lives in data.
  const window = useMemo(
    () =>
      sheet.activityMenus.find((m) => m.id === initialWindowId) ??
      sheet.activityMenus.find((m) => m.enabled && isTimeInWindow(new Date(), m.startTime, m.endTime, m.daysOfWeek)) ??
      null,
    [sheet.activityMenus, initialWindowId],
  );
  const close = () => onClose(window?.id);
  useEscapeClose(open, close);

  const todayStart = useMemo(() => {
    const [y, m, d] = todayIso.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  }, [todayIso]);
  const typical = useMemo(() => typicalDay(sheet.modeLog ?? [], todayStart), [sheet.modeLog, todayStart]);
  const ranked = MODES.filter((m) => typical.mins[m]).sort((a, b) => (typical.mins[b] ?? 0) - (typical.mins[a] ?? 0));
  const logged = ranked.reduce((a, m) => a + (typical.mins[m] ?? 0), 0);

  if (!open) return null;

  const lastEntry = [...(sheet.modeLog ?? [])].reverse().find((e) => !e.gap);
  const sinceMins =
    mode && lastEntry?.mode === mode.mode ? Math.max(0, Math.round((now.getTime() - Date.parse(lastEntry.startedAt)) / 60_000)) : null;

  const pick = (m: (typeof MODES)[number], sub?: MoveSub) => {
    applyOperations([{ type: 'logMode', entry: { mode: m, startedAt: new Date().toISOString(), source: 'manual', ...(sub ? { sub } : {}) } }]);
    setMoveOpen(false);
    close();
  };

  return (
    <div className="cs-backdrop is-center" role="dialog" aria-modal="true" aria-label="Activity" onClick={close}>
      <div className="cs-modal cs-modal-wide cs-activity" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="cs-activity-close" aria-label="Close" onClick={close}>
          ×
        </button>

        <section className="cs-activity-day" aria-label="Your typical day">
          <ModeDonut
            className="cs-activity-donut"
            mins={typical.mins}
            of={DAY_MINS}
            label={mode ? mode.mode : 'Typical day'}
            sub={mode ? (sinceMins ? `for ${formatMins(sinceMins)}` : 'now') : typical.days ? `${typical.days} days` : 'builds as you go'}
          />
          <div className="cs-activity-legend">
            <h2 className="cs-activity-title">Your typical day</h2>
            {ranked.length ? (
              <ul>
                {ranked.map((m) => (
                  <li key={m} style={{ '--mode': MODE_ART[m].colour } as React.CSSProperties}>
                    <img src={MODE_ART[m].icon} alt="" />
                    <span>
                      {m}
                      {m === 'Move' && Object.keys(typical.subs).length ? (
                        <small className="cs-activity-subs">
                          {MOVE_SUBS.filter((x) => typical.subs[x]).map((x) => `${x} ${formatMins(typical.subs[x] ?? 0)}`).join(' · ')}
                        </small>
                      ) : null}
                    </span>
                    <strong>{formatMins(typical.mins[m] ?? 0)}</strong>
                  </li>
                ))}
                <li className="is-untracked">
                  <span>Untracked</span>
                  <strong>{formatMins(Math.max(0, DAY_MINS - logged))}</strong>
                </li>
              </ul>
            ) : (
              <p className="cs-muted">Pick what you're doing below. CS keeps timing each mode until you switch, and your typical day fills in here.</p>
            )}
          </div>
        </section>

        {moveOpen && (
          <div className="cs-activity-ideas cs-activity-move" role="group" aria-label="What kind of movement?">
            {shownMoveSubs(sheet.modeLog).map((x) => (
              <button key={x} type="button" className="cs-am-rec-btn" onClick={() => pick('Move', x)}>
                {x}
              </button>
            ))}
            <button type="button" className="cs-am-rec-btn" onClick={() => pick('Move')}>
              Other movement
            </button>
          </div>
        )}

        <div className="cs-mode-tiles">
          {shownModes(sheet.modeLog).map((m) => (
            <button
              key={m}
              type="button"
              className={`cs-mode-tile ${mode?.mode === m ? 'is-current' : ''}`}
              style={{ '--mode': MODE_ART[m].colour, '--scene': `url(/assets/scenes/${MODE_ART[m].scene}.svg)` } as React.CSSProperties}
              title={MODE_META[m].hint}
              aria-pressed={mode?.mode === m}
              onClick={() => (m === 'Move' ? setMoveOpen((v) => !v) : pick(m))}
            >
              <img className="cs-mode-tile-icon" src={MODE_ART[m].icon} alt="" />
              <span className="cs-mode-tile-name">{m}</span>
              {XP_MODES.includes(m) ? <span className="cs-mode-tile-xp" title="Earns XP while you're in it">+XP</span> : null}
              <span className="cs-mode-tile-hint">{typical.mins[m] ? `${formatMins(typical.mins[m] ?? 0)} a day` : MODE_META[m].hint}</span>
            </button>
          ))}
        </div>

        {window && window.activities.length > 0 && (
          <div className="cs-activity-ideas" aria-label={window.title}>
            {window.activities.map((a) => (
              <button
                key={a.id}
                type="button"
                className="cs-am-rec-btn"
                onClick={() => {
                  logActivityChoice(window.id, a.title, todayIso);
                  close();
                }}
              >
                {a.title}
                {a.durationMins ? <span className="cs-am-rec-mins">{a.durationMins}m</span> : null}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
