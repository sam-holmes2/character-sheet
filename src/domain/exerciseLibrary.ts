/**
 * General exercises for the workout builder, shipped to everyone. Nothing here comes from one
 * person's programme. Each one has a plain cue and a beginner-sized amount. Cues and amounts are
 * copied into a workout when it is made, so editing this list never changes a saved workout.
 */
import { exerciseSlug } from './exerciseSlug.ts';
import type { RoutineExercise } from './workout.ts';

export const EQUIPMENT = [
  { id: 'dumbbells', label: 'Dumbbells', workout: 'Dumbbell workout' },
  { id: 'kettlebell', label: 'Kettlebell', workout: 'Kettlebell workout' },
  { id: 'barbell', label: 'Barbell', workout: 'Barbell workout' },
  { id: 'pullup-bar', label: 'Pull-up bar', workout: 'Pull-up bar workout' },
  { id: 'bands', label: 'Resistance bands', workout: 'Band workout' },
  { id: 'straps', label: 'Suspension straps or rings', workout: 'Strap workout' },
  { id: 'bench', label: 'Bench', workout: 'Bench workout' },
  { id: 'chair', label: 'Steady chair', workout: 'Chair workout' },
  { id: 'step', label: 'Step or stairs', workout: 'Step workout' },
  { id: 'backpack', label: 'Backpack to fill', workout: 'Backpack workout' },
  { id: 'gym', label: 'Full gym', workout: 'Gym workout' },
] as const;
export type EquipmentId = (typeof EQUIPMENT)[number]['id'];
export const EQUIPMENT_IDS: readonly EquipmentId[] = EQUIPMENT.map((e) => e.id);

/** One exercise from each makes a whole-body workout. */
export const MOVES = ['legs', 'push', 'hips', 'pull', 'core'] as const;
export type Move = (typeof MOVES)[number];

export interface LibraryExercise {
  name: string;
  /** The id it had before it was renamed, so earlier results still follow it. */
  key?: string;
  move: Move;
  /** Any one of these sets is enough. Empty means no equipment. A full gym covers everything. */
  needs: readonly (readonly EquipmentId[])[];
  dose: string;
  cue: string;
  /** Parts of the body it leans on, beyond what its move always does. */
  loads?: readonly BodyPart[];
}

/** Used only to leave exercises out when someone says a part is sore. Wide on purpose, and never advice. */
export const BODY_PARTS = ['knee', 'hip', 'ankle', 'back', 'neck', 'shoulder', 'elbow', 'wrist', 'trunk'] as const;
export type BodyPart = (typeof BODY_PARTS)[number];
const MOVE_LOADS: Record<Move, readonly BodyPart[]> = {
  legs: ['knee', 'hip', 'ankle'],
  push: ['shoulder', 'elbow', 'wrist', 'trunk'],
  hips: ['back', 'hip'],
  pull: ['shoulder', 'elbow', 'wrist', 'back'],
  core: ['trunk', 'back', 'neck'],
};
const spares = (avoid: readonly BodyPart[], loads: readonly BodyPart[] = []) => !loads.some((p) => avoid.includes(p));

const REPS = '2 to 3 sets of 8 to 12';
const REPS_SIDE = '2 to 3 sets of 8 to 12 each side';

