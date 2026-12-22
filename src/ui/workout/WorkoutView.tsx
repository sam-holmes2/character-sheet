import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ACTIVITY_END_HOLD_MINS, WORKOUT_HOLD_MINS } from '../../domain/modeInference';
import { makeId } from '../../domain/actions';
import type { SheetOperation } from '../../domain/types';
import {
  isSport,
  workoutDayName,
  SECTION_META,
  STRENGTH_RE,
  WORKOUT_DAYS,
  buildWorkoutPlan,
  lastLogged,
  openSession,
  currentRoutines,
  newExerciseKey,
  routineFor,
  startSession,
  syncSessionToPlan,
  upsertSession,
  type RoutineExercise,
  type WorkoutRoutines,
  type WorkoutDay,
  type WorkoutEntry,
  type WorkoutSection,
  type WorkoutSession,
} from '../../domain/workout';
import { useSheetStore } from '../../state/useSheetStore';
import type { RoutineId } from '../../domain/workout';
import { useEscapeClose } from '../components/useEscapeClose';
import { movementSnippet, newBests } from '../../domain/trainingStats';
import { getCapabilities } from '../capabilities';
import { cancelRestTimerNotification, scheduleRestTimerNotification } from '../../adapters/nativeNotify';
import { loadNativeNotifyPrefs } from '../../adapters/notify';
import { isNativeApp } from '../../platform';
import './workout.css';

const REST_OPTIONS = [60, 90, 120, 180] as const;
const SECTIONS: WorkoutSection[] = ['warmup', 'main', 'cooldown'];

function fmtClock(totalSecs: number): string {
  const s = Math.max(0, Math.round(totalSecs));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function beep(): void {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    [0, 0.25, 0.5].forEach((t) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + 0.2);
    });
    navigator.vibrate?.([200, 100, 200]);
  } catch {
    /* sound is optional */
  }
}

export interface WorkoutViewProps {
  open: boolean;
  initialDay: WorkoutDay;
  onClose: () => void;
}

