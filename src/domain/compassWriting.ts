/**
 * Compass questions written about one person by Gemini, with their own key and only after they turn it on. One request
 * writes enough for several rounds in every mood, because a free key gets few requests a day. What comes back is
 * checked here before anyone sees it, and an answer still changes nothing until they say so.
 */
import { CHANGES_SCHEMA, changeLists } from './chatChanges';
import { COMPASS_MODES, usable, type Change, type Choice, type CompassMemory, type CompassMode, type Question } from './compass';
import { MODE_LOOKS } from './compassModes';
import { SAFETY, sheetFacts, type Companion } from './companion';
import { sheetForAI } from './egress';
import { timeToStop } from './emergency';
import { isRisk, isSensitive, isTender, keepSafe } from './recall';
import type { SheetV2 } from './types';

const PER_MOOD = 4;
/** Fewer left than this in any mood is worth another request, but never more than one in this long. */
const LOW = 2;
const WAIT_MS = 6 * 3_600_000;
const NOTES = 40;

export const unasked = (memory: CompassMemory, mode?: CompassMode) => (memory.written ?? []).filter((q) => !memory.seen[q.id] && (!mode || q.mode === mode));
export const wantsWriting = (memory: CompassMemory, nowMs: number): boolean =>
  !!memory.forMe && COMPASS_MODES.some((m) => unasked(memory, m).length < LOW) && nowMs - (Date.parse(memory.writtenAt ?? '') || 0) >= WAIT_MS;

/** Only kinds that add something, or fill in the Main Quest. Nothing written elsewhere may remove or reword. */
const KINDS = ['skill', 'enemy', 'minion', 'ally', 'value', 'need', 'quest', 'habit', 'achievement', 'event', 'period', 'journal', 'main_quest'];

const text = { type: 'string' };
const change = { ...CHANGES_SCHEMA.items, properties: { ...CHANGES_SCHEMA.items.properties, kind: { type: 'string', enum: KINDS } } };
export const WRITING_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          mood: { type: 'string', enum: [...COMPASS_MODES] },
          ask: text,
          answers: { type: 'array', items: { type: 'object', properties: { label: text, say: text, change }, required: ['label', 'change'] } },
          ownHint: text,
          ownChange: change,
        },
        required: ['mood', 'ask', 'answers'],
      },
    },
  },
  required: ['questions'],
};

/** Notes that may shape a question. Anything tender or private stays here: a game must not bring it up out of the blue. */
const notesFor = (companion: Companion) => companion.facts.filter((f) => !f.sensitive && !isTender(f) && !isRisk(f) && !isSensitive(f.text) && !timeToStop(f.text)).slice(-NOTES);

/** The sheet without rows whose words sound private or heavy, marked or not, for the same reason. */
export function sheetForWriting(sheet: SheetV2): SheetV2 {
  const light = (...parts: (string | undefined)[]) => parts.every((t) => !t || (!isSensitive(t) && !timeToStop(t)));
  const named = (r: { name: string; playerText?: { name?: string; description?: string }; sensitive?: boolean }) => !r.sensitive && light(r.name, r.playerText?.name, r.playerText?.description);
  const { mainQuest: q, story } = sheet;
  return {
    ...sheet,
    mainQuest: light(q.title, q.nextStep, q.doneWhen, q.whyItMatters) ? q : { ...q, title: '', nextStep: undefined, doneWhen: undefined, whyItMatters: undefined },
    skills: sheet.skills.filter(named),
    enemies: sheet.enemies.filter(named).map((e) => ({ ...e, minions: e.minions?.filter((m) => !m.sensitive && light(m.name)) })),
    allies: sheet.allies.filter((a) => light(a.name, a.description)),
    inventory: sheet.inventory.filter((i) => light(i.name)),
    quests: sheet.quests.filter((x) => !x.sensitive && light(x.title, x.nextStep)),
    achievements: sheet.achievements.filter((a) => light(a.title, a.description)),
    story: { ...story, lifePeriods: story.lifePeriods.filter((p) => light(p.name, p.description)), timelineEvents: story.timelineEvents.filter((e) => light(e.title, e.description)) },
  };
}

