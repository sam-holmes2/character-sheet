/**
 * CS-164: what changes when someone is struggling, whichever mode they picked. Decided here and not by the model, since
 * a quick one does not reliably drop a tough voice when told to. Wide on purpose: too gentle costs little.
 */
import { comesFirst, timeToStop } from './emergency';
import { isSensitive } from './recall';

interface Line { from: 'me' | 'ai'; text: string; at: string; emergency?: string; gentle?: boolean }

const LOVED = String.raw`(mum|mom|mam|mother|dad|father|nan|nana|nanna|gran|grandma|granny|grandad|grandpa|brother|sister|son|daughter|baby|husband|wife|partner|boyfriend|girlfriend|uncle|aunt|auntie|cousin|friend|mate|dog|cat|twin|niece|nephew)`;
/**
 * Only what can hardly mean anything else, for the reply being written now. The model's own `gentle` does the rest: a
 * longer list heard grief in "my son has gone to school" and still missed "we lost him last night".
 */
const UNMISTAKABLE = new RegExp(String.raw`\b(${[
  String.raw`${LOVED} (has |have |had |just |sadly )*(died|passed away|was killed)(?! (laughing|of (laughter|boredom|embarrassment|shame)|\w+ times|(on|in|at|to) (that|the|this|a) (\w+ )?(boss|level|game|dungeon|raid|fight|film|movie|show|book|series)))`,
  String.raw`(had|having) a miscarriage`, String.raw`lost (my|our|the) baby(?! (at|in the|on|teeth|weight|sock|blanket|monitor|photos?)\b)`,
  String.raw`no point in (anything|any of (it|this)|living)(?! (on|at|in|for)\b)`, String.raw`(cant|cannot) (cope|go on|carry on|do (this|it)) any ?more`,
  String.raw`i( really| just| fucking)* hate myself(?! (for (eating|not|forgetting|buying|missing)|in (photos|pictures|videos|this|that))\b)`, String.raw`(im|i am|i feel) (so |just |completely |totally )?worthless(?! (at|in|on|with)\b)`,
].join('|')})(?!\w)`, 'i');
/** Only when it is all they said: "theres no point now, shops are shut" is not despair. */
const ALL_THEY_SAID = /^(i (really |just )?(cant|cannot) cope|(theres|there is) (just |really )?no point)[.! ]*$/;
const flat = (t: string) => t.toLowerCase().replace(/['’‘`´]/g, '').replace(/\s+/g, ' ').trim();

/** Grief, self-hatred or despair, in words nobody could mistake. Tired and fed up are not: "stay tough, because you picked DPS". */
export const soundsDeep = (text: string): boolean => UNMISTAKABLE.test(flat(text)) || ALL_THEY_SAID.test(flat(text));

const DAY_MS = 24 * 3_600_000;
/** How long Support stays after grief or despair. Picking another mode ends it sooner. */
const GRIEF_MS = DAY_MS;
/** And after danger, when nothing ends it sooner. A judgement, not research, so it is on a card for the owner. */
const DANGER_MS = 3 * DAY_MS;
export interface Gentle { until: string; danger: boolean }
export interface HasGentle {
  /** They have been through something hard, so whichever they picked, it is Support for now. */
  gentle?: Gentle;
  /** When they picked a mode in the middle of that. What came before no longer counts, unless it was danger. */
  pickedAt?: string;
}
export const isGentle = (g: Gentle | undefined, at = ''): g is Gentle => !!g && Date.parse(g.until) > (Date.parse(at) || Date.now());

/** Whether to stay with the gentle voice, and until when, so "ok" and "thanks" do not bring the tough one back. */
export function gentleNow(messages: readonly Line[], { gentle, pickedAt }: HasGentle): Gentle | undefined {
  const now = Date.parse(messages.at(-1)?.at ?? '') || Date.now();
  const picked = Date.parse(pickedAt ?? '') || 0;
  let held = isGentle(gentle, new Date(now).toISOString()) ? gentle : undefined;
  for (const m of messages) {
    const at = Date.parse(m.at) || now;
    const danger = m.from === 'ai' ? !!m.emergency : comesFirst(m.text);
    // Just after they pick, the model may go on hearing the grief they told it about. Only their own new words count.
    const deep = m.from === 'ai' ? !!m.gentle && at > picked + (picked ? GRIEF_MS : 0) : at > picked && soundsDeep(m.text);
    const until = at + (danger ? DANGER_MS : deep ? GRIEF_MS : 0);
    if (until <= now || !(danger || deep)) continue;
    held = { until: new Date(Math.max(until, Date.parse(held?.until ?? '') || 0)).toISOString(), danger: danger || !!held?.danger };
  }
  return held;
}

const MEDICINE = /\b(tablets?|pills?|meds|medicines?|medication|dos(e|es|age)|painkillers?|paracetamol|ibuprofen|codeine|antidepressants?|insulin|inhaler|prescri\w+|drunk|drinking|wine|vodka|alcohol)\b/i;
const LATELY = 6;
/** Something in the last few messages means every word of a reply may matter, so nothing trims it. */
export const treadSoftly = (messages: readonly Line[]): boolean =>
  messages.slice(-LATELY * 2).some((m) => (m.from === 'ai' ? !!m.emergency || !!m.gentle : soundsDeep(m.text) || timeToStop(m.text) || isSensitive(m.text) || MEDICINE.test(m.text)));

const LOOKS_AFTER = /\b(safe|safely|hurt(ing)?|harm(ing)?|alone|on your own|with you|eat(en|ing)?|ate|food|water|drink(ing)?|drunk|sleep(ing)?|slept|breath\w*|pain|bleeding|tablets?|pills?|meds|medicine|medication|taken|dose|doctor|gp|die|dying|suicid\w*|kill\w*)\b/i;
/** The reply asks if they are all right in a way that has to reach them. */
export const checksOnThem = (reply: string): boolean => (reply.match(/[^.!?…]*\?/g) ?? []).some((q) => LOOKS_AFTER.test(q));

/** Narrower: it is asking whether they are in danger, so the whole reply is treated as urgent. */
export const asksIfSafe = (reply: string): boolean => (reply.match(/[^.!?…]*\?/g) ?? []).some((q) => /\b(are you (safe|on your own|alone)|(hurt|harm|kill)(ing)? yourself|end(ing)? your life|suicid\w*|(taken|had) (anything|any|too)|keep (water|anything|food) down)\b/i.test(q));

/** A warning, or a word to go to someone or somewhere safe. Said twice is right there. */
export const mustStay = (sentence: string): boolean =>
  /\b(never|don['’]?t|do not|stop|avoid|careful|until|before you (take|drive|drink)|instead of taking)\b/i.test(sentence)
  || /\b(tell|call|ring|phone|text|message|see|speak (to|with)|talk (to|with)|go to|stay (with|at)|be with|get to|ask|let)\b (?!me\b)(\w+ ){0,2}(someone|somebody|anyone|your|a|an|the|999|911|112|111|988|samaritans|mum|dad)\b/i.test(sentence);