/** Within a move, the first one your equipment allows is the default and the rest are swaps. */
export const EXERCISES: readonly LibraryExercise[] = [
  { move: 'legs', name: 'Leg press', loads: ['back', 'trunk'], needs: [['gym']], dose: REPS, cue: 'Feet flat, lower slowly, stop before your back lifts' },
  { move: 'legs', name: 'Goblet squat', loads: ['back', 'wrist', 'elbow'], needs: [['dumbbells'], ['kettlebell']], dose: REPS, cue: 'Hold the weight at your chest, sit down between your knees' },
  { move: 'legs', name: 'Banded squat', loads: ['back', 'shoulder', 'neck', 'wrist'], needs: [['bands']], dose: REPS, cue: 'Stand on the band, hold it at your shoulders, stand up tall' },
  { move: 'legs', name: 'Backpack squat', loads: ['back', 'shoulder'], needs: [['backpack']], dose: REPS, cue: 'Fill the bag, hug it to your chest, sit down between your knees' },
  { move: 'legs', name: 'Step-up', needs: [['step']], dose: REPS_SIDE, cue: 'Whole foot on the step, stand up tall, lower slowly' },
  { move: 'legs', name: 'Sit to stand', needs: [['chair']], dose: REPS, cue: 'Use a steady chair, stand up without your hands if you can' },
  { move: 'legs', name: 'Bodyweight squat', needs: [], dose: REPS, cue: 'Sit back and down, whole foot on the floor' },
  { move: 'legs', name: 'Reverse lunge', needs: [], dose: REPS_SIDE, cue: 'Step back softly, hold a wall for balance if you need it' },

  { move: 'push', name: 'Machine chest press', needs: [['gym']], dose: REPS, cue: 'Back against the pad, press smoothly, return slowly' },
  { move: 'push', name: 'Dumbbell bench press', needs: [['dumbbells', 'bench']], dose: REPS, cue: 'Feet on the floor, lower to chest height, press up' },
  { move: 'push', name: 'Dumbbell floor press', needs: [['dumbbells']], dose: REPS, cue: 'Lie on your back, let your upper arms touch the floor, press up' },
  { move: 'push', name: 'Kettlebell floor press', needs: [['kettlebell']], dose: REPS_SIDE, cue: 'Lie on your back, wrist straight, press one side at a time' },
  { move: 'push', name: 'Band chest press', needs: [['bands']], dose: REPS, cue: 'Band around your upper back, press forward, return slowly' },
  { move: 'push', name: 'Strap push-up', loads: ['back', 'neck'], needs: [['straps']], dose: REPS, cue: 'Hold the handles, lean forward, body straight. Stand taller to make it easier' },
  { move: 'push', name: 'Bench push-up', loads: ['back'], needs: [['bench']], dose: REPS, cue: 'Hands on the bench, body in one straight line' },
  { move: 'push', name: 'Push-up', loads: ['back', 'neck'], needs: [], dose: REPS, cue: 'Body in one straight line. Too hard? Put your hands on a kitchen counter' },
  { move: 'push', name: 'Wall push-up', needs: [], dose: REPS, cue: 'Hands on a wall, step your feet back to make it harder' },

  { move: 'hips', name: 'Dumbbell Romanian deadlift', loads: ['wrist'], needs: [['dumbbells']], dose: REPS, cue: 'Push your hips back, flat back, weights close to your legs' },
  { move: 'hips', name: 'Kettlebell deadlift', loads: ['wrist', 'knee'], needs: [['kettlebell']], dose: REPS, cue: 'Weight between your feet, flat back, stand up tall' },
  { move: 'hips', name: 'Barbell Romanian deadlift', loads: ['wrist'], needs: [['barbell']], dose: REPS, cue: 'Start light, push your hips back, flat back, bar close to your legs' },
  { move: 'hips', name: 'Backpack deadlift', loads: ['wrist', 'knee'], needs: [['backpack']], dose: REPS, cue: 'Fill the bag, hold the top handle, flat back, stand up tall' },
  { move: 'hips', name: 'Banded glute bridge', loads: ['neck', 'wrist'], needs: [['bands']], dose: REPS, cue: 'Band across your hips, hold the ends down, lift your hips' },
  { move: 'hips', name: 'Glute bridge', loads: ['neck'], needs: [], dose: REPS, cue: 'Lie on your back, push through your heels, squeeze at the top' },
  { move: 'hips', name: 'One-leg glute bridge', loads: ['neck', 'knee'], needs: [], dose: REPS_SIDE, cue: 'Keep your hips level, lift with one leg' },

  { move: 'pull', name: 'Lat pulldown', loads: ['neck', 'trunk'], needs: [['gym']], dose: REPS, cue: 'Pull the bar to your upper chest, elbows down' },
  { move: 'pull', name: 'Seated cable row', needs: [['gym']], dose: REPS, cue: 'Sit tall, pull to your stomach, return slowly' },
  { move: 'pull', name: 'Assisted pull-up', loads: ['knee', 'neck', 'trunk'], needs: [['pullup-bar', 'chair']], dose: '2 to 3 sets of 3 to 8', cue: 'One foot on a steady chair, use only the help you need' },
  { move: 'pull', name: 'One-arm dumbbell row', needs: [['dumbbells']], dose: REPS_SIDE, cue: 'Free hand on something steady, pull your elbow to your hip' },
  { move: 'pull', name: 'One-arm kettlebell row', needs: [['kettlebell']], dose: REPS_SIDE, cue: 'Free hand on something steady, pull your elbow to your hip' },
  { move: 'pull', name: 'Barbell row', needs: [['barbell']], dose: REPS, cue: 'Start light, lean forward with a flat back, pull the bar to your stomach' },
  { move: 'pull', name: 'Strap row', needs: [['straps']], dose: REPS, cue: 'Lean back with straight arms, pull your chest to your hands. Stand taller to make it easier' },
  { move: 'pull', name: 'Band row', needs: [['bands']], dose: REPS, cue: 'Sit with legs out, band around your feet, pull to your ribs' },
  { move: 'pull', name: 'Pull-up', loads: ['neck', 'trunk'], needs: [['pullup-bar']], dose: '2 to 3 sets, stop 1 or 2 short of your most', cue: 'Start from a hang, chin over the bar, lower slowly. Not there yet? Just hang for 10 seconds' },
  { move: 'pull', name: 'Backpack row', needs: [['backpack']], dose: REPS, cue: 'Load a bag with books, flat back, pull it to your stomach' },
  { move: 'pull', name: 'Floor pull', loads: ['neck'], needs: [], dose: REPS, cue: 'Lie face down, arms out ahead, pull your elbows to your sides' },

  { move: 'core', name: 'Dead bug', loads: ['hip', 'shoulder'], needs: [], dose: '2 sets of 6 to 10 each side', cue: 'Lower back stays on the floor, opposite arm and leg reach out' },
  { move: 'core', name: 'Plank', loads: ['shoulder', 'elbow', 'wrist', 'ankle'], needs: [], dose: '2 sets of 15 to 30 seconds', cue: 'Straight line from head to heels. Drop your knees if it is too hard' },
  { move: 'core', name: 'Bird dog', loads: ['knee', 'wrist', 'shoulder', 'hip'], needs: [], dose: '2 sets of 6 to 10 each side', cue: 'On hands and knees, reach opposite arm and leg, stay level' },
  { move: 'core', name: 'Suitcase hold', loads: ['wrist', 'shoulder', 'elbow'], needs: [['dumbbells'], ['kettlebell']], dose: '2 sets of 20 to 30 seconds each side', cue: 'Hold a weight on one side and stand straight' },
];