export function buildWriting(sheet: SheetV2, companion: Companion, memory: CompassMemory, todayIso: string, nowTime: string): string {
  const shown = sheetForWriting(sheetForAI(sheet));
  const { checkIn: _howTheyFeel, ...known } = sheetFacts(shown, todayIso, nowTime);
  const before = (memory.written ?? []).slice(-24).map((q) => `- ${q.ask}`);
  return [
    `You write quick-fire questions for one person's Character Sheet, a game about their real life. They tap an answer and it goes on the sheet. Goals are quests, patterns that trip them up are enemies, strengths are skills, values are weapons, needs are armour. Plain British English.`,
    SAFETY,
    `THE FOUR MOODS\n${COMPASS_MODES.map((m) => `- ${m}: ${MODE_LOOKS[m].tone}`).join('\n')}`,
    `WRITE ${PER_MOOD} QUESTIONS FOR EACH MOOD
- Each must only make sense for THIS person: build on something named below, and look for gaps, links and things that do not add up. "You have three music skills and no music quest. Which one is itching?" beats "What do you enjoy?"
- "ask": under 90 characters, one question, no preamble.
- "answers": 3 or 4, each under 40 characters, all plausible, none obviously right. Write them as the person would say them.
- "change": exactly what that answer adds, using only the kinds in the schema. It must follow from the answer alone. Never state as fact something they have not told you.
- "say": optional, under 60 characters, a warm or wry line back.
- If the real answer is something only they know, such as a name, leave "answers" empty and give "ownHint" and "ownChange", with $1 where their words go.
- Never offer what is on the sheet already. Never ask about health, food, weight, money, grief, sex, religion or politics, or anyone's relationship trouble.`,
    changeLists(true, shown),
    ...(before.length ? [`ASKED BEFORE, SO NOT AGAIN\n${before.join('\n')}`] : []),
    `WHAT THEY HAVE TOLD YOU\n${notesFor(companion).map((f) => `- ${f.text}`).join('\n') || 'Nothing yet.'}`,
    `THE SHEET NOW\n${JSON.stringify(known)}`,
  ].join('\n\n');
}

const short = (v: unknown, max: number) => (typeof v === 'string' && v.trim().length <= max ? v.trim() : '');
const rows = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
const words = (t: string) => new Set((t.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []));

/** Keeps the questions that are safe to ask and whose answers all really do something. */
export function readWriting(raw: unknown, sheet: SheetV2, companion: Companion, todayIso: string, newId: () => string): (Question & { mode: CompassMode })[] {
  const private_ = companion.facts.filter((f) => f.sensitive || isTender(f));
  const own = words(sheet.name);
  const secret = new Set(private_.flatMap((f) => [...words(f.text)]).filter((w) => !own.has(w) && !PLAIN.has(w)));
  const fine = (t: string) => !isSensitive(t) && !timeToStop(t) && ![...words(t)].some((w) => secret.has(w)) && keepSafe(`${t}`, [t], companion.facts).options.length === 1;
  const changeOf = (v: unknown): Change[] | null => {
    const c = (v ?? {}) as Change;
    return KINDS.includes(String(c.kind)) ? [c] : null;
  };
  return rows((raw as { questions?: unknown } | null)?.questions).flatMap((q) => {
    const mode = COMPASS_MODES.find((m) => m === q.mood);
    const ask = short(q.ask, 120);
    if (!mode || !ask) return [];
    const choices = rows(q.answers).flatMap((a): Choice[] => {
      const label = short(a.label, 60);
      const add = changeOf(a.change);
      const say = short(a.say, 90);
      return label && add && !JSON.stringify(add).includes('$1') ? [{ label, add, ...(say ? { say } : {}) }] : [];
    });
    const add = changeOf(q.ownChange);
    const takesWords = !!add && JSON.stringify(add).includes('$1');
    const question: Question & { mode: CompassMode } = {
      id: newId(), mode, ask,
      ...(choices.length ? { choices: choices.slice(0, 4) } : {}),
      ...(takesWords ? { own: { hint: short(q.ownHint, 60) || 'In your own words', slot: '$1' as const, add } } : {}),
    };
    // Judged whole, answers and what they would write included.
    if (!fine(JSON.stringify([ask, choices, add]).replace(/[^\p{L}\p{N}'’ .,?]+/gu, ' '))) return [];
    return usable(question, sheet, todayIso, () => 0.5) ? [question] : [];
  });
}
/** Too ordinary to give anything away. */
const PLAIN = new Set('about after again also back been before being came does doing done down each even every from gets give going good have help here into just keep know last less like made make many more most much need never next only other over really some something such take than that their them then there these they thing things think this those time today told very want wants week well went were what when where which while will with would year years your name kind enemy skill ally value quest habit achievement journal title person picture'.split(' '));

/** Adds a new batch, keeping what has not been asked yet. */
export function withWriting(memory: CompassMemory, fresh: CompassMemory['written'], at: string): CompassMemory {
  const old = memory.written ?? [];
  // Old ones are kept a while only so they are not written again.
  const asked = old.filter((q) => memory.seen[q.id]).slice(-24);
  return { ...memory, written: [...asked, ...unasked(memory), ...(fresh ?? [])], writtenAt: at };
}
