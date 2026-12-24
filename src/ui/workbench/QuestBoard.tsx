import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  cancelQuestReminder,
  requestNotificationPermission,
  scheduleQuestReminder,
} from '../../adapters/notify';
import {
  addDaysIso,
  getScheduledQuestsForDate,
  type QuestSortMode,
  type ScheduledQuest,
} from '../../domain/belts';
import { habitCellStyle } from '../../domain/habitHeatmap';
import { ACTIVITY_END_HOLD_MINS, MOVE_PATTERN } from '../../domain/modeInference';
import { buildQuestInsights } from '../../domain/questInsights';
import { completionDate, tickDay, dueAt, dueTimeForDate, isFrequentHabit, laterItems, questsElsewhere, remindsFor, splitDoNowUpcoming } from '../../domain/questSchedule';
import { localDay } from '../../domain/localDay';
import { OPEN_WORKOUT_EVENT, isStrengthQuest } from '../../domain/workout';
import { workoutGuidance } from '../workoutGuidance';
import type { Quest, QuestKind, QuestOutcome } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { PAINTED_ART } from '../../assets/artManifest';
import '../components/inkIcon.css';
import { Tooltip } from '../components/Tooltip';
import { QuestLinks } from '../components/QuestLinks';
import { QuestDueInput } from '../components/QuestDueInput';
import { questDueField, sortBoardItems } from '../../domain/questDue';
import { questArtwork } from '../questArtwork';
import { QUEST_KIND_META } from '../format';
import { isSensitiveHidden } from '../sensitiveMode';
import { MainQuestBar } from './MainQuestBar';
import { QuestTick } from './QuestTick';
import { withTicked } from './tickedRows';
import { inferQuestTiming } from '../../domain/questTiming';
import './questMiniStrip.css';
import { onQuestFocus } from '../questFocus';
import './questRowLayout.css';
import { QuestSaid, questSaid } from '../components/QuestSaid';
import { ChatHelp } from '../chat/ChatHelp';

interface QuestBoardProps {
  onOpenMainQuest: () => void;
  onSelectQuest: (questId: string) => void;
  onOpenDomain: () => void;
}

const DEFAULT_VISIBLE = 3;
/** CS-89: days shown in the mini-strip on regular Quest Board rows. */
export const MINI_STRIP_DAYS = 14;

const STATUS_TEXT: Record<string, string> = {
  done: 'Done',
  late: 'Late',
  missed: "Didn't do",
  pending: 'Due today',
};

/** CS-89: compact 14-day history strip for a regular quest row (read-only; the row opens the pop-out). */
const QuestMiniStrip = memo(function QuestMiniStrip({ quest, todayIso }: { quest: Quest; todayIso: string }) {
  const insights = useMemo(
    () => buildQuestInsights(quest, [], todayIso, { stripDays: MINI_STRIP_DAYS, maxCorrelations: 0 }),
    [quest, todayIso],
  );
  const done = insights.cells.filter((c) => c.status === 'done' || c.status === 'late').length;
  const label = `Last ${insights.cells.length} days: ${done} done${insights.streak > 0 ? ` · ${insights.streak} streak` : ''}`;
  return (
    <span className="cs-qms" role="img" aria-label={label} title={label} data-testid="quest-mini-strip">
      {insights.cells.map((cell) => (
        <span
          key={cell.dateIso}
          className={`cs-qms-cell${cell.isToday ? ' is-today' : ''}`}
          style={habitCellStyle(cell)}
          title={`${cell.dateIso} · ${STATUS_TEXT[cell.status] ?? (cell.scheduled ? 'Scheduled · no entry' : 'No entry')}`}
          data-status={cell.status}
        />
      ))}
    </span>
  );
});

/** "Tonight 21:00", "Tue 15", for a Later row's show-from time or date. */
export function laterLabel(when: string | undefined, todayIso: string): string {
  if (!when) return '';
  const day = when.slice(0, 10);
  const rawTime = when.length > 10 ? when.slice(11, 16) : '';
  const time = rawTime && rawTime !== '00:00' ? rawTime : '';
  if (day === todayIso) return time ? `Today ${time}` : 'Today';
  const d = new Date(`${day}T12:00:00`);
  const label = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
  return `${day === addDaysIso(todayIso, 1) ? 'Tomorrow' : label}${time ? ` ${time}` : ''}`;
}