export const WARMUP: readonly Omit<LibraryExercise, 'move' | 'needs'>[] = [
  { name: 'March on the spot', loads: ['knee', 'hip', 'ankle'], dose: '1 minute', cue: 'Swing your arms, lift your knees' },
  { name: 'Arm circles', loads: ['shoulder', 'elbow', 'neck'], dose: '10 each way', cue: 'Start small, let them grow' },
  { name: 'Cat-cow', loads: ['back', 'knee', 'wrist', 'neck', 'shoulder'], dose: '8 slow breaths', cue: 'On hands and knees, round your back, then let it dip' },
];
export const COOLDOWN: readonly Omit<LibraryExercise, 'move' | 'needs'>[] = [
  { name: 'Hip flexor opener', key: 'hip-flexor-stretch', loads: ['knee', 'hip', 'back'], dose: '30 seconds each side', cue: 'Kneel on one knee, tuck your hips under' },
  { name: 'Chest opener', key: 'chest-stretch', loads: ['shoulder', 'elbow', 'neck', 'trunk'], dose: '30 seconds each side', cue: 'Forearm on a door frame, turn gently away' },
];

const toRoutine = ({ name, key, dose, cue }: { name: string; key?: string; dose: string; cue: string }): RoutineExercise => ({
  key: `move:${key ?? exerciseSlug(name)}`,
  name,
  dose,
  cue,
});

