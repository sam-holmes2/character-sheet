import { useEffect, useRef, useState } from 'react';
import { hasSomething, joinedWorkouts, joinWorkouts, SAME_WORKOUT_MS, splitWorkouts, unfinishedWorkouts } from '../../domain/splitWorkouts';
import { isRecordedEntry, sessionName, type WorkoutEntry, type WorkoutPart, type WorkoutPlan, type WorkoutSession } from '../../domain/workout';
import { logFields } from '../../domain/workoutFields';

const when = (s: Pick<WorkoutSession, 'startedAt'>) =>
  new Date(s.startedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const count = (s: WorkoutPart) => {
  const n = s.entries.filter(isRecordedEntry).length;
  return n ? `${n} exercise${n === 1 ? '' : 's'} logged` : 'only a note';
};
const result = (e: WorkoutEntry) => [e.weight, e.reps, e.note].filter((x) => x?.trim()).join(' · ') || 'Done';

/** One log as it was written. */
function Original({ log }: { log: WorkoutPart }) {
  return (
    <div className="cs-wo-original">
      <b>{when(log)}{log.finishedAt ? '' : ', not finished'}</b>
      <ul>
        {log.entries.filter(isRecordedEntry).map((e) => <li key={e.key}><b>{e.name}</b> {result(e)}</li>)}
        {log.note?.trim() && <li>{log.note}</li>}
      </ul>
    </div>
  );
}

/** Logged work that was cut in two or never finished, under the list of workouts. Nothing shows when all is well. */
export function LeftoverWorkouts({ log, plan, now, onJoin, onKeepApart, onCarryOn, onFinish, onLookBack }: {
  log: readonly WorkoutSession[] | undefined;
  plan: WorkoutPlan | undefined;
  now: number;
  onJoin: (pieces: WorkoutSession[]) => void;
  onKeepApart: (pieces: WorkoutSession[]) => void;
  onCarryOn: (s: WorkoutSession) => void;
  onFinish: (s: WorkoutSession) => void;
  onLookBack: (s: WorkoutSession) => void;
}) {
  const split = splitWorkouts(log, now);
  const loose = unfinishedWorkouts(log, undefined, now).filter((s) => !split.some((g) => g.includes(s)));
  const joined = joinedWorkouts(log, now);
  if (!split.length && !loose.length && !joined.length) return null;
  return (
    <section className="cs-wo-leftover" aria-label="Earlier workouts">
      {split.map((pieces) => (
        <div key={pieces[0]!.id} role="group" aria-label={`${sessionName(plan, pieces[0]!)}, logged in ${pieces.length} parts`}>
          <p><b>{sessionName(plan, pieces[0]!)}</b> was logged in {pieces.length} parts: {pieces.map(when).join(' and ')}.</p>
          <div className="cs-wo-edit-actions">
            <button type="button" onClick={() => onJoin(pieces)}>Join into one</button>
            <button type="button" onClick={() => onKeepApart(pieces)}>Keep separate</button>
          </div>
        </div>
      ))}
      {loose.map((s) => (
        <div key={s.id} role="group" aria-label={`${sessionName(plan, s)}, not finished`}>
          <p><b>{sessionName(plan, s)}</b> from {when(s)} isn’t finished: {count(s)}.</p>
          <div className="cs-wo-edit-actions">
            <button type="button" onClick={() => onCarryOn(s)}>Carry on</button>
            <button type="button" onClick={() => onFinish(s)}>Mark as finished</button>
          </div>
        </div>
      ))}
      {joined.map((s) => (
        <div key={s.id} role="group" aria-label={`${sessionName(plan, s)}, joined`}>
          <p><b>{sessionName(plan, s)}</b> from {when(s)} was joined from {s.parts!.length} logs.</p>
          <div className="cs-wo-edit-actions"><button type="button" onClick={() => onLookBack(s)}>See the originals</button></div>
        </div>
      ))}
    </section>
  );
}

/** The logs a workout was joined from, just as they were, with the way back. */
export function JoinedOriginals({ session, plan, onSeparate, onBack }: {
  session: WorkoutSession;
  plan: WorkoutPlan | undefined;
  onSeparate: () => void;
  onBack: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <>
      <header className="cs-wo-top">
        <h1 ref={title} tabIndex={-1} className="cs-wo-pick-title">{sessionName(plan, session)}: the originals</h1>
        <button type="button" className="cs-wo-close" onClick={onBack} aria-label="Back to workouts">✕</button>
      </header>
      <div className="cs-wo-body cs-wo-build">
        {session.parts?.map((p) => <Original key={p.id} log={p} />)}
        <button type="button" className="cs-wo-finish is-bottom" onClick={onSeparate}>Separate them again</button>
      </div>
    </>
  );
}

/** Earlier logs of the workout being done now, which opening it again would otherwise leave behind. */
export function earlierPieces(log: readonly WorkoutSession[] | undefined, current: WorkoutSession): WorkoutSession[] {
  if (current.keptApart) return [];
  const item = (s: WorkoutSession) => s.workoutId ?? s.day;
  return (log ?? []).filter((s) => {
    const before = Date.parse(current.startedAt) - Date.parse(s.startedAt);
    return s.id !== current.id && item(s) === item(current) && before >= 0 && before < SAME_WORKOUT_MS && hasSomething(s);
  });
}

/** Shows the joined log before anything is saved. Every box can be corrected, or filled in with sets that were never logged. */
export function JoinPreview({ pieces, plan, goingOn, changed, onConfirm, onCancel }: {
  pieces: readonly WorkoutSession[];
  plan: WorkoutPlan | undefined;
  /** One of them is still being done. */
  goingOn: boolean;
  /** The logs changed while the last preview was open. */
  changed: boolean;
  onConfirm: (pieces: WorkoutSession[], joined: WorkoutSession) => void;
  onCancel: () => void;
}) {
  const [left, setLeft] = useState<readonly string[]>([]);
  const chosen = pieces.filter((p) => !left.includes(p.id));
  const [edits, setEdits] = useState<Record<string, Partial<WorkoutEntry>>>({});
  const [note, setNote] = useState<string | null>(null);
  /** Exercises nobody logged at the time, added here. */
  const [added, setAdded] = useState<readonly string[]>([]);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const { session, check } = joinWorkouts(chosen.length ? chosen : pieces, goingOn);
  const joined: WorkoutSession = {
    ...session,
    entries: session.entries.map((e) => ({ ...e, ...edits[e.key] })),
    ...(note === null ? {} : { note }),
  };
  const patch = (e: WorkoutEntry, change: Partial<WorkoutEntry>) => setEdits((all) => ({ ...all, [e.key]: { ...all[e.key], done: true, ...change } }));
  const row = (e: WorkoutEntry) => {
    const { amount } = logFields(e, undefined, undefined);
    return (
      <div key={e.key} className="cs-wo-join-row" role="group" aria-label={e.name}>
        <b>{e.name}</b>
        {added.includes(e.key) && (
          <button type="button" className="cs-wo-add" aria-label={`Remove ${e.name}`} onClick={() => {
            setAdded(added.filter((k) => k !== e.key));
            setEdits(({ [e.key]: _, ...rest }) => rest);
          }}>Remove</button>
        )}
        {check.includes(e.key) && <p className="cs-wo-join-check">Logged more than once. Everything is kept here, so check it reads right.</p>}
        <div className="cs-wo-fields cs-wo-set">
          <label>Weight<input aria-label={`Weight for ${e.name}`} value={e.weight ?? ''} onChange={(ev) => patch(e, { weight: ev.target.value, weightEdited: true })} /></label>
          <label>{amount}<input aria-label={`${amount} for ${e.name}`} value={e.reps ?? ''} onChange={(ev) => patch(e, { reps: ev.target.value })} /></label>
          <label>Notes<textarea rows={1} aria-label={`Notes for ${e.name}`} value={e.note ?? ''} onChange={(ev) => patch(e, { note: ev.target.value })} /></label>
        </div>
      </div>
    );
  };
  const logged = new Set(session.entries.filter(isRecordedEntry).map((e) => e.key));
  const listed = (e: WorkoutEntry) => logged.has(e.key) || added.includes(e.key);
  const missed = joined.entries.filter((e) => !listed(e));
  return (
    <>
      <header className="cs-wo-top">
        <h1 ref={title} tabIndex={-1} className="cs-wo-pick-title">Join {sessionName(plan, pieces[0]!)}</h1>
        <button type="button" className="cs-wo-close" onClick={onCancel} aria-label="Cancel, change nothing">✕</button>
      </header>
      <div className="cs-wo-body cs-wo-build">
        {changed && <p role="alert" className="cs-wo-join-check">These logs changed while this was open, so nothing was joined. Here they are now.</p>}
        <p className="cs-wo-empty">This is how it will read as one workout. The logs it came from are kept, and you can separate them again.</p>
        {pieces.map((p) => (
          <div key={p.id} className="cs-wo-join-piece">
            {pieces.length > 2 && (
              <input type="checkbox" aria-label={`Include the log from ${when(p)}`} checked={!left.includes(p.id)}
                onChange={(ev) => setLeft(ev.target.checked ? left.filter((id) => id !== p.id) : [...left, p.id])} />
            )}
            <span>{when(p)}: {count(p)}{p.finishedAt ? '' : ', not finished'}</span>
          </div>
        ))}
        {joined.entries.filter(listed).map(row)}
        {missed.length > 0 && (
          <div className="cs-wo-join-missed" role="group" aria-label="Did something you didn’t log?">
            <p>Did something you didn’t log? Add it:</p>
            {missed.map((e) => (
              <button key={e.key} type="button" className="cs-wo-add" onClick={() => { setAdded([...added, e.key]); patch(e, {}); }}>+ {e.name}</button>
            ))}
          </div>
        )}
        <label className="cs-wo-session-note">Brain dump<textarea rows={3} value={joined.note ?? ''} onChange={(ev) => setNote(ev.target.value)} /></label>
        <h2 className="cs-wo-h">What was logged</h2>
        {chosen.map((p) => <Original key={p.id} log={p} />)}
        <button type="button" className="cs-wo-finish is-bottom" disabled={chosen.length < 2} onClick={() => onConfirm(chosen, joined)}>Join into one workout</button>
        <button type="button" className="cs-wo-discard" onClick={onCancel}>Cancel</button>
      </div>
    </>
  );
}