/** One short line for the dashboard: the TELOS `why`, else the first sentence of the longer note. */
export function getQuestWhyLine(quest: { why?: string; whyItMatters?: string }): string | null {
  if (quest.why?.trim()) return quest.why.trim();
  const first = quest.whyItMatters?.split(/(?<=[.!?])\s|\n/)[0]?.trim();
  return first || null;
}

/** A one-off whose day has passed, so its time no longer counts down. A repeating Quest goes by its next time instead. */
export const dayGone = (quest: Pick<Quest, 'dueDate' | 'kind' | 'recurrence' | 'daysOfWeek'>, todayIso: string): boolean =>
  questDueField(quest) === 'dueDate' && !!quest.dueDate && quest.dueDate < todayIso;

/** Said on a row that does not show its date already. */
export const fromDay = (dayIso: string) => ({
  label: `from ${new Date(`${dayIso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`,
  urgent: false,
  overdue: true,
});

export function getDueCountdown(
  dueTime: string | undefined,
  now: Date,
  isToday: boolean,
  /** The day the row is for: tomorrow, for a time just after midnight that already shows tonight. */
  dayIso?: string,
): { label: string; urgent: boolean; overdue?: boolean } | null {
  if (!dueTime || !isToday) return null;
  const m = /^(\d{2}):(\d{2})$/.exec(dueTime);
  if (!m) return null;
  const target = dayIso && dayIso > localDay(now) ? new Date(`${dayIso}T12:00:00`) : new Date(now);
  target.setHours(Number(m[1]), Number(m[2]), 0, 0);
  const diffMins = Math.round((target.getTime() - now.getTime()) / 60_000);

  // Late is said calmly, in the same words on every screen.
  if (diffMins < 0) return { label: 'from earlier', urgent: false, overdue: true };
  const hrs = Math.floor(diffMins / 60);
  const mins = diffMins % 60;
  return {
    label: hrs > 0 ? `in ${hrs}h ${mins}m` : `in ${mins}m`,
    urgent: diffMins <= 30,
  };
}

export function QuestBoard({ onOpenMainQuest, onSelectQuest, onOpenDomain }: QuestBoardProps) {
  const {
    sheet,
    todayIso,
    toggleQuestDoneToday,
    setQuestOutcome,
    addQuest,
    shiftQuestOccurrence,
    applyOperations,
  } = useSheetStore();

  const [sortMode, setSortMode] = useState<QuestSortMode>('priority');
  const [dayView, setDayView] = useState<'today' | 'tomorrow'>('today');
  const [now, setNow] = useState(() => new Date());
  const [addingOpen, setAddingOpen] = useState(false);
  const [sparkQuestId, setSparkQuestId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [asTyped, setAsTyped] = useState<string>();
  const [newKind, setNewKind] = useState<QuestKind>('side');
  const [newDueTime, setNewDueTime] = useState('');
  const addFormRef = useRef<HTMLFormElement>(null);
  // CS-172: bring the add box clear of the notice rail (its scroll-margin) so a fresh toast never covers it.
  useEffect(() => {
    if (addingOpen) addFormRef.current?.scrollIntoView({ block: 'nearest' });
  }, [addingOpen]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const tomorrowIso = addDaysIso(todayIso, 1);
  const viewDateIso = dayView === 'tomorrow' ? tomorrowIso : todayIso;

  const scheduled = getScheduledQuestsForDate(
    sheet.quests,
    viewDateIso,
    sheet.calendarEvents,
    sortMode,
  );
  const [showAll, setShowAll] = useState(false);
  const [showAllLater, setShowAllLater] = useState(false);
  const visibleQuests = showAll ? scheduled : scheduled.slice(0, DEFAULT_VISIBLE);
  const hiddenCount = scheduled.length - visibleQuests.length;

  // CS-29: Today splits into Now (showing, overdue, undated P1) and Later (coming up, 14 days).
  const nowLocal = `${todayIso}T${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const rawSplit = splitDoNowUpcoming(sheet.quests, nowLocal);
  // Both columns follow the Priority / Day Order toggle (Priority by default).
  const split = {
    doNow: sortBoardItems(rawSplit.doNow, sortMode),
    upcoming: sortBoardItems(laterItems(rawSplit.upcoming), sortMode),
  };
  // CS-552: the Now list as it stood at the last tick, until the Sheet is left, re-sorted or the day changes.
  const [held, setHeld] = useState<{ day: string; rows: { id: string; dateIso?: string }[] }>();
  const placed = withTicked(split.doNow, held?.day === todayIso ? held.rows : [], sheet.quests, todayIso);
  const holdPlaces = () => setHeld({ day: todayIso, rows: placed.map(({ quest, dateIso }) => ({ id: quest.id, dateIso })) });
  const nowRows: (ScheduledQuest & { occurrenceIso?: string })[] = placed.map(({ quest, dateIso }) => ({
    ...quest,
    occurrenceIso: dateIso ?? todayIso,
    doneToday: quest.completedDates.includes(dateIso ?? todayIso),
    effectiveDueTime: dueTimeForDate(quest, dateIso ?? todayIso),
    shiftedIn: false,
  }));
  // Someday Quests and far-off dates stay out of both columns, so say they are there. Frequent habits are left off Later on purpose.
  const elsewhere = questsElsewhere(sheet.quests, new Set([...split.doNow, ...split.upcoming].map((i) => i.quest.id)), todayIso);
  const elsewhereCount = elsewhere.anyTime.length + elsewhere.others.filter((i) => !isFrequentHabit(i.quest)).length;
  const nowVisible = showAll ? nowRows : nowRows.slice(0, DEFAULT_VISIBLE);
  const laterVisible = showAllLater ? split.upcoming : split.upcoming.slice(0, DEFAULT_VISIBLE);

  const triggerSpark = (questId: string) => {
    setSparkQuestId(questId);
    setTimeout(() => {
      setSparkQuestId((cur) => (cur === questId ? null : cur));
    }, 600);
  };

  /** The day a row's tick is for. One due just after midnight shows the evening before, and a tick then is for its own day. */
  const dayOf = (quest: ScheduledQuest & { occurrenceIso?: string }) =>
    tickDay(quest.occurrenceIso, viewDateIso);

  const handleToggleDone = (quest: ScheduledQuest) => {
    const markingDone = !quest.doneToday;
    holdPlaces();
    toggleQuestDoneToday(quest.id, dayOf(quest));
    if (markingDone) triggerSpark(quest.id);
  };

  const handleSetOutcome = (quest: ScheduledQuest, outcome: QuestOutcome) => {
    const current = quest.completionStatus?.[dayOf(quest)];
    const next = current === outcome ? 'clear' : outcome;
    holdPlaces();
    setQuestOutcome(quest.id, next, dayOf(quest));
    if (next === 'on_time' || next === 'late') {
      triggerSpark(quest.id);
      // CS-33: ticking off a Sport session or workout switches the header mode to Move.
      if (dayView === 'today' && MOVE_PATTERN.test(quest.title)) {
        applyOperations([
          { type: 'logMode', entry: { mode: 'Move', startedAt: new Date().toISOString(), source: 'manual', holdMins: ACTIVITY_END_HOLD_MINS } },
        ]);
      }
    }
  };

  /** CS-53: one tap ticks a Quest, inferring On time or Late from its due time and the player's signals; on a ticked Quest it clears. */
  const handleTick = (quest: ScheduledQuest) => {
    const current = quest.completionStatus?.[dayOf(quest)];
    if (current === 'on_time' || current === 'late' || quest.doneToday) {
      holdPlaces();
      setQuestOutcome(quest.id, 'clear', dayOf(quest));
      return;
    }
    handleSetOutcome(quest, inferQuestTiming(quest, dayOf(quest), new Date(), sheet));
  };

  const handleToggleReminder = async (quest: ScheduledQuest) => {
    const next = !remindsFor(quest);
    if (next) {
      await requestNotificationPermission();
      scheduleQuestReminder({ ...quest, notifyReminder: true }, isSensitiveHidden);
    } else {
      cancelQuestReminder(quest.id);
    }
    applyOperations([{ type: 'toggleQuestReminder', questId: quest.id, enabled: next }]);
  };

  // What they chose themselves wins: a time, or Regular for words that only name one day.
  const readWhen = (kept: string | undefined) => {
    const said = newDueTime ? null : questSaid(newTitle.trim(), kept, todayIso);
    return said && (newKind === 'side' || said.kind === newKind) ? said : null;
  };
  const handleQuickAdd = (e: FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    // A time they chose themselves wins, and then the words are only its name.
    addQuest(readWhen(asTyped) ?? {
      kind: newKind,
      title,
      // CS-172: an undated addition starts at P1 so it lists under Now; a timed one keeps the old P2 default.
      priority: newDueTime ? 2 : 1,
      xpReward: newKind === 'regular' ? 20 : 40,
      dueTime: newDueTime || undefined,
    });
    setNewTitle('');
    setNewDueTime('');
    setAddingOpen(false);
  };

  // CS-51: the strength quest names the day's lift and carries the weekly training nudge.
  const workoutDisplay = workoutGuidance(sheet.quests, sheet.workoutLog, sheet.workoutPlan, todayIso);
  const questTitle = workoutDisplay.titleFor;

  const renderRow = (quest: ScheduledQuest, occurrenceIso: string = viewDateIso) => {
        const kindMeta = QUEST_KIND_META[quest.kind];
        const outcome = quest.completionStatus?.[viewDateIso];
        const isMissed = outcome === 'missed';
        const countdown =
          !quest.doneToday && !isMissed
            ? getDueCountdown(quest.effectiveDueTime, now, dayView === 'today' && !dayGone(quest, todayIso), occurrenceIso)
            : null;
        const why = isStrengthQuest(quest) ? workoutDisplay.why : getQuestWhyLine(quest);

        return (
          <div
            key={quest.id}
            data-sensitive={quest.sensitive ? '' : undefined}
            onFocus={onQuestFocus}
            className={`cs-quest-row cs-quest-prio-${quest.priority} ${quest.doneToday ? 'is-done' : ''} ${isMissed ? 'is-missed' : ''} ${countdown?.urgent ? 'is-urgent' : ''}`}
          >
            <Tooltip
              content={
                quest.doneToday
                  ? `Completed (${outcome === 'late' ? 'late' : 'on time'}) — click to unmark`
                  : `${kindMeta.label} — click to mark complete (+${quest.xpReward} XP)`
              }
            >
              <button
                type="button"
                className={`cs-quest-icon-btn is-${quest.kind} ${quest.doneToday ? 'is-done' : ''} ${isMissed ? 'is-missed' : ''}`}
                onClick={() => handleToggleDone(quest)}
                aria-label={quest.doneToday ? `Unmark ${quest.title}` : `Complete ${quest.title}`}
              >
                <img src={questArtwork(quest.title, kindMeta.icon)} alt="" />
                {quest.doneToday && (
                  <span className="cs-quest-status-badge is-done" aria-hidden="true">✓</span>
                )}
                {isMissed && (
                  <span className="cs-quest-status-badge is-missed" aria-hidden="true">✕</span>
                )}
                {sparkQuestId === quest.id && <span className="cs-spark-burst" aria-hidden="true" />}
              </button>
            </Tooltip>

            <div className="cs-quest-body">
              <div className="cs-quest-line">
                <span className="cs-sr-only">Priority {quest.priority}</span>
                <button
                  type="button"
                  className="cs-quest-title-btn"
                  onClick={() => onSelectQuest(quest.id)}
                >
                  {questTitle(quest)}
                </button>
                <QuestLinks links={quest.links} compact />
                {countdown && (
                  <span className={`cs-quest-countdown ${countdown.overdue ? 'is-overdue' : countdown.urgent ? 'is-urgent' : ''}`}>
                    {countdown.label}
                  </span>
                )}
              </div>
              {why && <div className="cs-quest-why">{why}</div>}
              {quest.kind === 'regular' && <QuestMiniStrip quest={quest} todayIso={todayIso} />}
            </div>

            <div className="cs-quest-side">
              {workoutDisplay.canStart(quest) && !quest.doneToday && (
              <button
                type="button"
                className="cs-quest-start"
                onClick={() => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))}
              >
                ▶ Start
              </button>
              )}
              <div className="cs-quest-actions">
                <QuestDueInput
                  quest={quest}
                  occurrenceIso={occurrenceIso}
                  onMoved={() => setHeld((was) => was && { ...was, rows: was.rows.filter((r) => r.id !== quest.id) })}
                />
                <Tooltip content={remindsFor(quest) ? 'Timed reminder on (click to mute)' : 'Turn on timed reminder'}>
                  <button
                    type="button"
                    className={`cs-mini-btn ${remindsFor(quest) ? 'is-on' : ''}`}
                    onClick={() => void handleToggleReminder(quest)}
                    aria-label="Toggle reminder"
                    aria-pressed={remindsFor(quest)}
                  >
                    <img className={`cs-ink-icon ${remindsFor(quest) ? '' : 'is-off'}`} src={PAINTED_ART.uiBell} alt="" />
                  </button>
                </Tooltip>
                <Tooltip content={`Move to ${addDaysIso(dayOf(quest), 1)}`}>
                  <button
                    type="button"
                    className="cs-mini-btn"
                    onClick={() => shiftQuestOccurrence(quest.id, dayOf(quest), addDaysIso(dayOf(quest), 1))}
                  >
                    +1d
                  </button>
                </Tooltip>
              </div>
              <QuestTick
                title={quest.title}
                outcome={outcome ?? (quest.doneToday ? 'on_time' : undefined)}
                onTick={() => handleTick(quest)}
                onChoose={(o) => {
                  if (o !== outcome) handleSetOutcome(quest, o);
                }}
              />
            </div>
          </div>
        );
  };

  return (
    <section className="cs-panel" aria-label="Quests">
      <div className="cs-panel-title">
        <Tooltip content="Open full-screen Quests Quadrant & complete quest board">
          <button
            type="button"
            className="cs-heading-link is-gold"
            onClick={onOpenDomain}
          >
            <span className="cs-quests-bang" aria-hidden="true">!</span>
            <span>Quests</span>
            <span className="cs-heading-count">{dayView === 'today' ? nowRows.length + split.upcoming.length : scheduled.length} ↗</span>
          </button>
        </Tooltip>

        <div className="cs-quest-toggles">
          <div className="cs-segmented" role="group" aria-label="Quest day">
            <button
              type="button"
              className={`cs-btn ${dayView === 'today' ? 'cs-btn-gold' : ''}`}
              onClick={() => { setHeld(undefined); setDayView('today'); }}
            >
              Today
            </button>
            <button
              type="button"
              className={`cs-btn ${dayView === 'tomorrow' ? 'cs-btn-gold' : ''}`}
              onClick={() => { setHeld(undefined); setDayView('tomorrow'); }}
            >
              Tomorrow
            </button>
          </div>

          <div className="cs-segmented" role="group" aria-label="Quest sort">
            <Tooltip content="Sort by priority rank + calendar/due urgency">
              <button
                type="button"
                className={`cs-btn ${sortMode === 'priority' ? 'cs-btn-gold' : ''}`}
                onClick={() => { setHeld(undefined); setSortMode('priority'); }}
              >
                Priority
              </button>
            </Tooltip>
            <Tooltip content="Sort chronologically by due time">
              <button
                type="button"
                className={`cs-btn ${sortMode === 'dayOrder' ? 'cs-btn-gold' : ''}`}
                onClick={() => { setHeld(undefined); setSortMode('dayOrder'); }}
              >
                Day Order
              </button>
            </Tooltip>
          </div>

          {!addingOpen && (
            <button
              type="button"
              className="cs-btn cs-btn-gold cs-quest-add-btn"
              onClick={() => setAddingOpen(true)}
            >
              + Add quest
            </button>
          )}
        </div>
      </div>

      <MainQuestBar onOpen={onOpenMainQuest} />

      {dayView === 'today' ? (
        <div className="cs-quest-split">
          <div className="cs-quest-col">
            <div className="cs-quest-col-head">Now <span>{split.doNow.filter(({ quest, dateIso }) => quest.completionStatus?.[tickDay(dateIso, todayIso)] !== 'missed').length}</span></div>
            <div className="cs-quest-list">
              {nowVisible.length === 0 ? <p className="cs-muted">Nothing due right now.</p> : nowVisible.map((q) => renderRow(q, q.occurrenceIso))}
            </div>
            {nowRows.length > DEFAULT_VISIBLE ? (
              <button type="button" className="cs-link-action" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show top 3' : `Show ${nowRows.length - DEFAULT_VISIBLE} more`}
              </button>
            ) : null}
          </div>
          <div className="cs-quest-col">
            <div className="cs-quest-col-head">Later <span>{split.upcoming.length}</span></div>
            <ul className="cs-later-list">
              {laterVisible.map((item) => {
                const whenStr = dueAt(item);
                const isTodayLater = whenStr.slice(0, 10) === todayIso;
                const timePart = whenStr.slice(11, 16) || undefined;
                const laterCountdown = isTodayLater ? getDueCountdown(timePart, now, true) : null;
                return (
                <li key={`${item.quest.id}-${item.dateIso}`} onFocus={onQuestFocus} className={`cs-later-item cs-quest-prio-${item.quest.priority}`} title={`Priority ${item.quest.priority}`}>
                  <button type="button" className="cs-later-row" onClick={() => onSelectQuest(item.quest.id)}>
                    <span className="cs-later-when">
                      {laterCountdown ? (
                        <span className={`cs-quest-countdown ${laterCountdown.overdue ? 'is-overdue' : laterCountdown.urgent ? 'is-urgent' : ''}`}>
                          {laterCountdown.label}
                        </span>
                      ) : (
                        laterLabel(whenStr, todayIso)
                      )}
                    </span>
                    <span className="cs-later-title">
                      {workoutDisplay.nextTitleFor(item.quest)}
                      {laterCountdown && timePart ? <small className="cs-later-time"> · {timePart}</small> : null}
                    </span>
                    {item.quest.kind === 'regular' && <QuestMiniStrip quest={item.quest} todayIso={todayIso} />}
                  </button>
                  <QuestDueInput quest={item.quest} occurrenceIso={item.dateIso} />
                  <button
                    type="button"
                    className="cs-later-tick"
                    aria-label={`Done: ${item.quest.title}`}
                    title="Done"
                    onClick={() => {
                      setQuestOutcome(item.quest.id, 'on_time', completionDate(item.quest, todayIso));
                      triggerSpark(item.quest.id);
                    }}
                  />
                </li>
                );
              })}
              {split.upcoming.length === 0 ? <li className="cs-muted">Nothing coming up.</li> : null}
            </ul>
            {split.upcoming.length > DEFAULT_VISIBLE ? (
              <button type="button" className="cs-link-action" onClick={() => setShowAllLater((v) => !v)}>
                {showAllLater ? 'Show top 3' : `Show ${split.upcoming.length - DEFAULT_VISIBLE} more`}
              </button>
            ) : null}
            {elsewhereCount > 0 ? <button type="button" className="cs-link-action" onClick={onOpenDomain}>{elsewhereCount} with no date or further off</button> : null}
          </div>
        </div>
      ) : (
      <div className="cs-quest-list">
        {visibleQuests.length === 0 ? (
          <p className="cs-muted" style={{ margin: '0.3rem 0' }}>
            No quests scheduled for {viewDateIso}.
          </p>
        ) : (
          visibleQuests.map((q) => renderRow(q))
        )}
      </div>
      )}

      {dayView === 'tomorrow' && (hiddenCount > 0 || showAll) && scheduled.length > DEFAULT_VISIBLE && (
        <div style={{ marginTop: '0.2rem', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.4rem' }}>
          <button type="button" className="cs-link-action" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show top 3' : `Show ${hiddenCount} more`}
          </button>
        </div>
      )}

      {addingOpen && (
        <form
          ref={addFormRef}
          className="cs-quest-add-form"
          aria-label="Add quest"
          onSubmit={handleQuickAdd}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setAddingOpen(false);
            }
          }}
          style={{
            marginTop: '0.5rem',
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto auto auto auto',
            gap: '0.35rem',
          }}
        >
          <input
            className="cs-input"
            type="text"
            autoFocus
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="New quest title..."
            aria-label="New quest title"
          />
          <select
            className="cs-select"
            value={newKind}
            onChange={(e) => setNewKind(e.target.value as QuestKind)}
            aria-label="Quest kind"
          >
            <option value="side">Side</option>
            <option value="regular">Regular</option>
          </select>
          <input
            className="cs-input"
            type="time"
            value={newDueTime}
            onChange={(e) => setNewDueTime(e.target.value)}
            aria-label="Optional due time"
            style={{ width: '98px' }}
          />
          <button type="submit" className="cs-btn cs-btn-gold">
            Add
          </button>
          <button
            type="button"
            className="cs-btn"
            onClick={() => setAddingOpen(false)}
          >
            Cancel
          </button>
          {!readWhen(undefined) ? null : <QuestSaid text={newTitle.trim()} asTyped={asTyped} onAsTyped={setAsTyped} sheet={sheet} todayIso={todayIso} />}
          <ChatHelp said={[newTitle]} />
        </form>
      )}
    </section>
  );
}
