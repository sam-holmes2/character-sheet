import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ACTIVITY_END_HOLD_MINS, moveXpSince, WORKOUT_HOLD_MINS } from '../../domain/modeInference';
import { makeId, type ActionResult } from '../../domain/actions';
import type { SheetOperation } from '../../domain/types';
import { logFields } from '../../domain/workoutFields';
import {
  workoutDayName,
  SECTION_META,
  WORKOUT_DAYS,
  buildWorkoutPlan,
  dayAsWorkout,
  dayPatch,
  finishedQuests,
  isWorkoutDay,
  lastLogged,
  sessionToResume,
  newExerciseKey,
  nextWorkout,
  patchWorkoutPlan,
  plannedWorkouts,
  isStandalone,
  isWorkoutDone,
  routineFor,
  sectionOf,
  routinesForSession,
  savedExerciseKey,
  savedWorkouts,
  sessionName,
  startSession,
  switchedDay,
  syncSessionToPlan,
  upsertSession,
  withWorkout,
  STANDALONE,
  WORKOUT_SECTIONS,
  type OpenWorkout,
  type PlannedWorkout,
  type RoutineExercise,
  type SavedWorkout,
  type WorkoutPlan,
  type WorkoutDay,
  type WorkoutEntry,
  type SessionListId,
  type SessionRoutines,
  type WorkoutSession,
} from '../../domain/workout';
import { buildSparing, type BodyPart, type EquipmentId } from '../../domain/exerciseLibrary';
import { useSheetStore } from '../../state/useSheetStore';
import { useEscapeClose } from '../components/useEscapeClose';
import { movementSnippet, newBests } from '../../domain/trainingStats';
import { getCapabilities } from '../capabilities';
import { cancelRestTimerNotification, scheduleRestTimerNotification } from '../../adapters/nativeNotify';
import { loadNativeNotifyPrefs } from '../../adapters/notify';
import { isNativeApp } from '../../platform';
import { joinOps, keepApartOps, separateOps } from '../../domain/splitWorkouts';
import { earlierPieces, JoinedOriginals, JoinPreview, LeftoverWorkouts } from './SplitWorkouts';
import { EquipmentPicker, WorkoutEditor } from './WorkoutBuilder';
import './workout.css';

const REST_OPTIONS = [60, 90, 120, 180] as const;

