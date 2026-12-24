import { useEffect, useRef, useState } from 'react';
import { BODY_PARTS, buildSparing, EQUIPMENT, EXERCISES, libraryExercise, swapFor, type BodyPart, type EquipmentId } from '../../domain/exerciseLibrary';
import { readEquipment } from '../../domain/equipmentList';
import { savedExerciseKey, type RoutineExercise, type SavedWorkout, type WorkoutPlan } from '../../domain/workout';

const LISTS = [
  { id: 'warmup', label: 'Warm-up' },
  { id: 'main', label: 'Workout' },
  { id: 'cooldown', label: 'Cooldown' },
] as const;
type ListId = (typeof LISTS)[number]['id'];

/** Each screen starts at its heading, so a keyboard or screen reader does not fall back to the page behind. */
function ScreenTitle({ children }: { children: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <h1 ref={ref} tabIndex={-1} className="cs-wo-pick-title">{children}</h1>;
}

const PART_LABELS: Record<BodyPart, string> = { knee: 'Knee', hip: 'Hip', ankle: 'Ankle or foot', back: 'Back', neck: 'Neck', shoulder: 'Shoulder', elbow: 'Elbow', wrist: 'Wrist or hand', trunk: 'Ribs or stomach' };

/** List or tick what you have, get a short whole-body workout. */
export function EquipmentPicker({ initial, initialSore, onBuild, onBack }: {
  initial: readonly EquipmentId[];
  /** Only leaves exercises out of this workout. It is not saved. */
  initialSore: readonly BodyPart[];
  onBuild: (have: EquipmentId[], sore: BodyPart[]) => void;
  onBack: () => void;
}) {
  const [have, setHave] = useState<readonly EquipmentId[]>(initial);
  const [sore, setSore] = useState<readonly BodyPart[]>(initialSore);
  const [typed, setTyped] = useState('');
  const { unknown, askGym } = readEquipment(typed);
  /** The words tick the boxes, so what I understood is there to see and change. */
  const list = (text: string) => {
    const before = readEquipment(typed).have;
    const now = readEquipment(text).have;
    setHave([...have.filter((id) => !before.includes(id) || now.includes(id)), ...now.filter((id) => !before.includes(id) && !have.includes(id))]);
    setTyped(text);
  };
  const none = !buildSparing(have, sore);
  return (
    <>
      <header className="cs-wo-top">
        <ScreenTitle>What do you have?</ScreenTitle>
        <button type="button" className="cs-wo-close" onClick={onBack} aria-label="Back to workouts">✕</button>
      </header>
      <div className="cs-wo-body cs-wo-build">
        <label className="cs-wo-session-note">List it, or tick it below
          <textarea rows={2} value={typed} placeholder="Such as two dumbbells and a chair" onChange={(ev) => list(ev.target.value)} />
        </label>
        <p className="cs-wo-empty" role="status">
          {askGym ? 'What’s in your gym? Add it to the list, or tick it. Tick Full gym only if it has the big machines too. ' : ''}
          {unknown.length ? `I have no exercises for ${unknown.join(' or ')}, so I’ll leave that out.` : askGym ? '' : 'With nothing ticked, you get a workout that needs no equipment.'}
        </p>
        <div className="cs-wo-kit">
          {EQUIPMENT.map((e) => (
            <label key={e.id} className={have.includes(e.id) ? 'is-on' : ''}>
              <input
                type="checkbox"
                checked={have.includes(e.id)}
                onChange={(ev) => setHave(ev.target.checked ? [...have, e.id] : have.filter((x) => x !== e.id))}
              />
              {e.label}
            </label>
          ))}
        </div>
        <div className="cs-wo-sore" role="group" aria-labelledby="cs-wo-sore">
          <h2 id="cs-wo-sore">Anything sore?</h2>
          <div className="cs-wo-kit">
            {BODY_PARTS.map((p) => (
              <label key={p} className={sore.includes(p) ? 'is-on' : ''}>
                <input type="checkbox" checked={sore.includes(p)} onChange={(ev) => setSore(ev.target.checked ? [...sore, p] : sore.filter((x) => x !== p))} />
                {PART_LABELS[p]}
              </label>
            ))}
          </div>
        </div>
        {none && <p className="cs-wo-empty" role="status">I have no exercises that avoid all of those.</p>}
        <button type="button" className="cs-wo-finish is-bottom" disabled={none} onClick={() => onBuild([...have], [...sore])}>Build my workout</button>
      </div>
    </>
  );
}

/** Check a built workout, write your own, or change a saved one. Nothing is saved until Save. */
export function WorkoutEditor({ workout, sore, plan, isNew, sharedWith, onChange, onSave, onRemove, onBack }: {
  workout: SavedWorkout;
  /** What a swap must not bring back. */
  sore: readonly BodyPart[];
  plan: WorkoutPlan | undefined;
  isNew: boolean;
  /** The other workout that uses the same warm-up and cooldown. */
  sharedWith?: string;
  onChange: (next: SavedWorkout) => void;
  onSave: (start: boolean) => void;
  onRemove: () => void;
  onBack: () => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [adding, setAdding] = useState<ListId | null>(null);
  const all = [...workout.warmup, ...workout.main, ...workout.cooldown];
  const used = all.map((e) => e.key);
  const setList = (id: ListId, list: RoutineExercise[]) => onChange({ ...workout, [id]: list });
  const patch = (id: ListId, key: string, change: Partial<RoutineExercise>) =>
    setList(id, workout[id].map((e) => (e.key === key ? { ...e, ...change } : e)));
  const move = (id: ListId, i: number, dir: -1 | 1) => {
    const list = [...workout[id]];
    [list[i], list[i + dir]] = [list[i + dir]!, list[i]!];
    setList(id, list);
  };
  const add = (id: ListId, name: string) => {
    const known = libraryExercise(name);
    setList(id, [...workout[id], { ...(known ?? { name }), key: savedExerciseKey(plan, known?.name ?? name, used) }]);
    setAdding(null);
  };
  const missing = !workout.name.trim() ? 'Give it a name to save it.' : !all.some((e) => e.name.trim()) ? 'Add an exercise to save it.' : null;

  return (
    <>
      <header className="cs-wo-top">
        <ScreenTitle>{isNew ? 'New workout' : 'Edit workout'}</ScreenTitle>
        <button type="button" className="cs-wo-close" onClick={onBack} aria-label="Back to workouts">✕</button>
      </header>
      <div className="cs-wo-body cs-wo-build">
        <label className="cs-wo-build-name">
          Name
          <input value={workout.name} placeholder="Such as Monday legs" onChange={(ev) => onChange({ ...workout, name: ev.target.value })} />
        </label>
        {LISTS.map(({ id, label }) => (
          <section key={id} className={`cs-wo-section is-${id}`} aria-label={label}>
            <h2 className="cs-wo-h">{label}</h2>
            {sharedWith && id !== 'main' && <p className="cs-wo-build-safety">{`Changes here also apply to ${sharedWith}.`}</p>}
            {workout[id].map((e, i) => {
              const isOpen = openKey === e.key;
              const swap = id === 'main' && workout.equipment ? swapFor(e.key, workout.equipment, used, sore) : null;
              return (
                <div key={e.key} className="cs-wo-build-row">
                  <div className="cs-wo-build-text">
                    <strong>{e.name || 'Unnamed exercise'}</strong>
                    {(e.dose || e.weight) && <span className="cs-wo-target">{[e.dose, e.weight].filter(Boolean).join(' · ')}</span>}
                    {e.cue && <span className="cs-wo-cue">{e.cue}</span>}
                  </div>
                  <div className="cs-wo-build-actions">
                    {swap && <button type="button" aria-label={`Swap exercise: ${e.name} for ${swap.name}`} onClick={() => setList(id, workout[id].map((x) => (x.key === e.key ? swap : x)))}>Swap exercise</button>}
                    <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? 'Close' : 'Edit'} details: ${e.name}`} onClick={() => setOpenKey(isOpen ? null : e.key)}>{isOpen ? 'Close details' : 'Edit details'}</button>
                  </div>
                  {isOpen && (
                    <div className="cs-wo-build-edit">
                      <div className="cs-wo-fields cs-wo-set">
                        {([['name', 'Exercise', ''], ['dose', 'Sets and reps', '3 sets of 8'], ['weight', 'Weight', '10kg'], ['cue', 'Form tip', '']] as const).map(([field, title, hint]) => (
                          <label key={field}>{title}
                            <input value={e[field] ?? ''} placeholder={hint}
                              onChange={(ev) => patch(id, e.key, { [field]: field === 'name' ? ev.target.value : ev.target.value || undefined })} />
                          </label>
                        ))}
                      </div>
                      <div className="cs-wo-build-actions">
                        <button type="button" disabled={i === 0} onClick={() => move(id, i, -1)}>↑ Up</button>
                        <button type="button" disabled={i === workout[id].length - 1} onClick={() => move(id, i, 1)}>↓ Down</button>
                        <button type="button" onClick={() => setList(id, workout[id].filter((x) => x.key !== e.key))}>Remove</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {adding === id ? (
              <form className="cs-wo-new" onSubmit={(ev) => {
                ev.preventDefault();
                const name = String(new FormData(ev.currentTarget).get('exercise') ?? '').trim();
                if (name) add(id, name);
              }}>
                <input autoFocus required name="exercise" list="cs-wo-library" aria-label="Exercise name" placeholder="Exercise name" autoComplete="off" />
                <button type="submit">Add</button>
                <button type="button" onClick={() => setAdding(null)}>Cancel</button>
              </form>
            ) : <button type="button" className="cs-wo-add" onClick={() => setAdding(id)}>+ Add exercise</button>}
          </section>
        ))}
        <datalist id="cs-wo-library">{EXERCISES.map((e) => <option key={e.name} value={e.name} />)}</datalist>

        <p className="cs-wo-build-safety">Start light and stop if anything hurts. If you have an injury or a health condition, check with a doctor first.</p>
        {missing && <p className="cs-wo-build-safety" role="status">{missing}</p>}
        <div className="cs-wo-build-save">
          <button type="button" className="cs-wo-finish" disabled={!!missing} onClick={() => onSave(true)}>Save and start</button>
          <button type="button" className="cs-wo-add" disabled={!!missing} onClick={() => onSave(false)}>Save for later</button>
          {!isNew && <button type="button" className="cs-wo-discard" onClick={onRemove}>Remove workout</button>}
        </div>
      </div>
    </>
  );
}