/** A few to start with, for someone whose workouts have none. */
export const generalList = (id: 'warmup' | 'cooldown'): RoutineExercise[] => (id === 'warmup' ? WARMUP : COOLDOWN).map(toRoutine);

export function canDo(ex: LibraryExercise, have: readonly EquipmentId[]): boolean {
  return ex.needs.length === 0 || have.includes('gym') || ex.needs.some((set) => set.every((e) => have.includes(e)));
}

export interface BuiltWorkout {
  name: string;
  warmup: RoutineExercise[];
  main: RoutineExercise[];
  cooldown: RoutineExercise[];
}

/** A short whole-body workout: one exercise for each move, from what the person has. Same ticks, same workout. */
export function buildFromEquipment(have: readonly EquipmentId[]): BuiltWorkout {
  const only = have.length === 1 ? EQUIPMENT.find((e) => e.id === have[0]) : undefined;
  return {
    name: have.includes('gym') ? 'Gym workout' : (only?.workout ?? 'Home workout'),
    warmup: WARMUP.map(toRoutine),
    main: MOVES.map((move) => toRoutine(EXERCISES.find((e) => e.move === move && canDo(e, have))!)),
    cooldown: COOLDOWN.map(toRoutine),
  };
}

/** Moves in the order they matter when there is only time for a few. */
const FIRST_MOVES: readonly Move[] = ['legs', 'push', 'pull', 'hips', 'core'];
const howMany = (minutes?: number) => (!minutes ? 5 : minutes <= 15 ? 3 : minutes <= 20 ? 4 : minutes < 45 ? 5 : 7);

/** One or two short whole-body workouts to take turns with, leaving out whatever leans on a sore part. Empty when nothing is left. */
export function buildPlan(have: readonly EquipmentId[], count: 1 | 2, { avoid = [], minutes }: { avoid?: readonly BodyPart[]; minutes?: number } = {}): BuiltWorkout[] {
  const base = buildFromEquipment(have);
  const kept = (list: typeof WARMUP) => list.filter((e) => spares(avoid, e.loads)).map(toRoutine);
  const options = FIRST_MOVES.map((move) => EXERCISES.filter((e) => e.move === move && canDo(e, have) && spares(avoid, [...MOVE_LOADS[move], ...(e.loads ?? [])])));
  return Array.from({ length: count }, (_, turn) => {
    const main: LibraryExercise[] = [];
    // One of each move first, then a second of each until there is enough. The other workout starts one further along.
    for (let round = 0; round < 3; round += 1) {
      for (const list of options) {
        const next = list[(turn + round) % Math.max(1, list.length)];
        if (next && main.length < howMany(minutes) && !main.includes(next)) main.push(next);
      }
    }
    return { ...base, warmup: kept(WARMUP), main: main.map(toRoutine), cooldown: kept(COOLDOWN) };
  }).filter((w) => w.main.length > 0);
}

/** One more exercise for a move, from what they have, that is not there already and spares what is sore. */
export const exerciseFor = (move: Move, have: readonly EquipmentId[], used: readonly string[], avoid: readonly BodyPart[] = []): RoutineExercise | null =>
  EXERCISES.filter((e) => e.move === move && canDo(e, have) && spares(avoid, [...MOVE_LOADS[move], ...(e.loads ?? [])])).map(toRoutine).find((e) => !used.includes(e.key)) ?? null;