function fmtClock(totalSecs: number): string {
  const s = Math.max(0, Math.round(totalSecs));
  const m = Math.floor(s / 60);
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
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

/** What the builder is showing. `from` is the workout as it was opened, to tell whether anything would be lost. */
type Building = { step: 'equipment' } | { step: 'edit'; workout: SavedWorkout; from: string; isNew: boolean; sore: readonly BodyPart[] };

export interface WorkoutViewProps {
  open: boolean;
  /** Open on the builder instead of the list. */
  build?: OpenWorkout | null;
  onClose: () => void;
  /** Says what a finished workout won. Without it, the notice beside Undo does. */
  onFinished?: (name: string, won: ActionResult) => void;
}

/** CS-51 full-screen session: warm-up, the day's lift, cooldown. Big targets, readable from the floor. */
export function WorkoutView({ open, build: opened, onClose, onFinished }: WorkoutViewProps) {
  const { sheet, todayIso, applyOperations, syncModeXp, notify } = useSheetStore();
  const [session, setSession] = useState<WorkoutSession | null>(null);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detailed, setDetailed] = useState<readonly string[]>([]);
  const [adding, setAdding] = useState<SessionListId | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<SessionRoutines | null>(null);
  const [finishing, setFinishing] = useState(false);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [building, setBuilding] = useState<Building | null>(null);
  const [ordering, setOrdering] = useState(false);
  /** Logs being looked at as one, and whether they changed since they were first shown. */
  const [joining, setJoining] = useState<{ pieces: WorkoutSession[]; changed: boolean } | null>(null);

  /** A joined workout whose original logs are being read. */
  const [lookingAt, setLookingAt] = useState<WorkoutSession | null>(null);

  const leaveBuilder = () => {
    const unsaved = building?.step === 'edit' && JSON.stringify(building.workout) !== building.from;
    if (unsaved && !window.confirm('Leave without saving? Your changes to this workout will be lost.')) return;
    setBuilding(null);
  };
  /** Saves an exercise still being edited, then closes. Set below, once the workout is known. */
  const saveEdits = useRef<() => void>(() => undefined);
  saveEdits.current = () => undefined;
  const close = () => {
    saveEdits.current();
    onClose();
  };
  useEscapeClose(open, lookingAt ? () => setLookingAt(null) : joining ? () => setJoining(null) : building ? leaveBuilder : close);

  // Resume a session still going; otherwise show the picker (CS-68) and start nothing yet.
  useEffect(() => {
    if (!open) return;
    setDraft(null);
    setAdding(null);
    setExpanded(null);
    setDetailed([]);
    setEditing(false);
    setFinishing(false);
    setBuilding(opened ? { step: 'equipment' } : null);
    setOrdering(false);
    setJoining(null);
    setLookingAt(null);
    const existing = sessionToResume(sheet.workoutLog, todayIso);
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

  /** Opens a blank page for any other movement. Nothing is saved until something is written. */
  const beginMisc = () => setSession(startSession(sheet.quests, sheet.workoutPlan, sheet.workoutLog, 'pull', todayIso, new Date(), makeId('workout'), STANDALONE.misc));

  /** Starts a fresh session for the picked day or saved workout and switches the header to Move. */
  const begin = (day: WorkoutDay, workoutId?: string, plan: WorkoutPlan | undefined = sheet.workoutPlan, before: SheetOperation[] = []) => {
    const fresh = startSession(sheet.quests, plan, sheet.workoutLog, day, todayIso, new Date(), makeId('workout'), workoutId);
    setSession(fresh);
    applyOperations([
      ...before,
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
    (next: WorkoutSession, extra: SheetOperation[] = []): ActionResult => {
      const update = extra.find((op) => op.type === 'setWorkoutPlan');
      const workoutPlan = update ? patchWorkoutPlan(sheet.workoutPlan, update.patch) : sheet.workoutPlan;
      setSession(next);
      const result = applyOperations([{ type: 'saveWorkout', session: next }, ...extra]);
      // Dev server only (loopback): mirror for the pt-review skill. Fails silently elsewhere.
      // Never from automated browsers (smoke, screenshots): their throwaway sessions would overwrite the local mirror.
      if (import.meta.env.DEV && !navigator.webdriver) {
        void getCapabilities().then((caps) => {
          if (!caps.workoutLog) return;
          return fetch('/__workout-log', {
            signal: AbortSignal.timeout(20_000),
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ workoutLog: upsertSession(sheet.workoutLog, next), workoutPlan: workoutPlan ?? null }),
          });
        }).catch(() => {});
      }
      return result;
    },
    [applyOperations, sheet.workoutLog, sheet.workoutPlan],
  );

  const planByKey = useMemo(() => {
    const plan = session ? buildWorkoutPlan(sheet.quests, session.day, sheet.workoutPlan, session.workoutId) : [];
    return new Map(plan.map((p) => [p.key, p]));
  }, [sheet.quests, sheet.workoutPlan, session?.day, session?.workoutId]);

  if (!open) return null;

  const items = plannedWorkouts(sheet.quests, sheet.workoutPlan, sheet.workoutLog);

  const edit = (workout: SavedWorkout, isNew: boolean, sore: readonly BodyPart[] = []) => setBuilding({ step: 'edit', workout, from: JSON.stringify(workout), isNew, sore });
  const blank = (): SavedWorkout => ({ id: makeId('saved'), name: '', warmup: [], main: [], cooldown: [], updatedAt: '' });
  const build = (equipment: EquipmentId[], sore: BodyPart[]) => {
    const made = buildSparing(equipment, sore);
    if (!made) return;
    const names = new Set(items.map((w) => w.name));
    let name = made.name;
    for (let n = 2; names.has(name); n += 1) name = `${made.name} ${n}`;
    edit({ ...blank(), ...made, name, equipment }, true, sore);
  };

  if (lookingAt) {
    const separate = () => {
      if (!window.confirm('Separate these logs again? Each goes back to how it was. Anything you changed since goes on the last one.')) return;
      applyOperations(separateOps(lookingAt));
      setLookingAt(null);
    };
    return (
      <div className="cs-wo" role="dialog" aria-modal="true" aria-label="The original logs">
        <JoinedOriginals session={lookingAt} plan={sheet.workoutPlan} onSeparate={separate} onBack={() => setLookingAt(null)} />
      </div>
    );
  }

  if (joining) {
    const goingOn = !!session && joining.pieces.some((p) => p.id === session.id);
    const confirm = (pieces: WorkoutSession[], joined: WorkoutSession) => {
      const ops = joinOps(sheet.workoutLog, pieces, joined);
      if (!ops) {
        const now = joining.pieces.flatMap((p) => sheet.workoutLog?.find((s) => s.id === p.id) ?? []);
        setJoining(now.length > 1 ? { pieces: now, changed: true } : null);
        if (now.length < 2) notify('Those logs have already changed, so nothing was joined.', true);
        return;
      }
      // Work from every piece counts, but a Quest one of them has ticked never pays again.
      applyOperations([...ops, ...(joined.finishedAt ? finishedQuests(sheet, joined) : [])]);
      if (goingOn && pieces.some((p) => p.id === session?.id)) setSession(joined);
      setJoining(null);
      notify(`Joined into one ${sessionName(sheet.workoutPlan, joined)} workout`);
    };
    return (
      <div className="cs-wo" role="dialog" aria-modal="true" aria-label="Join workouts">
        <JoinPreview key={JSON.stringify(joining.pieces)} pieces={joining.pieces} changed={joining.changed} plan={sheet.workoutPlan} goingOn={goingOn} onConfirm={confirm} onCancel={() => setJoining(null)} />
      </div>
    );
  }

  if (!session && building?.step === 'equipment') {
    return (
      <div className="cs-wo" role="dialog" aria-modal="true" aria-label="What do you have?">
        <EquipmentPicker initial={opened?.equipment ?? sheet.workoutPlan?.equipment ?? []} initialSore={opened?.sore ?? []} onBuild={build} onBack={leaveBuilder} />
      </div>
    );
  }

  if (!session && building?.step === 'edit') {
    const { workout, isNew } = building;
    const planWith = (w: SavedWorkout): Partial<WorkoutPlan> => ({
      workouts: withWorkout(sheet.workoutPlan, { ...w, updatedAt: new Date().toISOString() }),
      ...(isNew && w.equipment ? { equipment: w.equipment } : {}),
    });
    const save = (start: boolean) => {
      const named = (list: RoutineExercise[]) => list.filter((e) => e.name.trim());
      const tidy = { ...workout, name: workout.name.trim(), warmup: named(workout.warmup), main: named(workout.main), cooldown: named(workout.cooldown) };
      const day = isWorkoutDay(workout.id) ? workout.id : null;
      const patch = day ? dayPatch(sheet.quests, sheet.workoutPlan, day, tidy) : planWith(tidy);
      const op: SheetOperation = { type: 'setWorkoutPlan', patch };
      setBuilding(null);
      if (start) begin(day ?? 'pull', day ? undefined : workout.id, patchWorkoutPlan(sheet.workoutPlan, patch), [op]);
      else applyOperations([op]);
    };
    const remove = () => {
      const { id } = workout;
      const saved = savedWorkouts(sheet.workoutPlan).find((w) => w.id === id);
      const name = items.find((i) => i.id === id)?.name;
      if (!name || !window.confirm(`Remove ${name}? Sessions you have logged with it stay.`)) return;
      const patch = isWorkoutDay(id)
        ? { removedDays: [...(sheet.workoutPlan?.removedDays ?? []).filter((d) => d !== id), id] }
        : saved && planWith({ ...saved, removedAt: new Date().toISOString() });
      if (patch) applyOperations([{ type: 'setWorkoutPlan', patch }]);
      setBuilding(null);
    };
    return (
      <div className="cs-wo" role="dialog" aria-modal="true" aria-label={isNew ? 'New workout' : 'Edit workout'}>
        <WorkoutEditor
          sore={building.sore}
          workout={workout}
          plan={sheet.workoutPlan}
          isNew={isNew}
          sharedWith={isWorkoutDay(workout.id) ? items.find((i) => i.id !== workout.id && !i.workoutId)?.name : undefined}
          onChange={(next) => setBuilding({ ...building, workout: next })}
          onSave={save}
          onRemove={remove}
          onBack={leaveBuilder}
        />
      </div>
    );
  }

  if (!session) {
    const shortDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const lastDone = (of: (s: WorkoutSession) => boolean) =>
      [...(sheet.workoutLog ?? [])].filter((s) => of(s) && (isWorkoutDone(s) || (s.finishedAt && isStandalone(s.workoutId)))).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.date;
    const meta = (count: number, last: string | undefined) =>
      `${count ? `${count} exercise${count === 1 ? '' : 's'}` : 'Tap to add exercises'}${last ? ` · last done ${shortDay(last)}` : ''}`;
    const next = nextWorkout(sheet.quests, sheet.workoutPlan, sheet.workoutLog);
    const move = (i: number, dir: -1 | 1) => {
      const order = items.map((w) => w.id);
      [order[i], order[i + dir]] = [order[i + dir]!, order[i]!];
      applyOperations([{ type: 'setWorkoutPlan', patch: { order } }]);
    };
    const change = (w: PlannedWorkout) => {
      const saved = w.workoutId ? savedWorkouts(sheet.workoutPlan).find((x) => x.id === w.workoutId) : dayAsWorkout(sheet.quests, sheet.workoutPlan, w.day);
      if (saved) edit(saved, false);
    };
    return (
      <div className="cs-wo" role="dialog" aria-modal="true" aria-label="Pick a workout">
        <header className="cs-wo-top">
          <h1 className="cs-wo-pick-title">Pick a workout</h1>
          <button type="button" className="cs-wo-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="cs-wo-pick">
          {items.map((w, i) => (
            <div key={w.id} className={`cs-wo-pick-saved ${ordering ? 'is-ordering' : ''}`}>
              <button type="button" className={`cs-wo-pick-btn ${w.id === next?.id ? 'is-next' : ''}`} onClick={() => begin(w.day, w.workoutId)}>
                <span className="cs-wo-pick-name">{w.name}</span>
                {w.id === next?.id && <span className="cs-wo-pick-badge">Up next</span>}
                <span className="cs-wo-pick-meta">
                  {meta(w.exercises, lastDone((s) => (s.workoutId ?? s.day) === w.id))}
                </span>
              </button>
              {ordering ? (
                <div className="cs-wo-pick-move">
                  <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${w.name} earlier`}>↑</button>
                  <button type="button" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${w.name} later`}>↓</button>
                </div>
              ) : <button type="button" className="cs-wo-pick-edit" onClick={() => change(w)} aria-label={`Edit ${w.name}`}>Edit</button>}
            </div>
          ))}
          {items.length > 1 && (
            <button type="button" className="cs-wo-pick-order" aria-pressed={ordering} onClick={() => setOrdering(!ordering)}>{ordering ? 'Done' : 'Change order'}</button>
          )}
          {([['mobility', 'Mobility', 'Loosen up, pick what you fancy'], ['flexibility', 'Flexibility', 'Ease off, pick what you fancy'], ['misc', 'Misc', 'Write down any other movement, such as a hike']] as const).map(([id, name, hint]) => {
            const last = lastDone((s) => s.workoutId === STANDALONE[id]);
            return (
              <button key={id} type="button" className="cs-wo-pick-btn" onClick={() => (id === 'misc' ? beginMisc() : begin('pull', STANDALONE[id]))}>
                <span className="cs-wo-pick-name">{name}</span>
                <span className="cs-wo-pick-meta">{hint}{last ? ` · last done ${shortDay(last)}` : ''}</span>
              </button>
            );
          })}
          <button type="button" className="cs-wo-pick-btn is-add" onClick={() => setBuilding({ step: 'equipment' })}>
            <span className="cs-wo-pick-name">Build me a workout</span>
            <span className="cs-wo-pick-meta">Tick the equipment you have, or none</span>
          </button>
          <button type="button" className="cs-wo-pick-btn is-add" onClick={() => edit(blank(), true)}>
            <span className="cs-wo-pick-name">Make my own</span>
            <span className="cs-wo-pick-meta">Choose every exercise yourself</span>
          </button>
        </div>
        <LeftoverWorkouts
          log={sheet.workoutLog}
          plan={sheet.workoutPlan}
          now={now}
          onJoin={(pieces) => setJoining({ pieces, changed: false })}
          onKeepApart={(pieces) => applyOperations(keepApartOps(pieces))}
          onCarryOn={(s) => setSession(syncSessionToPlan(s, sheet.quests, sheet.workoutPlan, sheet.workoutLog))}
          onFinish={(s) => {
            const done = { ...s, finishedAt: new Date().toISOString() };
            applyOperations([{ type: 'saveWorkout', session: done }, ...finishedQuests(sheet, done)]);
          }}
          onLookBack={setLookingAt}
        />
        {(items.length > 0 || !!sheet.workoutLog?.length) && <MovementSnippetCard log={sheet.workoutLog} todayIso={todayIso} />}
      </div>
    );
  }

  const entries = session.entries;
  const standalone = isStandalone(session.workoutId);
  // A finisher is optional, so it counts only once it is done.
  const counted = entries.filter((e) => e.done || !e.finisher).length;
  const doneCount = entries.filter((e) => e.done).length;
  const nextKey = entries.find((e) => !e.done && !e.finisher)?.key ?? null;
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
    const loggedLift = entries.some((e) => sectionOf(e) === 'main' && (e.done || e.reps || e.note || e.weightEdited));
    if (loggedLift && !window.confirm('Switch workout? This replaces today’s lifting entries. Warm-up, finisher and cooldown stay.')) return;
    const fresh = startSession(sheet.quests, sheet.workoutPlan, sheet.workoutLog, day, todayIso, new Date(), session.id);
    persist(switchedDay(session, fresh));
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
    const quests = persist(finished, [
      ...finishedQuests(sheet, session),
      { type: 'logMode', entry: { mode: 'Move', startedAt: new Date().toISOString(), source: 'manual', holdMins: ACTIVITY_END_HOLD_MINS } },
    ]);
    // Time moving pays too, topped up each minute without a word. Pay the last of it now, and say it with the rest.
    const at = new Date();
    syncModeXp(todayIso, new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime(), at.getTime());
    const won = { ...quests, xpGained: quests.xpGained + moveXpSince(quests.sheet.modeLog, Date.parse(session.startedAt), at.getTime()) };
    // A day nobody has named has no name worth saying.
    const name = session.workoutId || sheet.workoutPlan?.dayNames?.[session.day] ? sessionName(sheet.workoutPlan, session) : 'Workout';
    if (onFinished) onFinished(name, won);
    else notify(`Completed "${name}"${won.xpGained > 0 ? ` (+${won.xpGained} XP)` : ''}`);
    stopRestTimer();
    setFinishing(false);
    onClose();
  };

  // ---- Inline editing of the routines (names, default weight, cue, order) ----
  const routines = draft ?? routinesForSession(sheet.quests, sheet.workoutPlan, session.workoutId);
  const followed = session.workoutId ? sheet.workoutPlan?.workouts?.find((w) => w.id === session.workoutId) : undefined;
  /** A saved workout's edits go back to that workout. They never touch the pull and push routines. */
  const routinesPatch = ({ finisher, ...next }: SessionRoutines): Partial<WorkoutPlan> => {
    const had = sheet.workoutPlan?.finishers;
    const finishers = finisher === had || (!had && !finisher.length) ? {} : { finishers: finisher };
    if (!session.workoutId) return { routines: next, ...finishers };
    if (!followed) return {};
    return {
      workouts: withWorkout(sheet.workoutPlan, {
        ...followed, warmup: next.warmup, main: next.pull, cooldown: next.cooldown, updatedAt: new Date().toISOString(),
      }),
      ...finishers,
    };
  };
  const commitRoutines = (next: SessionRoutines) => {
    setDraft(null);
    const patch = routinesPatch(next);
    const synced = syncSessionToPlan(session, sheet.quests, patchWorkoutPlan(sheet.workoutPlan, patch), sheet.workoutLog);
    persist(synced, [{ type: 'setWorkoutPlan', patch }]);
  };
  saveEdits.current = () => { if (editing && draft) commitRoutines(draft); };
  const patchDraft = (id: SessionListId, key: string, patch: Partial<RoutineExercise>) => {
    const updated = { ...routines, [id]: routines[id].map((x) => (x.key === key ? { ...x, ...patch } : x)) };
    setDraft(updated);
    if (!editing) applyOperations([{ type: 'setWorkoutPlan', patch: routinesPatch(updated) }]);
  };
  const moveEx = (id: SessionListId, key: string, dir: -1 | 1) => {
    const list = [...routines[id]];
    const i = list.findIndex((x) => x.key === key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    commitRoutines({ ...routines, [id]: list });
  };
  const removeEx = (id: SessionListId, key: string) => {
    commitRoutines({ ...routines, [id]: routines[id].filter((x) => x.key !== key) });
  };
  const addEx = (id: SessionListId, name = 'New exercise') => {
    if (standalone) {
      // It reads other workouts' lists, so an addition is for today.
      const key = savedExerciseKey(sheet.workoutPlan, name, entries.map((e) => e.key));
      persist({ ...session, entries: [...entries, { key, name, section: id === 'warmup' ? 'warmup' : 'cooldown', done: false }] });
      return;
    }
    const key = session.workoutId && id !== 'finisher'
      ? savedExerciseKey(sheet.workoutPlan, name, [...entries, ...routines.warmup, ...routines.pull, ...routines.cooldown].map((e) => e.key))
      : newExerciseKey(routines, id, `${name}-${Date.now().toString(36)}`);
    commitRoutines({ ...routines, [id]: [...routines[id], { key, name }] });
  };

  if (session.workoutId === STANDALONE.misc) {
    const written = !!session.note?.trim();
    const leave = (ops: SheetOperation[], said?: string) => {
      if (ops.length) applyOperations(ops);
      if (said) notify(said);
      setSession(null);
      onClose();
    };
    return (
      <div className="cs-wo" role="dialog" aria-modal="true" aria-label="Misc">
        <header className="cs-wo-top">
          <h1 className="cs-wo-pick-title">Misc</h1>
          <button type="button" className="cs-wo-close" onClick={onClose} aria-label="Close, keep what I wrote">✕</button>
        </header>
        <div className="cs-wo-body">
          <label className="cs-wo-session-note">What did you do?
            <textarea rows={5} autoFocus value={session.note ?? ''} placeholder="Such as a hike, a swim or dancing in the kitchen" onChange={(ev) => patchNote(ev.target.value)} />
          </label>
          <button type="button" className="cs-wo-finish is-bottom" disabled={!written} onClick={() => leave([{ type: 'saveWorkout', session: { ...session, finishedAt: new Date().toISOString() } }], 'Saved to your log')}>Save to log</button>
          <button type="button" className="cs-wo-discard" onClick={() => {
            if (written && !window.confirm('Discard this? What you wrote will be lost.')) return;
            leave(sheet.workoutLog?.some((s) => s.id === session.id) ? [{ type: 'discardWorkout', sessionId: session.id }] : []);
          }}>Discard</button>
        </div>
      </div>
    );
  }

  const review = sheet.workoutPlan?.reviewNote;
  const earlier = earlierPieces(sheet.workoutLog, session);
  const days = WORKOUT_DAYS.filter((d) => d === session.day || items.some((i) => i.id === d));

  return (
    <div className="cs-wo" role="dialog" aria-modal="true" aria-label="Workout">
      <header className="cs-wo-top">
        {session.workoutId || days.length < 2 ? <h1 className="cs-wo-pick-title">{sessionName(sheet.workoutPlan, session)}</h1> : <div className="cs-wo-days" role="group" aria-label="Workout day">
          {days.map((d) => (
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
        </div>}
        <div className="cs-wo-clock" aria-label="Session time">{fmtClock(elapsed)}</div>
        <div className="cs-wo-count">
          {doneCount}/{counted}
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
        {!standalone && <button
          type="button"
          className={`cs-wo-editbtn ${editing ? 'is-on' : ''}`}
          onClick={() => {
            if (editing && draft) commitRoutines(draft);
            setEditing(!editing);
          }}
          aria-pressed={editing}
        >
          {editing ? 'Done' : 'Edit'}
        </button>}
        <button type="button" className="cs-wo-finish" onClick={finish}>
          Finish
        </button>
        <button type="button" className="cs-wo-close" onClick={close} aria-label="Close, keep session open">
          ✕
        </button>
      </header>
      <div className="cs-wo-progress" aria-hidden="true">
        <span style={{ width: `${counted ? (doneCount / counted) * 100 : 0}%` }} />
      </div>

      <div className="cs-wo-body">
        {standalone && <p className="cs-wo-empty">These come from your workouts’ {session.workoutId === STANDALONE.mobility ? 'warm-ups' : 'cooldowns'}. Change them there.</p>}
        {review && !standalone && <p className="cs-wo-review">PT: {review}</p>}
        {earlier.length > 0 && (
          <div className="cs-wo-leftover" role="group" aria-label="Logged earlier">
            <p>You’ve already logged some of this workout. Is this the same one?</p>
            <div className="cs-wo-edit-actions">
              <button type="button" onClick={() => setJoining({ pieces: [...earlier, sheet.workoutLog?.find((s) => s.id === session.id) ?? session], changed: false })}>Join into one</button>
              <button type="button" onClick={() => persist({ ...session, keptApart: true })}>Keep separate</button>
            </div>
          </div>
        )}
        {entries.length === 0 && !editing && (
          <p className="cs-wo-empty">
            Use Add exercise below to start your routine.
          </p>
        )}
        {WORKOUT_SECTIONS.filter((s) => !standalone || s === (session.workoutId === STANDALONE.mobility ? 'warmup' : 'cooldown')).map((section) => {
          const rows = entries.filter((e) => sectionOf(e) === section);
          const meta = SECTION_META[section];
          const label = section === 'main' && !session.workoutId ? `${workoutDayName(sheet.workoutPlan, session.day)} ${meta.label.toLowerCase()}` : standalone ? 'Pick what you fancy' : meta.label;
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
                {!standalone && <span>{meta.hint}</span>}
              </h2>
              {rows.map((e) => {
                const plan = planByKey.get(e.key);
                const last = lastLogged(sheet.workoutLog, e.key, session.id);
                const isNext = e.key === nextKey;
                const isOpen = expanded === e.key;
                const index = routines[id].findIndex((x) => x.key === e.key);
                const exercise = standalone ? undefined : routines[id][index];
                const fields = logFields(e, exercise, last);
                const unit = fields.amount.toLowerCase();
                const allBoxes = detailed.includes(e.key) || fields.startsOpen;
                const showDetails = () => setDetailed((d) => (d.includes(e.key) ? d : [...d, e.key]));
                const showWeight = allBoxes || fields.showWeight;
                const showAmount = allBoxes || fields.showAmount;
                const hasLast = !!last && !!(last.weight || last.reps || last.note);
                const goal = exercise && [exercise.nextWeight, exercise.nextReps && `${exercise.nextReps}${unit === 'distance' ? '' : ` ${unit}`}`, exercise.nextNote].filter(Boolean).join(' · ');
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
                        {(standalone ? !plan : !exercise) && <span className="cs-wo-weight">Today only</span>}
                      </button>
                      {plan?.cue && <div className="cs-wo-cue">{plan.cue}</div>}
                      {plan?.target && <div className="cs-wo-target">Aim: {plan.target}</div>}
                      {(showAmount || hasLast) && <div className="cs-wo-compare">
                      <div className="cs-wo-lastcol" role="group" aria-label={`Last time for ${e.name}`}>
                        <div className="cs-wo-col-h">Last time{last ? ` · ${last.date.slice(5)}` : ''}</div>
                        {hasLast ? (
                          <dl>
                            {last.weight && <><dt>Weight</dt><dd>{last.weight}</dd></>}
                            {last.reps && <><dt>{fields.amount}</dt><dd>{last.reps}</dd></>}
                            {last.note && <><dt>Notes</dt><dd>{last.note}</dd></>}
                          </dl>
                        ) : <p className="cs-wo-snippet-empty">No earlier result</p>}
                      </div>
                      {showAmount && <div className="cs-wo-todaycol">
                      <div className="cs-wo-col-h">Today</div>
                      {/* Open for good once used, so clearing a box never folds it away mid-edit. */}
                      <div className={`cs-wo-fields cs-wo-set ${allBoxes ? '' : 'is-short'}`} onFocus={allBoxes ? showDetails : undefined}>
                        {showWeight && <label>Weight<input aria-label={`Weight for ${e.name}`} value={e.weight ?? ''} placeholder="—"
                          onChange={(ev) => patchEntry(e.key, { weight: ev.target.value, weightEdited: true }, false)} onBlur={() => persist(session)} /></label>}
                        <label className="cs-wo-inline-reps">{fields.amount}<input aria-label={`${fields.amount} for ${e.name}`} value={e.reps ?? ''} placeholder="—"
                          onChange={(ev) => patchEntry(e.key, { reps: ev.target.value }, false)} onBlur={() => persist(session)} /></label>
                        {allBoxes && <label>Notes<textarea rows={1} autoFocus={detailed.includes(e.key) && !fields.startsOpen} aria-label={`Notes for ${e.name}`} value={e.note ?? ''} placeholder="How did it feel?"
                          onChange={(ev) => patchEntry(e.key, { note: ev.target.value }, false)} onBlur={() => persist(session)} /></label>}
                      </div>
                      </div>}
                      </div>}
                      {!allBoxes && <button type="button" className="cs-wo-details" aria-label={`Add details for ${e.name}`} onClick={showDetails}>Add details</button>}
                      {exercise && <>
                        <button type="button" className="cs-wo-plan-toggle" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : e.key)}>
                          {isOpen ? '▾' : '▸'} Next time & order{goal && !isOpen ? ' · ' + goal : ''}
                        </button>
                        {isOpen && <div className="cs-wo-plan">
                          <div className="cs-wo-fields cs-wo-set">
                            {([['nextWeight', 'Weight'], ['nextReps', fields.amount], ['nextNote', 'Note']] as const).map(([field, title]) => (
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
            placeholder="Energy, sleep, anything worth remembering"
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
              {doneCount}/{counted} done · {fmtClock(elapsed)}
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

/** CS-90: recent lift trend and this week's workouts, where a workout starts. Positive signals only. */
function MovementSnippetCard({ log, todayIso }: { log: readonly WorkoutSession[] | undefined; todayIso: string }) {
  const snip = useMemo(() => movementSnippet(log, todayIso), [log, todayIso]);
  const total = (w: { pull: number; push: number; other: number }) => w.pull + w.push + w.other;
  const maxWeek = Math.max(1, ...snip.weeks.map(total));
  const count = total(snip.thisWeek);
  const fmt = (v: number, metric: 'load' | 'reps') => (metric === 'load' ? `${v}kg` : `${v} reps`);
  return (
    <section className="cs-wo-snippet" aria-label="Movement progress">
      <div className="cs-wo-snippet-week">
        <span className="cs-wo-snippet-label">This week</span>
        <span className="cs-wo-snippet-count">
          {`${count} workout${count === 1 ? '' : 's'}`}
        </span>
        <span className="cs-wo-snippet-bars" aria-hidden="true">
          {snip.weeks.map((w) => (
            <span key={w.weekStart} className="cs-wo-snippet-bar" style={{ height: `${Math.max(8, (total(w) / maxWeek) * 100)}%` }} title={`w/c ${w.weekStart.slice(5)}: ${total(w)}`} />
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
