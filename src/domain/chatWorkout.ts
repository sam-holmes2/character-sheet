/**
 * CS-51: a workout plan asked for in chat. The builder picks the exercises and fills in whatever was not said, because a
 * quick model asked which days seven times and then offered an empty Quest. What they said is read here, from their own
 * words, with the model's reading beside it. Sore parts only leave exercises out: they are never saved, and nothing is advised.
 */
import { offerIsOnSheet, onlyAdds, saysYes } from './chatChanges';
import { adaptWorkout, BODY_PARTS, buildPlan, EQUIPMENT, exerciseFor, type BodyPart, type EquipmentId, type Move } from './exerciseLibrary';
import type { SheetOperation, SheetV2 } from './types';
import { dayAsWorkout, isStrengthQuest, nextWorkout, plannedWorkouts, savedWorkouts, type SavedWorkout } from './workout';

type Talk = readonly { from: 'me' | 'ai'; text: string; offered?: readonly SheetOperation[]; /** Sore parts the model read in the message before it. */ sore?: readonly BodyPart[] }[];

const PLAN = String.raw`(work ?outs?|(exercise|training|gym|fitness|strength|lifting|weights) (plan|routine|programme|program|schedule|session)s?)(?! (clothes|gear|music|playlist|quest|reminder|habit|buddy|video|app)s?\b)`;
const ASKS = new RegExp(String.raw`\b(make|build|create|give|write|plan|design|sort|put together|suggest|come up with|set (me )?up|add|need|want|like|do|have|get|recommend)\b( \w+){0,5}? ${PLAN}`, 'i');
const NOT_ASKING = /\b(don['’]?t|do not|no need|never|stop|hate|not) (\w+ ){0,3}(make|build|create|give|write|plan|want|need|add|like|suggest)\b|\bI (\w+ )?(do|did|have|had|like|get|got|need to (do|get)|want to do|have to)\b (?!(a|an|some|my own) (new )?(work ?out|exercise|training|gym|fitness) (plan|routine|programme|program|schedule))|\b(quest|reminder|remind)\b/i;
/** A plain request for a plan, not talk about exercise. */
export const asksForWorkout = (said: string): boolean => said.split(/[.,;!?\n]+|\band (?=i\b)/i).some((s) => ASKS.test(s) && !(NOT_ASKING.test(s) && !/\b(can|could|will|would) (you|u)\b|\bI (want|need|would like|['’]d like) (a|an|some)\b/i.test(s)));
/** A Quest that only says to have a plan, which is what this makes instead. */
const EMPTY_PLAN = new RegExp(String.raw`^\W*((make|create|build|start|follow|plan|do|find) )?((a|an|my|the|your) )?((new|simple|basic|beginner|home|weekly|first|regular)('?s)? )*${PLAN}\W*$`, 'i');

const FIT = /\b(work ?outs?|working out|exercis\w*|train(ing)?|gym|fitness|lift(ing)?|weights|sessions?)\b/i;
const CORRECTS = /\b(make (it|that|them)|actually|instead|rather|change (it|that)|i can do|works?( best)? for me|days?|free|best|suits?|shorter|longer)\b/i;
const ASKED_ABOUT_IT = /\b(days?|how (often|long|many|much time)|minutes|equipment|dumbbells|weights|sore|injur\w*|aches?)\b[^.!]*\?/i;

const KIT: readonly [EquipmentId, RegExp][] = [
  ['dumbbells', /\b(dumb ?bells?|dbs)\b/i],
  ['kettlebell', /\bkettle ?bells?\b/i],
  ['pullup-bar', /\b(pull|chin)[- ]?ups? bar\b/i],
  ['bands', /\b(resistance|exercise|elastic|stretchy) ?bands?\b|\bbands\b/i],
  ['bench', /\b(weights?|workout|gym|flat|adjustable|a|and|the|my) bench\b/i],
  ['gym', /\b(full|local|my|the|a|at|to) gym\b|\bgym (member\w*|pass)\b|\bjoined .{0,12}gym\b/i],
];
const NO_KIT = /\b(no|without( any)?|don['’]?t have( any)?|haven['’]?t got( any)?|zero) (equipment|kit|gear|weights|gym)\b|\bbody ?weight( only)?\b|\bnothing at home\b/i;
const ONLY_KIT = /\b(only|just|all) (i )?(have|got|own)\b|\b(have|got) (only|just)\b|\ball i(['’]ve| have) got\b/i;
const NOT = /\b(no|not|don['’]?t|do not|without|haven['’]?t|never|can['’]?t|used to|hate|quit|left|sold|cancelled|stopped)\b/i;

const DAY_WORDS = [/\bsun(day)?s?\b/i, /\bmon(day)?s?\b/i, /\btue(s|sday)?s?\b/i, /\bwed(s|nesday)?s?\b/i, /\bthu(rs?|rsday)?s?\b/i, /\bfri(day)?s?\b/i, /\bsat(urday)s?\b|\bsat\b(?! (down|on|with|in|at|up|here|there|by)\b)/i];
const NUMBERS: Record<string, number> = { once: 1, one: 1, twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const OFTEN = /\b(once|twice|([1-7]|one|two|three|four|five|six|seven)( or \w+)?( times| days| x|x)?) ?(a|per|each|every) week\b|\b([1-7]|two|three|four|five|six) days?\b/i;
const EVENLY: Record<number, number[]> = { 1: [1], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };

const PARTS: readonly [RegExp, string, readonly BodyPart[]][] = [
  [/\bknees?\b/i, 'knee', ['knee']],
  [/\b(ankles?|foot|feet|toes?|heels?|shins?|cal(f|ves))\b/i, 'lower leg', ['ankle']],
  [/\b(thighs?|hamstrings?|quads?|groin|glutes?)\b/i, 'upper leg', ['hip', 'knee']],
  [/\bhips?\b/i, 'hip', ['hip']],
  [/\b(my|lower|upper|bad|sore|dodgy|stiff|achy) back\b|\bback(['’]?s| is| has been)? (hurts?|sore|bad|dodgy|aches?|aching|stiff|pain|injury|killing|playing)\b|^back$|\bslipped dis[ck]\b/i, 'back', ['back']],
  [/\bneck\b/i, 'neck', ['neck']],
  [/\bshoulders?\b/i, 'shoulder', ['shoulder']],
  [/\b(elbows?|forearms?)\b/i, 'elbow', ['elbow']],
  [/\b(wrists?|hands?|thumbs?|fingers?)\b/i, 'wrist or hand', ['wrist']],
  [/\b(ribs?|stomach|tummy|abs|belly)\b/i, 'middle', ['trunk']],
];
const partName = (part: BodyPart) => PARTS.find(([, , loads]) => loads[0] === part)![1];
const SORE = /\b(slipped dis[ck]|sore|hurt(s|ing)?|aches?|achy|aching|bad|dodgy|gammy|stiff|injur\w*|pain\w*|twinge\w*|pulled|sprain\w*|strain\w*|tweaked|killing|play(s|ing)? up|iffy|niggl\w*|tender|wonky|clicky|knackered|weak|trouble|problems?|issues?|grief|broke\w*|(go )?easy on|careful with|look after|avoid|nothing (on|for|with))\b/i;
const BETTER = /\b(no longer|not (sore|hurting|bad)( any ?more)?|better|healed|fine|all good|ok(ay)? now)\b/i;
/** Just before the sore part: "my sister's knee", but not "it's my knee". */
const SOMEONE_ELSE = /\b(his|her|their|your|\w+['’]s) ((?!my\b)\w+ )?$/i;
/** Not a moment for exercise at all, so no plan is offered beside whatever help is being given. */
const NOT_NOW = /\b(chest|heart|breath\w*|faint\w*|dizz\w*|pass(ed|ing)? out|collaps\w*|swollen|swelling|swells?|bleed\w*|blood|numb\w*|stroke|seizures?|concuss\w*|hospital|surgery|operation|pregnan\w*|broken?|fractur\w*|ambulance|999|911|112)\b/i;

export interface Wish {
  /** Undefined when they have not said. Empty means nothing at all. */
  equipment?: EquipmentId[];
  days?: number[];
  minutes?: number;
  avoid: BodyPart[];
  /** The sore parts in plain words. */
  sore: string[];
}

const clauses = (text: string) => text.split(/[.!?;,\n]+|\bbut\b|\band (?=(i|my|no|not)\b)/i).filter((c): c is string => !!c && c.length > 1);

/** What someone has said about the plan they want. Later words win. `about` marks the lines where days and minutes count. */
export function readWish(lines: readonly { text: string; about: boolean; sore?: readonly BodyPart[] }[]): Wish {
  let equipment: Set<EquipmentId> | undefined;
  let days: number[] | undefined;
  let minutes: number | undefined;
  const sore = new Map<string, readonly BodyPart[]>();
  for (const { text, about, sore: spotted } of lines) {
    for (const part of spotted ?? []) sore.set(partName(part), [part]);
    if (NO_KIT.test(text) || (ONLY_KIT.test(text) && KIT.some(([, re]) => re.test(text)))) equipment = new Set();
    for (const clause of clauses(text)) {
      for (const [id, re] of KIT) {
        if (!re.test(clause)) continue;
        equipment ??= new Set();
        if (NOT.test(clause)) equipment.delete(id);
        else equipment.add(id);
      }
      for (const [re, name, loads] of PARTS) {
        const at = clause.search(re);
        if (at < 0) continue;
        if (BETTER.test(clause)) sore.delete(name);
        else if (SORE.test(clause) && !SOMEONE_ELSE.test(clause.slice(0, at))) sore.set(name, loads);
      }
    }
    if (!about) continue;
    const named = clauses(text).filter((c) => !NOT.test(c)).flatMap((c) => (/\bweekends?\b/i.test(c) ? [0, 6] : /\bweek ?days\b/i.test(c) ? [1, 2, 3, 4, 5] : /\b(every ?day|daily)\b/i.test(c) ? EVENLY[7]! : DAY_WORDS.flatMap((re, d) => (re.test(c) ? [d] : []))));
    const often = OFTEN.exec(text);
    const n = often && /\w+/.exec(often[0])![0].toLowerCase().replace(/x$/, '');
    if (named.length) days = [...new Set(named)].sort();
    else if (n) days = EVENLY[NUMBERS[n] ?? Number(n)] ?? days;
    const long = /\b(\d{1,3})[- ]?(min(ute)?s?)\b|\b(half an hour|half hour)\b|\b(an|one|1) ?h(ou)?r\b/i.exec(text);
    if (long) minutes = long[1] ? Number(long[1]) : long[4] ? 30 : 60;
  }
  return {
    ...(equipment ? { equipment: [...equipment] } : {}), ...(days ? { days } : {}), ...(minutes ? { minutes } : {}),
    avoid: [...new Set([...sore.values()].flat())], sore: [...sore.keys()],
  };
}

/** "Add something for my back", which asks for more work there, not less. */
const WORKS: readonly [RegExp, Move][] = [
  [/\b(back|lats?|biceps)\b/i, 'pull'], [/\b(chest|arms?|shoulders?|triceps|upper body)\b/i, 'push'], [/\b(legs?|thighs?|quads|calves|knees?|lower body)\b/i, 'legs'],
  [/\b(glutes?|bum|butt|hips?|hamstrings?)\b/i, 'hips'], [/\b(core|abs|stomach|tummy|belly)\b/i, 'core'],
];
const MORE_FOR = /\b(add|include|put in|want|need|give me|another|got)\b[^.?!]*\b(something|anything|exercises?|one|more|bit)\b[^.?!]*\b(for|on|to (work|strengthen|train|build))\b (?<part>[^.?!]*)/i;
function wantsMoreFor(said: string): { move: Move; part: string } | null {
  const part = MORE_FOR.exec(said)?.groups?.part;
  if (!part || SORE.test(said) || SOMEONE_ELSE.test(part.replace(/\w+\W*$/, ''))) return null;
  for (const [re, move] of WORKS) { const hit = re.exec(part); if (hit) return { move, part: hit[0].toLowerCase() }; }
  return null;
}

/** What the model read as sore, for the many ways of saying it that no word list covers. Never someone else's, nor one that is better. */
export function soreParts(raw: unknown, said: string): BodyPart[] {
  if (BETTER.test(said) || wantsMoreFor(said) || PARTS.some(([re]) => { const at = said.search(re); return at >= 0 && SOMEONE_ELSE.test(said.slice(0, at)); })) return [];
  return BODY_PARTS.filter((p) => Array.isArray(raw) && raw.includes(p));
}
/** Asked for only where a plan may need to change, and then required, because a quick model leaves out what it may. */
export const mayNeedSore = (talk: Talk): boolean => aboutExercise(talk) || talk.some((m) => planIn(m.offered));
export const SORE_LINE = '\n\nIn "sore", list parts of their own body this message says hurt, are injured or tight, or need going easy on. Otherwise leave it empty.';
export const SORE_FIELD = { type: 'array', items: { type: 'string', enum: [...BODY_PARTS] } };

const saidSomething = (w: Wish) => !!w.equipment || !!w.days || !!w.minutes || w.sore.length > 0;
const planIn = (offered: readonly SheetOperation[] = []) => offered.flatMap((op) => (op.type === 'setWorkoutPlan' && op.patch.workouts ? [op.patch.workouts] : [])).at(-1);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []).join(', ');

export interface WorkoutOffer {
  /** Empty when the answer needs no card. */
  ops: SheetOperation[];
  /** They asked for it, or for a change to it, in their own words. */
  asked: boolean;
  /** They plainly said to put this plan on the sheet, so no second yes is needed. */
  agreed?: boolean;
  /** What the app says in place of the model, which may otherwise ask for it all again or claim what has not happened. */
  reply: string;
  /** What was left out, and why. */
  leftOut: string;
  /** Show a way into Workout. */
  open?: boolean;
  /** Something worth asking about, so the model's own words stay and this goes under them. */
  beside?: boolean;
  /** It asked for an exercise, so a Quest is no answer. */
  noQuests?: boolean;
}

const andList = (words: readonly string[], join = 'and') => (words.length > 1 ? `${words.slice(0, -1).join(', ')} ${join} ${words.at(-1)}` : words[0] ?? '');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const EXERCISE = /\b(lunges?|(split |jump |air |goblet |sumo )?squats?|(push|press|pull|chin|sit|step)[- ]?ups?|planks?|(romanian )?deadlifts?|rows?|burpees?|crunch(es)?|(glute )?bridges?|(bicep |hamstring )?curls?|dips?|(jumping|star) jacks?|star jumps?|mountain climbers?|bird dogs?|dead bugs?|(bench|floor|chest|shoulder|overhead|leg) press(es)?|kettlebell swings?|calf raises?|pull ?downs?)\b/gi;
const SWAPS = /\b(swap|switch|change|replace|remove|take out|drop|skip|hate|(don['’]?t|do not) (really )?(like|want|fancy|enjoy)|can['’]?t (do|stand)|instead of|without|get rid of|not a fan of)\b/i;
const ASKS_ABOUT = /\b(are there|is there|why|(do|must) i (have|need) to|have to do|how (do|many)|the)\b/i;
const stem = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '').replace(/(ch|ss)es$/, '$1').replace(/s$/, '');
/** "Put it on my sheet", not "put my back into it". */
const GO_ON = /\b(add|put|stick|pop|save|keep|use) ((the|my|this|that|your|a) )?(new )?(workout )?(plan|workouts?)\b|\b(add|put|stick|pop|save) (it|that|this|them|those|both)(?= *($|[.,!?]|please\b|then\b|now\b|for me\b|(on|in|to) *($|[.,!?]|there\b|please\b|((my|the|your) )?sheet\b)))/i;
const LIKES = /^\W*((ok(ay)?|yes|yeah|yep|great|perfect|nice|lovely|cool|brilliant|amazing|awesome|love (it|that|this)|(that |it |this |all )?(looks?|sounds?|seems?) (really |very |pretty |so )?(good|great|fine|perfect|ok(ay)?|right)( to me)?|(that|it)( will|['’]ll)? works?( for me)?|(i['’]?m |i am )?happy with (it|that|this)|that['’]?s (really )?(good|great|perfect|fine|it)|thanks|thank you|cheers|ta)\b[\s,.!]*)+$/i;
const ONLY_THANKS = /^\W*((thanks|thank you|cheers|ta)\b[\s,.!]*)+$/i;
const FIRST = /\b(what|which|where|how)\b[^.?!]*\b(first|start|begin)\b/i;
const OTHER_THINGS = /\b(quests?|chores?|tasks?|work today|sheet)\b/i;

/** The latest version of each workout this chat is about: as it is on the sheet, or as the card still waiting has it. */
function currentPlan(talk: Talk, sheet: SheetV2): { workouts: SavedWorkout[]; offered: readonly SheetOperation[]; on: boolean } | null {
  const offered = talk.flatMap((m) => (planIn(m.offered) ? [m.offered!] : [])).at(-1);
  const live = savedWorkouts(sheet.workoutPlan);
  if (offered) {
    const known = new Set((sheet.workoutPlan?.workouts ?? []).map((w) => w.id));
    const workouts = planIn(offered)!.filter((w) => !w.removedAt).flatMap((w) => live.find((x) => x.id === w.id) ?? (known.has(w.id) ? [] : [w]));
    if (workouts.length) return { workouts, offered, on: offered.every((op) => op.type !== 'setWorkoutPlan' || offerIsOnSheet(op, sheet)) };
  }
  const built = live.filter((w) => w.equipment);
  return built.length ? { workouts: built, offered: [], on: true } : null;
}

const names = (list: SavedWorkout['main']) => list.map((e) => e.name).join(', ');
const listed = (workouts: readonly SavedWorkout[]) => workouts.map((w) => `${w.name}: ${names(w.main)}`).join('. ');
/** All of it. Told only the main part, a quick model took back a warm-up it had rightly named. */
const listedWhole = (workouts: readonly SavedWorkout[]) => workouts.map((w) => `${w.name}: ${[w.warmup.length ? `warm-up ${names(w.warmup)}` : '', `main ${names(w.main)}`, w.cooldown.length ? `cooldown ${names(w.cooldown)}` : ''].filter(Boolean).join('; ')}`).join('. ');
const aboutExercise = (talk: Talk, back = 6) => talk.slice(-back).some((m) => FIT.test(m.text) || !!planIn(m.offered));

/** What the chat is told about the real plan, only when it may come up. */
export function planForChat(talk: Talk, sheet: SheetV2): string {
  const plan = aboutExercise(talk) ? currentPlan(talk, sheet) : null;
  return plan ? `WORKOUT PLAN (${plan.on ? 'on their sheet' : 'not on their sheet yet'})\nThe only exercises in it: ${listedWhole(plan.workouts)}. The app makes and announces every change to it, so never say you changed it or offer to.` : '';
}

const CLAIMS_PLAN = /\block(ed|ing)? (it |that |this )?in\b|\b(i|we)(['’](ve|ll|m|re|d)| have| will| can| am|) ?(\w+ ){0,4}(swap\w*|leav\w*|left|keep\w*|kept|tak(e|en|ing)|took|chang\w*|adjust\w*|updat\w*|skip\w*|avoid\w*|switch\w*|remov\w*|tweak\w*)\b|\b(swapped|taken|left|kept|sorted) (it |them |that )?(out|in)\b|\b(shall|should|can) i\b|\b(want|like) me to\b/i;
/** Anything it says it did, will do or could do to the plan, when no card of the app's stands behind it. */
export function withoutPlanClaims(reply: string, talk: Talk, sheet: SheetV2, always = false, /** Something else is offered with it, so "Shall I add that?" is about that. */ carded = false): string {
  if (!(always || aboutExercise(talk, 4)) || !currentPlan(talk, sheet)) return reply;
  const all = reply.match(/[^.!?\n]+[.!?]*\s*/g) ?? [];
  const kept = all.filter((s) => (carded && /\badd\b[^?]*\?/i.test(s) && !s.match(EXERCISE) && !/\b(plan|workouts?)\b/i.test(s)) || !(CLAIMS_PLAN.test(s) && /\b(it|that|this|them|plan|workouts?|knees?|back|exercises?|days?|minutes|equipment|sheet)\b|\block/i.test(s)) && !(CLAIMS_PLAN.test(s) && s.match(EXERCISE)));
  return kept.length === all.length ? reply : kept.join('').trim() || (carded ? 'Here you go.' : '') || 'Tell me what you’d like different in your workouts, and I’ll show you a new version.';
}

/** Answers that come straight from the plan, so nothing is claimed that is not so. */
function planAnswer(talk: Talk, plan: NonNullable<ReturnType<typeof currentPlan>>, sheet: SheetV2): WorkoutOffer | null {
  const said = talk[talk.length - 1]!.text;
  const justShown = !!planIn(talk[talk.length - 2]?.offered);
  const say = (reply: string, ops: SheetOperation[] = [], more: Partial<WorkoutOffer> = {}): WorkoutOffer => ({ ops, asked: true, reply, leftOut: '', ...more });
  const again = plan.on ? [] : [...plan.offered];

  if (FIRST.test(said) && !OTHER_THINGS.test(said) && aboutExercise(talk)) {
    const next = plan.on ? nextWorkout(sheet.quests, sheet.workoutPlan, sheet.workoutLog) : null;
    const w = (next && (next.workoutId ? savedWorkouts(sheet.workoutPlan).find((x) => x.id === next.workoutId) : dayAsWorkout(sheet.quests, sheet.workoutPlan, next.day))) ?? plan.workouts[0]!;
    const [first, then] = [...w.warmup, ...w.main];
    if (first) {
      const how = `${first.name}${first.dose ? `, ${first.dose}` : ''}.${first.cue ? ` ${first.cue}.` : ''}`;
      return say(`${plan.on ? `Start with ${w.name}.` : `Tap to add your plan, then start with ${w.name}.`} First is ${how}${then ? ` Then ${then.name}.` : ''}`, again, plan.on ? { open: true } : {});
    }
  }

  const lastCard = talk.slice(0, -1).flatMap((m) => (m.offered?.length ? [m.offered] : [])).at(-1);
  const meansPlan = /\b(plan|workouts?)\b/i.test(said) || (!!lastCard && !!planIn(lastCard) && aboutExercise(talk));
  const puts = GO_ON.test(said) && !/\b(don['’]?t|not|never)\b/i.test(said) && !said.match(EXERCISE);
  if ((puts && meansPlan) || (justShown && LIKES.test(said) && !ONLY_THANKS.test(said))) {
    if (plan.on) return say('It’s already on your sheet, ready in Workout.', [], { open: true });
    const agreed = (puts || saysYes(said)) && onlyAdds(again, sheet);
    return say(agreed ? 'Here it is, ready in Workout.' : 'Tap to put it on your sheet.', again, { agreed });
  }

  const named = [...new Set((said.match(EXERCISE) ?? []).map((x) => x.toLowerCase()))];
  if (!named.length || !(aboutExercise(talk) || SWAPS.test(said))) return null;
  if (/\b(add|include|put in|more)\b/i.test(said) && !SWAPS.test(said)) return say(`I can’t add single exercises from here. In Workout, tap Edit${plan.on ? '' : ' once it’s on your sheet'}, then Add exercise.`, again, plan.on ? { open: true } : {});
  const absent = absentFrom(plan.workouts, named);
  if (absent.length === named.length && (SWAPS.test(said) || ASKS_ABOUT.test(said)) && !/\b(yesterday|did|went|used to|last (week|night|time))\b/i.test(said)) return say(`${noneOf(absent)} ${listed(plan.workouts)}.`);
  return null;
}
const absentFrom = (workouts: readonly SavedWorkout[], named: readonly string[]) => named.filter((n) => !workouts.some((w) => [...w.warmup, ...w.main, ...w.cooldown].some((e) => stem(e.name).includes(stem(n)))));
const noneOf = (named: readonly string[]) => `Your plan has no ${andList(named.map((n) => (/s$/.test(n) ? n : `${n}s`)), 'or')}.`;

const aboutExerciseOr = (talk: Talk, words: RegExp) => aboutExercise(talk) || words.test(talk[talk.length - 1]!.text);
/** One more exercise, in the shortest workout that has room for it. */
function addTo(plan: NonNullable<ReturnType<typeof currentPlan>>, { move, part }: { move: Move; part: string }, avoid: readonly BodyPart[], sheet: SheetV2, now: Date): WorkoutOffer {
  for (const w of [...plan.workouts].sort((a, b) => a.main.length - b.main.length)) {
    const next = exerciseFor(move, w.equipment ?? sheet.workoutPlan?.equipment ?? [], w.main.map((e) => e.key), avoid);
    if (!next) continue;
    const workouts = plan.workouts.map((x) => (x.id === w.id ? { ...x, main: [...x.main, next], updatedAt: now.toISOString() } : x));
    const others = plan.on ? [] : plan.offered.filter((op) => op.type !== 'setWorkoutPlan');
    return { ops: [{ type: 'setWorkoutPlan', patch: { workouts } }, ...others], asked: true, noQuests: true, leftOut: '', reply: `Here’s the new version. ${next.name} goes into ${w.name}, for your ${part}. ${plan.on ? 'Tap to change your plan.' : 'Tap to add it.'}` };
  }
  return { ops: [], asked: true, noQuests: true, leftOut: '', reply: `I have nothing more for your ${part} that suits your equipment${avoid.length ? ' and spares what’s sore' : ''}. In Workout, tap Edit to add your own.`, ...(plan.on ? { open: true } : {}) };
}

/** The plan to put on a card for the last thing they said, or an answer from it. Null when a plan is not what this is about. */
export function workoutOffer(talk: Talk, changes: readonly unknown[], sheet: SheetV2, now: Date, newId: () => string, spotted: readonly BodyPart[] = []): WorkoutOffer | null {
  const said = talk[talk.length - 1];
  if (!said || said.from !== 'me' || NOT_NOW.test(said.text)) return null;
  const recent = talk.slice(-60);
  const about = (i: number) => {
    const { text } = recent[i]!;
    return asksForWorkout(text) || FIT.test(text) || CORRECTS.test(text) || ASKED_ABOUT_IT.test(recent[i - 1]?.text ?? '');
  };
  const last = recent.length - 1;
  const fresh = asksForWorkout(said.text);
  const plan = currentPlan(talk, sheet);
  const inChat = !!plan?.offered.length;
  const model = changes.map((c) => (c ?? {}) as Record<string, unknown>).find((c) => c.kind === 'workout' || isEmptyPlan(c));
  const from = model?.kind === 'workout' ? model : {};
  const read = readWish([{ text: strings(from.equipment), about: false }, ...strings(from.avoid).split(', ').map((p) => ({ text: `sore ${p}`, about: false }))]);
  const mine = recent.flatMap((m, i) => (m.from === 'me' ? [{ text: m.text, about: about(i), sore: i === last ? spotted : recent[i + 1]?.sore }] : []));
  const wish = readWish(mine);

  const near = recent.slice(-5, -1).some((m) => planIn(m.offered) || (m.from === 'me' && asksForWorkout(m.text)));
  const now_ = readWish([{ text: said.text, about: about(last), sore: spotted }]);
  const stops = /\b(don['’]?t (bother|worry)|no thanks|never mind|forget it)\b/i.test(said.text);
  // A sore part counts however long ago the plan was made, because someone may trust that it was heard.
  const hurts = now_.sore.length > 0 && !!plan && (inChat || aboutExercise(talk));
  const heard = !now_.sore.length && !!plan && aboutExercise(talk) && SORE.test(said.text) && read.sore.length > 0;
  const named = said.text.match(EXERCISE)?.map((x) => x.toLowerCase()) ?? [];
  const absent = plan ? absentFrom(plan.workouts, named) : [];
  const drop = plan && SWAPS.test(said.text) && aboutExercise(talk) ? plan.workouts.flatMap((w) => [...w.warmup, ...w.main, ...w.cooldown]).filter((e) => named.some((n) => stem(e.name).includes(stem(n)))).map((e) => e.key) : [];
  const adjusts = !fresh && !stops && (hurts || heard || drop.length > 0 || ((near || (inChat && FIT.test(said.text) && CORRECTS.test(said.text))) && saidSomething(now_)));
  const more = plan && !fresh && aboutExerciseOr(talk, /\b(exercises?|plan|workouts?|something|anything)\b/i) ? wantsMoreFor(said.text) : null;
  if (plan && more) return addTo(plan, more, wish.avoid, sheet, now);
  if (plan && !fresh && !adjusts) return planAnswer(talk, plan, sheet);
  // The model may see a request in words not listed here, but never where nobody has mentioned exercise.
  if (!fresh && !adjusts && !(model && recent.slice(-4).some((m) => m.from === 'me' && FIT.test(m.text)))) return null;

  const modelDays = Array.isArray(from.days) ? [...new Set(from.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  const equipment = wish.equipment ?? read.equipment ?? sheet.workoutPlan?.equipment ?? [];
  const days = wish.days ?? (modelDays.length ? modelDays : undefined);
  const sore = [...new Set([...wish.sore, ...read.sore])];
  const avoid = [...new Set([...wish.avoid, ...read.avoid])];
  const updatedAt = now.toISOString();
  const quest = sheet.quests.find(isStrengthQuest);
  const live = new Set(savedWorkouts(sheet.workoutPlan).map((w) => w.id));
  const dayOps = (on: number[], change: boolean): SheetOperation[] =>
    !quest ? [{ type: 'addQuest', quest: { id: `quest-${newId()}`, kind: 'regular', title: 'Workout', daysOfWeek: on } }]
      : change && on.join() !== (quest.recurrence?.weekdays ?? quest.daysOfWeek ?? []).join() ? [{ type: 'updateQuest', questId: quest.id, patch: { daysOfWeek: on, recurrence: undefined, nextDue: undefined, dueDate: undefined } }] : [];
  const tap = plan?.on ? ' Tap to change your plan.' : ' Tap to add it.';

  // Only what they mentioned changes, so exercises they chose themselves stay.
  const sameCount = !now_.days || !plan || (now_.days.length > 1 ? 2 : 1) === Math.min(plan.workouts.length, 2);
  if (adjusts && plan && !now_.equipment && !now_.minutes && sameCount) {
    const each = plan.workouts.map((w) => ({ w, to: adaptWorkout(w, w.equipment ?? equipment, { avoid, drop }) }));
    const [swapped, left, put, unknown] = (['swapped', 'left', 'in', 'unknown'] as const).map((k) => [...new Set(each.flatMap(({ to }) => to[k]))]) as [string[], string[], string[], string[]];
    const gone = left.filter((n) => !swapped.includes(n));
    const out = [...swapped, ...gone];
    const why = hurts || heard ? ` for your ${andList(now_.sore.length ? now_.sore : read.sore)}` : '';
    const judge = why && unknown.length ? ` I can’t judge ${andList(unknown, 'or')}, so check ${unknown.length > 1 ? 'those' : 'that'} yourself.` : '';
    const missing = absent.length ? `${noneOf(absent)} ` : '';
    const answer = (reply: string): WorkoutOffer => ({ ops: [], asked: true, reply: `${missing}${reply}`, leftOut: '' });
    if (each.every(({ to }) => !to.main.length)) return answer(`I have nothing else that avoids ${sore.length ? `your ${andList(sore)}` : 'those'}, so your plan hasn’t changed.`);
    if (!out.length && !now_.days) return answer(unknown.length ? `Nothing of mine in your plan leans on your ${andList(sore)}, so it stays as it is.${judge}` : `Nothing in your plan leans on your ${andList(sore)}, so it stays as it is.`);
    const workouts = each.flatMap(({ w, to }): SavedWorkout[] =>
      to.main.length ? [{ ...w, warmup: to.warmup, main: to.main, cooldown: to.cooldown, updatedAt }] : live.has(w.id) ? [{ ...w, updatedAt, removedAt: updatedAt }] : []);
    // The card has the names. A long list of them here hid what mattered.
    const counted = [swapped.length ? `${swapped.length} swapped` : '', gone.length ? `${gone.length} left out` : ''].filter(Boolean).join(' and ');
    const swaps = !out.length ? '' : why ? `${counted}${why}.` : `${andList(out)} ${out.length > 1 ? 'come' : 'comes'} out${put.length ? `, ${andList(put)} ${put.length > 1 ? 'go' : 'goes'} in` : ''}.`;
    return {
      ops: [{ type: 'setWorkoutPlan', patch: { workouts, ...(now_.days ? { liftsPerWeek: now_.days.length } : {}) } }, ...dayOps(days ?? EVENLY[2]!, !!now_.days)],
      asked: true, leftOut: '', beside: /\bslipped dis[ck]\b/i.test(said.text),
      reply: `Here’s the new version. ${missing}${[swaps, now_.days ? `Days: ${now_.days.map((d) => DAYS[d]).join(', ')}.` : ''].filter(Boolean).join(' ')}${judge}${tap}`,
    };
  }

  const minutes = wish.minutes ?? (typeof from.amount === 'number' && from.amount >= 5 && from.amount <= 180 ? from.amount : undefined);
  const on = days ?? EVENLY[2]!;
  const built = buildPlan(equipment, on.length > 1 ? 2 : 1, { avoid, minutes });
  if (!built.length) return { ops: [], asked: true, leftOut: '', reply: `I have no exercises that avoid your ${andList(sore)}, so I haven’t made a plan.` };

  // A change to a plan from this chat replaces that plan, and a card still waiting is the same plan again, never a second one.
  const before = talk.flatMap((m) => planIn(m.offered) ?? []);
  const lastPlan = planIn(talk.flatMap((m) => m.offered ?? [])) ?? [];
  const known = new Set((sheet.workoutPlan?.workouts ?? []).map((w) => w.id));
  const reuse = lastPlan.filter((w) => !w.removedAt && (adjusts ? live.has(w.id) || !known.has(w.id) : !known.has(w.id)));
  const taken = new Set(plannedWorkouts(sheet.quests, sheet.workoutPlan, sheet.workoutLog).filter((w) => !before.some((b) => b.id === w.id && reuse.some((r) => r.id === b.id))).map((w) => w.name));
  const workouts: SavedWorkout[] = built.map((w, i) => {
    let name = built.length > 1 ? `${w.name} 1` : w.name;
    for (let n = 2; taken.has(name); n += 1) name = `${w.name} ${n}`;
    taken.add(name);
    return { ...w, id: reuse[i]?.id ?? newId(), name, equipment, updatedAt };
  });
  const dropped = reuse.slice(workouts.length).filter((w) => live.has(w.id)).map((w) => ({ ...w, updatedAt, removedAt: updatedAt }));
  const ops: SheetOperation[] = [
    { type: 'setWorkoutPlan', patch: { workouts: [...workouts, ...dropped], ...(wish.equipment || read.equipment ? { equipment } : {}), ...(days || !sheet.workoutPlan?.liftsPerWeek ? { liftsPerWeek: on.length } : {}) } },
    ...dayOps(on, !!days),
  ];
  const kit = EQUIPMENT.filter((e) => equipment.includes(e.id)).map((e) => e.label.toLowerCase());
  const news = [now_.equipment && (andList(kit) || 'no equipment'), now_.days && now_.days.map((d) => DAYS[d]).join(', '), now_.minutes && `${now_.minutes} minutes`].filter(Boolean).join('; ');
  // Said once, with the first plan. After that they know.
  const missing = [...(wish.equipment || read.equipment || sheet.workoutPlan?.equipment ? [] : ['what equipment you have']), ...(days ? [] : ['which days suit']), ...(sore.length ? [] : ['if anything is sore'])];
  const askFor = missing.length ? ` Tell me ${andList(missing, 'or')} and I’ll change it.` : ' You can change any of it in Workout once it’s added.';
  return {
    ops,
    asked: fresh || adjusts,
    reply: adjusts ? `Here’s the new version${news ? `: ${news}` : ''}.${tap}` : `Here’s a plan to start with.${askFor}`,
    leftOut: sore.length ? `Left out exercises that lean on your ${andList(sore, 'or')}.` : '',
  };
}

export function isEmptyPlan(x: unknown): boolean {
  const c = (x ?? {}) as Record<string, unknown>;
  const title = [c.title, c.name].find((t): t is string => typeof t === 'string' && !!t.trim()) ?? '';
  return (c.kind === 'quest' || c.kind === 'habit') && EMPTY_PLAN.test(title);
}
/** What a plan already covers, so the model's own version does not stand beside it. */
export const coveredByPlan = (c: unknown): boolean => {
  const x = (c ?? {}) as Record<string, unknown>;
  return x.kind === 'workout' || ((x.kind === 'quest' || x.kind === 'habit') && FIT.test(`${String(x.title ?? '')} ${String(x.name ?? '')}`));
};

/** What the builder should start with ticked, for a chat with no key. */
export function builderStart(text: string): { equipment?: EquipmentId[]; sore: BodyPart[] } {
  const { equipment, avoid } = readWish([{ text, about: false }]);
  return { ...(equipment ? { equipment } : {}), sore: avoid };
}
