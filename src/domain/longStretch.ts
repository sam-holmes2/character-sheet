/**
 * CS-164: after a long stretch absorbed in something, the sheet asks the next day how it left them, since it can feel
 * good at the time and drain them later. Heard in code, so nothing is added to what the model is sent.
 */
import { timeToStop } from './emergency';
import { isSensitive, type KnownFact } from './recall';

export const HOW_IT_LEFT_YOU = ['Glad of it', 'Mixed', 'Drained'] as const;
const LONG_HOURS = 3;
/** Answered days later, it is about something else. */
const ANSWER_WITHIN = 3 * 86_400_000;
const NUMBERS: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, several: 4 };

const ABSORBED = /\b(lost track of (the )?time|hyper ?-?focus(ed|ing|s)?|(got|been|was|were|am|im) (\w+ )?(absorbed|engrossed|sucked) in(to)?|down (a|the|another) (\w+ )?rabbit ?hole|in the zone (all|for)|(all|whole|entire) (day|night|evening|afternoon|morning|weekend) (on|\w{3,}ing)|(?!be?ing)\w{3,}ing (all|the whole) (day|night|evening|afternoon|morning|weekend))\b/i;
const HOURS = /\b(been|was|were|spent|just did|did)\b[^.!?]{0,60}?\b(\d{1,2}|three|four|five|six|seven|eight|nine|ten|several)(\.\d)? ?(\+ ?)?(h|hrs?|hours?)\b/i;
/** Long, but nothing they chose to sink into, or not something that has happened. */
const NOT_ABSORBED = /\b(shift|at work|hospital|a ?(&|and) ?e|driv\w*|drove|flight|flying|train|travel\w*|queu\w*|wait\w*|sle(ep|pt)\w*|asleep|awake|nap\w*|in bed|meetings?|sick|ill|on hold|clean\w*|cough\w*|raining|snowing|ago|left|tomorrow|gonna|going to|will|might|want to|wanna|need to|should|if i|never|(did|do|was|have|has)(n['’]?t| not)|not|he|she|they|his|her|their)\b/i;

export function heardLongStretch(said: string): boolean {
  if (said.includes('?') || NOT_ABSORBED.test(said) || isSensitive(said) || timeToStop(said)) return false;
  const hours = HOURS.exec(said)?.[2]?.toLowerCase();
  return ABSORBED.test(said) || (!!hours && (NUMBERS[hours] ?? Number(hours)) >= LONG_HOURS);
}

/** The local day to ask on. Before five in the morning, the next day is the one they will wake up to. */
const nextDay = (now: Date): string => {
  const d = new Date(now);
  if (d.getHours() >= 5) d.setDate(d.getDate() + 1);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

/** Saves one to ask about, at most one for any day. */
export function noteLongStretch(facts: readonly KnownFact[], said: string, from: { at: string; chatId: string; newId: () => string }): KnownFact[] {
  const day = nextDay(new Date(from.at));
  if (!heardLongStretch(said) || facts.some((f) => f.stretch && f.day === day)) return [...facts];
  const words = said.replace(/\s+/g, ' ').trim();
  return [...facts, {
    id: from.newId(), at: from.at, chatId: from.chatId, said, kind: 'plan', day, stretch: true,
    text: `How a long stretch left them: “${words.length > 80 ? `${words.slice(0, 79)}…` : words}”`,
    ask: 'You had a long stretch yesterday. How did it leave you: glad of it, mixed, or drained?',
  }];
}

const waitingFor = (facts: readonly KnownFact[], now: string) =>
  facts.filter((f) => f.stretch && !f.left && !!f.askedAt && Date.parse(now) - Date.parse(f.askedAt) < ANSWER_WITHIN).at(-1);

/** One tap, saved with the note so the pattern can be seen there. Their own words are left to the chat. */
export function answerLongStretch(facts: readonly KnownFact[], said: string, now: string): KnownFact[] {
  const left = HOW_IT_LEFT_YOU.find((o) => o.toLowerCase() === said.trim().toLowerCase().replace(/[.!]+$/, ''));
  const which = left && waitingFor(facts, now);
  return facts.map((f) => (f !== which ? f : { ...f, left, settled: now, text: `${f.text}: ${left!.toLowerCase()}` }));
}

/** The taps to show, when what was just asked about includes a long stretch. */
export const tapsFor = (facts: readonly KnownFact[], asked: readonly string[], code: (f: KnownFact) => string): readonly string[] =>
  facts.some((f) => f.stretch && !f.left && asked.includes(code(f))) ? HOW_IT_LEFT_YOU : [];