/** CS-51 full-screen session: warm-up, the day's lift, cooldown. Big targets, readable from the floor. */
export function WorkoutView({ open, initialDay, onClose }: WorkoutViewProps) {
  const { sheet, todayIso, applyOperations } = useSheetStore();
  const [session, setSession] = useState<WorkoutSession | null>(null);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [adding, setAdding] = useState<RoutineId | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<WorkoutRoutines | null>(null);
  const [finishing, setFinishing] = useState(false);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEscapeClose(open, onClose);

  // Resume today's open session; otherwise show the picker (CS-68) and start nothing yet.
  useEffect(() => {
    if (!open) return;
    setDraft(null);
    setAdding(null);
    setExpanded(null);
    setEditing(false);
    setFinishing(false);
    // A session holding only a Brain dump (no exercises yet) still resumes, so the note is never orphaned (CS-273).
    const existing =
      openSession(sheet.workoutLog, todayIso) ??
      [...(sheet.workoutLog ?? [])].reverse().find((s) => s.date === todayIso && !s.finishedAt && s.note?.trim()) ??
      null;
    if (existing) {
      const synced = syncSessionToPlan(existing, sheet.quests, sheet.workoutPlan, sheet.workoutLog);
      setSession(synced);
      if (JSON.stringify(synced.entries) !== JSON.stringify(existing.entries)) {
        applyOperations([{ type: 'saveWorkout', session: synced }]);
      }
      return;
    }
    setSession(null);
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Starts a fresh session for the picked day and switches the header to Move. */
  const begin = (day: WorkoutDay) => {
    const fresh = startSession(sheet.quests, sheet.workoutPlan, sheet.workoutLog, day, todayIso, new Date(), makeId('workout'));
    setSession(fresh);
    applyOperations([
      { type: 'saveWorkout', session: fresh },
      { type: 'logMode', entry: { mode: 'Move', startedAt: new Date().toISOString(), source: 'manual', holdMins: WORKOUT_HOLD_MINS } },
    ]);
  };

  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [open]);

  // Keep the screen awake while training.
  useEffect(() => {
    if (!open) return;
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => {});
    return () => void lock?.release().catch(() => {});
  }, [open]);

  const restLeft = restEndsAt ? (restEndsAt - now) / 1000 : null;
  useEffect(() => {
    if (restEndsAt && now >= restEndsAt) {
      beep();
      setRestEndsAt(null);
      if (isNativeApp()) void cancelRestTimerNotification();
    }
  }, [now, restEndsAt]);

  const startRestTimer = (seconds: number) => {
    const endsAt = Date.now() + seconds * 1000;
    setRestEndsAt(endsAt);
    if (isNativeApp()) {
      void loadNativeNotifyPrefs().then((prefs) => scheduleRestTimerNotification(endsAt, prefs.restTimerEnabled));
    }
  };

  const stopRestTimer = () => {
    setRestEndsAt(null);
    if (isNativeApp()) void cancelRestTimerNotification();
  };

  const persist = useCallback(
    (next: WorkoutSession, extra: SheetOperation[] = []) => {
      const update = extra.find((op) => op.type === 'setWorkoutPlan');
      const workoutPlan = update ? { ...sheet.workoutPlan, ...update.patch } : sheet.workoutPlan;
      setSession(next);
      applyOperations([{ type: 'saveWorkout', session: next }, ...extra]);
      // Dev server only (loopback): mirror for the pt-review skill. Fails silently elsewhere.
      // Never from automated browsers (smoke, screenshots): their throwaway sessions would overwrite the local mirror.
      if (import.meta.env.DEV && !navigator.webdriver) {
        void getCapabilities().then((caps) => {
          if (!caps.workoutLog) return;
          return fetch('/__workout-log', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ workoutLog: upsertSession(sheet.workoutLog, next), workoutPlan: workoutPlan ?? null }),
          });
        }).catch(() => {});
      }
    },
    [applyOperations, sheet.workoutLog, sheet.workoutPlan],
  );

  const planByKey = useMemo(() => {
    const plan = session ? buildWorkoutPlan(sheet.quests, session.day, sheet.workoutPlan) : [];
    return new Map(plan.map((p) => [p.key, p]));
  }, [sheet.quests, sheet.workoutPlan, session?.day]);

  if (!open) return null;

  if (!session) {
    const lastOf = (d: WorkoutDay) =>
      [...(sheet.workoutLog ?? [])].filter((s) => s.day === d && s.finishedAt).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.date;
    return (
      <div className="cs-wo" role="dialog" aria-modal="true" aria-label="Pick a workout">
        <header className="cs-wo-top">
          <h1 className="cs-wo-pick-title">Pick a workout</h1>
          <button type="button" className="cs-wo-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="cs-wo-pick">
          {WORKOUT_DAYS.map((d) => {
            const last = lastOf(d);
            const count = buildWorkoutPlan(sheet.quests, d, sheet.workoutPlan).length;
            return (
              <button key={d} type="button" className={`cs-wo-pick-btn ${d === initialDay ? 'is-next' : ''}`} onClick={() => begin(d)}>
                <span className="cs-wo-pick-name">{workoutDayName(sheet.workoutPlan, d)}</span>
                {d === initialDay && <span className="cs-wo-pick-badge">Up next</span>}
                <span className="cs-wo-pick-meta">
                  {count} exercises · {last ? `last ${last.slice(5)}` : 'not done yet'}
                </span>
              </button>
            );
          })}
        </div>
        <MovementSnippetCard log={sheet.workoutLog} todayIso={todayIso} />
      </div>
    );
  }

  const entries = session.entries;
  const doneCount = entries.filter((e) => e.done).length;
  const nextKey = entries.find((e) => !e.done)?.key ?? null;
  const elapsed = (now - Date.parse(session.startedAt)) / 1000;

  const patchEntry = (key: string, patch: Partial<WorkoutEntry>, save: boolean) => {
    const next = { ...session, entries: entries.map((e) => (e.key === key ? { ...e, ...patch } : e)) };
    if (save) persist(next);
    else {
      setSession(next);
      applyOperations([{ type: 'saveWorkout', session: next }]);
    }
  };

  const toggle = (entry: WorkoutEntry) => {
    const done = !entry.done;
    patchEntry(entry.key, { done }, true);
    if (done) {
      const idx = entries.findIndex((e) => e.key === entry.key);
      const following = entries.slice(idx + 1).find((e) => !e.done);
      if (following) setTimeout(() => rowRefs.current[following.key]?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
    }
  };

  const switchDay = (day: WorkoutDay) => {
    if (day === session.day) return;
    const loggedLift = entries.some((e) => e.section === 'main' && (e.done || e.reps || e.note || e.weightEdited));
    if (loggedLift && !window.confirm('Switch workout? This replaces today’s lifting entries. Warm-up and cooldown stay.')) return;
    const fresh = startSession(sheet.quests, sheet.workoutPlan, sheet.workoutLog, day, todayIso, new Date(), session.id);
    // Keep warm-up and cooldown progress; only the lift changes.
    const keep = new Map(entries.filter((e) => e.section !== 'main').map((e) => [e.key, e]));
    // The Brain dump belongs to the session, not the day: carry it across (CS-273).
    persist({ ...fresh, startedAt: session.startedAt, note: session.note, entries: fresh.entries.map((e) => keep.get(e.key) ?? e) });
  };

  /** Saves the Brain dump on every keystroke so a reload or crash keeps the latest draft (CS-273). */
  const patchNote = (note: string) => {
    const next = { ...session, note };
    setSession(next);
    applyOperations([{ type: 'saveWorkout', session: next }]);
  };

  const finish = () => setFinishing(true);

  const completeFinish = () => {
    const finished = { ...session, finishedAt: new Date().toISOString() };
    const ops: SheetOperation[] = [];
    const strength = sheet.quests.find((q) => q.kind === 'regular' && !isSport(q.title) && STRENGTH_RE.test(q.title));
    const mobility = sheet.quests.find((q) => q.kind === 'regular' && /mobility/i.test(q.title));
    if (strength && entries.some((e) => e.section === 'main' && e.done)) {
      ops.push({ type: 'setQuestOutcome', questId: strength.id, outcome: 'on_time', dateIso: todayIso });
    }
    if (mobility && entries.some((e) => e.section !== 'main' && e.done)) {
      ops.push({ type: 'setQuestOutcome', questId: mobility.id, outcome: 'on_time', dateIso: todayIso });
    }
    ops.push({ type: 'logMode', entry: { mode: 'Move', startedAt: new Date().toISOString(), source: 'manual', holdMins: ACTIVITY_END_HOLD_MINS } });
    persist(finished, ops);
    stopRestTimer();
    setFinishing(false);
    onClose();
  };

  // ---- Inline editing of the routines (names, default weight, cue, order) ----
  const routines = draft ?? currentRoutines(sheet.quests, sheet.workoutPlan);
  const commitRoutines = (next: WorkoutRoutines) => {
    setDraft(null);
    const plan = { ...sheet.workoutPlan, routines: next };
    const synced = syncSessionToPlan(session, sheet.quests, plan, sheet.workoutLog);
    persist(synced, [{ type: 'setWorkoutPlan', patch: { routines: next } }]);
  };
  const patchDraft = (id: RoutineId, key: string, patch: Partial<RoutineExercise>) => {
    const updated = { ...routines, [id]: routines[id].map((x) => (x.key === key ? { ...x, ...patch } : x)) };
    setDraft(updated);
    if (!editing) applyOperations([{ type: 'setWorkoutPlan', patch: { routines: updated } }]);
  };
  const moveEx = (id: RoutineId, key: string, dir: -1 | 1) => {
    const list = [...routines[id]];
    const i = list.findIndex((x) => x.key === key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    commitRoutines({ ...routines, [id]: list });
  };
  const removeEx = (id: RoutineId, key: string) => {
    commitRoutines({ ...routines, [id]: routines[id].filter((x) => x.key !== key) });
  };
  const addEx = (id: RoutineId, name = 'New exercise') => {
    const key = newExerciseKey(routines, id, `${name}-${Date.now().toString(36)}`);
    commitRoutines({ ...routines, [id]: [...routines[id], { key, name }] });
  };

  const review = sheet.workoutPlan?.reviewNote;

  return (
    <div className="cs-wo" role="dialog" aria-modal="true" aria-label="Workout">
      <header className="cs-wo-top">
        <div className="cs-wo-days" role="group" aria-label="Workout day">
          {WORKOUT_DAYS.map((d) => (
            <button
              key={d}
              type="button"
              className={`cs-wo-day ${session.day === d ? 'is-on' : ''}`}
              onClick={() => switchDay(d)}
              aria-pressed={session.day === d}
            >
              {workoutDayName(sheet.workoutPlan, d)}
            </button>
          ))}
        </div>
        <div className="cs-wo-clock" aria-label="Session time">{fmtClock(elapsed)}</div>
        <div className="cs-wo-count">
          {doneCount}/{entries.length}
        </div>
        <div className="cs-wo-rest">
          {restLeft !== null ? (
            <button type="button" className="cs-wo-rest-live" onClick={stopRestTimer} aria-label="Stop rest timer">
              Rest {fmtClock(restLeft)}
            </button>
          ) : (
            REST_OPTIONS.map((s) => (
              <button key={s} type="button" className="cs-wo-rest-btn" onClick={() => startRestTimer(s)}>
                {s < 120 ? `${s}s` : `${s / 60}m`}
              </button>
            ))
          )}
        </div>
        <button
          type="button"
          className={`cs-wo-editbtn ${editing ? 'is-on' : ''}`}
          onClick={() => {
            if (editing && draft) commitRoutines(draft);
            setEditing(!editing);
          }}
          aria-pressed={editing}
        >
          {editing ? 'Done' : 'Edit'}
        </button>
        <button type="button" className="cs-wo-finish" onClick={finish}>
          Finish
        </button>
        <button type="button" className="cs-wo-close" onClick={onClose} aria-label="Close, keep session open">
          ✕
        </button>
      </header>
      <div className="cs-wo-progress" aria-hidden="true">
        <span style={{ width: `${entries.length ? (doneCount / entries.length) * 100 : 0}%` }} />
      </div>

      <div className="cs-wo-body">
        {review && <p className="cs-wo-review">PT: {review}</p>}
        {entries.length === 0 && !editing && (
          <p className="cs-wo-empty">
            Use Add exercise below to start your routine.
          </p>
        )}
        {SECTIONS.map((section) => {
          const rows = entries.filter((e) => e.section === section);
          const meta = SECTION_META[section];
          const label = section === 'main' ? `${workoutDayName(sheet.workoutPlan, session.day)} ${meta.label.toLowerCase()}` : meta.label;
          const id = routineFor(section, session.day);
          if (editing) {
            const list = routines[id];
            return (
              <section key={section} className={`cs-wo-section is-${section}`}>
                <h2 className="cs-wo-h">{label}</h2>
                {list.map((x, i) => (
                  <div key={x.key} className="cs-wo-editrow">
                    <input
                      className="cs-wo-edit-name"
                      value={x.name}
                      aria-label="Exercise name"
                      onChange={(ev) => patchDraft(id, x.key, { name: ev.target.value })}
                      onBlur={() => commitRoutines(routines)}
                    />
                    <input
                      className="cs-wo-edit-weight"
                      value={x.nextWeight ?? x.weight ?? ''}
                      placeholder="Weight"
                      aria-label={`Default weight for ${x.name}`}
                      onChange={(ev) => patchDraft(id, x.key, { nextWeight: ev.target.value || undefined })}
                      onBlur={() => commitRoutines(routines)}
                    />
                    <input
                      className="cs-wo-edit-cue"
                      value={x.cue ?? planByKey.get(x.key)?.cue ?? ''}
                      placeholder="Form cue"
                      aria-label={`Form cue for ${x.name}`}
                      onChange={(ev) => patchDraft(id, x.key, { cue: ev.target.value || undefined })}
                      onBlur={() => commitRoutines(routines)}
                    />
                    <div className="cs-wo-edit-actions">
                      <button type="button" onClick={() => moveEx(id, x.key, -1)} disabled={i === 0} aria-label={`Move ${x.name} up`}>↑</button>
                      <button type="button" onClick={() => moveEx(id, x.key, 1)} disabled={i === list.length - 1} aria-label={`Move ${x.name} down`}>↓</button>
                      <button type="button" onClick={() => removeEx(id, x.key)} aria-label={`Remove ${x.name}`}>✕</button>
                    </div>
                  </div>
                ))}
                <button type="button" className="cs-wo-add" onClick={() => addEx(id)}>
                  + Add exercise
                </button>
              </section>
            );
          }

          return (
            <section key={section} className={`cs-wo-section is-${section}`}>
              <h2 className="cs-wo-h">
                {label}
                <span>{meta.hint}</span>
              </h2>
              {rows.map((e) => {
                const plan = planByKey.get(e.key);
                const last = lastLogged(sheet.workoutLog, e.key, session.id);
                const isNext = e.key === nextKey;
                const isOpen = expanded === e.key;
                const index = routines[id].findIndex((x) => x.key === e.key);
                const exercise = routines[id][index];
                const goal = exercise && [exercise.nextWeight, exercise.nextReps && exercise.nextReps + ' reps', exercise.nextNote].filter(Boolean).join(' · ');
                return (
                  <div
                    key={e.key}
                    ref={(el) => {
                      rowRefs.current[e.key] = el;
                    }}
                    className={`cs-wo-row ${e.done ? 'is-done' : ''} ${isNext ? 'is-next' : ''}`}
                  >
                    <button
                      type="button"
                      className="cs-wo-tick"
                      onClick={() => toggle(e)}
                      aria-pressed={e.done}
                      aria-label={`${e.done ? 'Untick' : 'Tick'} ${e.name}`}
                    >
                      {e.done ? '✓' : ''}
                    </button>
                    <div className="cs-wo-main">
                      <button type="button" className="cs-wo-name" onClick={() => setExpanded(isOpen ? null : e.key)}>
                        {e.name}
                        {!exercise && <span className="cs-wo-weight">Today only</span>}
                      </button>
                      {plan?.cue && <div className="cs-wo-cue">{plan.cue}</div>}
                      {plan?.target && <div className="cs-wo-target">Aim: {plan.target}</div>}
                      <div className="cs-wo-compare">
                      <div className="cs-wo-lastcol" role="group" aria-label={`Last time for ${e.name}`}>
                        <div className="cs-wo-col-h">Last time{last ? ` · ${last.date.slice(5)}` : ''}</div>
                        {last && (last.weight || last.reps || last.note) ? (
                          <dl>
                            {last.weight && <><dt>Weight</dt><dd>{last.weight}</dd></>}
                            {last.reps && <><dt>Reps</dt><dd>{last.reps}</dd></>}
                            {last.note && <><dt>Notes</dt><dd>{last.note}</dd></>}
                          </dl>
                        ) : <p className="cs-wo-snippet-empty">No earlier result</p>}
                      </div>
                      <div className="cs-wo-todaycol">
                      <div className="cs-wo-col-h">Today</div>
                      <div className="cs-wo-fields cs-wo-set">
                        <label>Weight<input aria-label={`Weight for ${e.name}`} value={e.weight ?? ''} placeholder="—"
                          onChange={(ev) => patchEntry(e.key, { weight: ev.target.value, weightEdited: true }, false)} onBlur={() => persist(session)} /></label>
                        <label className="cs-wo-inline-reps">Reps<input aria-label={`Reps for ${e.name}`} value={e.reps ?? ''} placeholder="—"
                          onChange={(ev) => patchEntry(e.key, { reps: ev.target.value }, false)} onBlur={() => persist(session)} /></label>
                        <label>Notes<textarea rows={1} aria-label={`Notes for ${e.name}`} value={e.note ?? ''} placeholder="How did it feel?"
                          onChange={(ev) => patchEntry(e.key, { note: ev.target.value }, false)} onBlur={() => persist(session)} /></label>
                      </div>
                      </div>
                      </div>
                      {exercise && <>
                        <button type="button" className="cs-wo-plan-toggle" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : e.key)}>
                          {isOpen ? '▾' : '▸'} Next time & order{goal && !isOpen ? ' · ' + goal : ''}
                        </button>
                        {isOpen && <div className="cs-wo-plan">
                          <div className="cs-wo-fields cs-wo-set">
                            {([['nextWeight', 'Weight'], ['nextReps', 'Reps'], ['nextNote', 'Note']] as const).map(([field, title]) => (
                              <label key={field}>Next {title.toLowerCase()}
                                <input aria-label={`Next ${title.toLowerCase()} for ${e.name}`} value={exercise[field] ?? ''}
                                  placeholder={field === 'nextWeight' ? e.weight || '—' : '—'}
                                  onChange={(ev) => patchDraft(id, e.key, { [field]: ev.target.value || undefined })}
                                  onBlur={() => commitRoutines(routines)} />
                              </label>
                            ))}
                          </div>
                          <div className="cs-wo-edit-actions">
                            <button type="button" onClick={() => moveEx(id, e.key, -1)} disabled={index === 0}>↑ Up</button>
                            <button type="button" onClick={() => moveEx(id, e.key, 1)} disabled={index === routines[id].length - 1}>↓ Down</button>
                            <button type="button" onClick={() => { if (window.confirm(`Remove ${e.name} from the plan? Logged results stay in today’s workout.`)) removeEx(id, e.key); }}>Remove from plan</button>
                          </div>
                        </div>}
                      </>}
                    </div>
                  </div>
                );
              })}
              {adding === id ? (
                <form className="cs-wo-new" onSubmit={(ev) => {
                  ev.preventDefault();
                  const name = String(new FormData(ev.currentTarget).get('exercise') ?? '').trim();
                  if (name) { addEx(id, name); setAdding(null); }
                }}>
                  <input autoFocus required name="exercise" aria-label="Exercise name" placeholder="Exercise name" />
                  <button type="submit">Add</button>
                  <button type="button" onClick={() => setAdding(null)}>Cancel</button>
                </form>
              ) : <button type="button" className="cs-wo-add" onClick={() => setAdding(id)}>+ Add exercise</button>}
            </section>
          );
        })}

        <label className="cs-wo-session-note">
          Brain dump
          <textarea
            rows={3}
            value={session.note ?? ''}
            placeholder="Energy, sleep, anything the PT should know"
            onChange={(ev) => patchNote(ev.target.value)}
            onBlur={() => persist(session)}
          />
        </label>
        <button type="button" className="cs-wo-finish is-bottom" onClick={finish}>
          Finish session
        </button>
        <button
          type="button"
          className="cs-wo-discard"
          onClick={() => {
            if (!window.confirm('Discard this session? Nothing from it is kept.')) return;
            stopRestTimer();
            applyOperations([{ type: 'discardWorkout', sessionId: session.id }]);
            setSession(null);
            onClose();
          }}
        >
          Discard session
        </button>
      </div>
      {finishing && (() => {
        const bests = newBests(session, sheet.workoutLog);
        return (
          <div className="cs-wo-finish-panel" role="dialog" aria-label="Finish workout">
            <h2>How did it go?</h2>
            <p className="cs-wo-finish-sum">
              {doneCount}/{entries.length} done · {fmtClock(elapsed)}
            </p>
            {bests.length > 0 && (
              <ul className="cs-wo-bests" aria-label="New personal bests">
                {bests.map((b) => (
                  <li key={`${b.key}-${b.kind}`}>
                    New best: {b.name} {b.kind === 'reps' ? `${b.value} reps` : `${b.value}kg`} (was {b.previous})
                  </li>
                ))}
              </ul>
            )}
            <textarea
              className="cs-wo-dump"
              rows={7}
              autoFocus
              value={session.note ?? ''}
              placeholder="Brain dump: energy, sleep, what felt strong, what hurt, anything for next time"
              aria-label="Brain dump"
              onChange={(ev) => patchNote(ev.target.value)}
            />
            <div className="cs-wo-finish-actions">
              <button type="button" className="cs-wo-finish" onClick={completeFinish}>
                Save and finish
              </button>
              <button type="button" className="cs-wo-discard" onClick={() => setFinishing(false)}>
                Back to workout
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

/** CS-90: recent lift trend and this week's Pull/Push, where a workout starts. Positive signals only. */
function MovementSnippetCard({ log, todayIso }: { log: readonly WorkoutSession[] | undefined; todayIso: string }) {
  const snip = useMemo(() => movementSnippet(log, todayIso), [log, todayIso]);
  const maxWeek = Math.max(1, ...snip.weeks.map((w) => w.pull + w.push));
  const fmt = (v: number, metric: 'load' | 'reps') => (metric === 'load' ? `${v}kg` : `${v} reps`);
  return (
    <section className="cs-wo-snippet" aria-label="Movement progress">
      <div className="cs-wo-snippet-week">
        <span className="cs-wo-snippet-label">This week</span>
        <span className="cs-wo-snippet-count">
          Pull {snip.thisWeek.pull} · Push {snip.thisWeek.push}
        </span>
        <span className="cs-wo-snippet-bars" aria-hidden="true">
          {snip.weeks.map((w) => (
            <span key={w.weekStart} className="cs-wo-snippet-bar" style={{ height: `${Math.max(8, ((w.pull + w.push) / maxWeek) * 100)}%` }} title={`w/c ${w.weekStart.slice(5)}: ${w.pull + w.push}`} />
          ))}
        </span>
      </div>
      {snip.lifts.length ? (
        <ul className="cs-wo-snippet-lifts">
          {snip.lifts.map((l) => (
            <li key={l.key}>
              <span className="cs-wo-snippet-name">{l.name}</span>
              <span className="cs-wo-snippet-val">{fmt(l.last, l.metric)}</span>
              {l.gain !== null && <span className="cs-wo-snippet-gain">+{fmt(l.gain, l.metric)} in 4 wks</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="cs-wo-snippet-empty">Log a weight or reps and your recent lifts show here.</p>
      )}
    </section>
  );
}