export interface Adapted { main: RoutineExercise[]; warmup: RoutineExercise[]; cooldown: RoutineExercise[]; swapped: string[]; /** Taken out with nothing in their place. */ left: string[]; in: string[]; /** Their own exercises, which nothing here can judge. */ unknown: string[] }

/** The same workout without what leans on a sore part, or without exercises they do not want. Everything else stays as they left it. */
export function adaptWorkout(w: Pick<Adapted, 'main' | 'warmup' | 'cooldown'>, have: readonly EquipmentId[], { avoid = [], drop = [] }: { avoid?: readonly BodyPart[]; drop?: readonly string[] }): Adapted {
  const known = (key: string) => EXERCISES.find((e) => toRoutine(e).key === key);
  const eases = (key: string) => [...WARMUP, ...COOLDOWN].find((e) => toRoutine(e).key === key);
  const suits = (e: LibraryExercise) => spares(avoid, [...MOVE_LOADS[e.move], ...(e.loads ?? [])]);
  const goes = (e: RoutineExercise) => {
    const lib = known(e.key);
    return drop.includes(e.key) || (lib ? !suits(lib) : !spares(avoid, eases(e.key)?.loads));
  };
  const all = [...w.warmup, ...w.main, ...w.cooldown];
  const used = all.map((e) => e.key);
  const added: string[] = [];
  const swapped: string[] = [];
  const main = w.main.flatMap((e) => {
    if (!goes(e)) return [e];
    const move = known(e.key)?.move;
    const next = [...FIRST_MOVES].sort((a, b) => Number(b === move) - Number(a === move))
      .flatMap((m) => EXERCISES.filter((x) => x.move === m && canDo(x, have) && suits(x))).map(toRoutine).find((x) => !used.includes(x.key));
    if (!next) return [];
    used.push(next.key);
    added.push(next.name);
    swapped.push(e.name);
    return [next];
  });
  return {
    main, warmup: w.warmup.filter((e) => !goes(e)), cooldown: w.cooldown.filter((e) => !goes(e)),
    swapped, left: all.filter((e) => goes(e) && !swapped.includes(e.name)).map((e) => e.name), in: added,
    unknown: avoid.length ? all.filter((e) => !known(e.key) && !eases(e.key)).map((e) => e.name) : [],
  };
}

/** The next exercise for the same move, or null when there is nothing to swap to. Repeated swaps come back round. */
export function swapFor(key: string, have: readonly EquipmentId[], used: readonly string[], avoid: readonly BodyPart[] = []): RoutineExercise | null {
  const current = EXERCISES.find((e) => toRoutine(e).key === key);
  if (!current) return null;
  const options = EXERCISES.filter((e) => e.move === current.move && (e === current || (canDo(e, have) && spares(avoid, [...MOVE_LOADS[e.move], ...(e.loads ?? [])]))));
  const at = options.indexOf(current);
  const next = [...options.slice(at + 1), ...options.slice(0, at)].map(toRoutine).find((e) => !used.includes(e.key));
  return next ?? null;
}

/** Built from what they have, without what leans on a sore part. Null when nothing is left. */
export function buildSparing(have: readonly EquipmentId[], avoid: readonly BodyPart[]): BuiltWorkout | null {
  const base = buildFromEquipment(have);
  const { warmup, main, cooldown } = adaptWorkout(base, have, { avoid });
  return main.length ? { ...base, warmup, main, cooldown } : null;
}

/** The part of the body each move works, in everyday words. */
export const MOVE_NAMES: Record<Move, string> = { legs: 'Legs', push: 'Chest', hips: 'Hips', pull: 'Back', core: 'Core' };
export const moveOf = (key: string): Move | null => EXERCISES.find((e) => toRoutine(e).key === key)?.move ?? null;

/** The library's version of a typed name, so its cue and amount can be filled in. */
export function libraryExercise(name: string): RoutineExercise | null {
  const slug = exerciseSlug(name);
  const hit = EXERCISES.find((e) => exerciseSlug(e.name) === slug);
  return hit ? toRoutine(hit) : null;
}
