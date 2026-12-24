/**
 * CS-164: Chat for someone with no AI key. The replies are written here in advance, so they never pretend to have
 * understood: they say the words are kept, turn plain requests into something to tap, and show how to get real answers.
 * Urgent messages never reach this. helpFirst answers those before it.
 */
import { readOffers } from './chatChanges';
import { freshLine } from './offerLimit';
import type { SheetOperation, SheetV2 } from './types';

export const NO_KEY = {
  status: 'I keep your words on this device and can add things to your sheet.',
  empty: 'Write whatever is on your mind. I can’t chat back without a free Google key, but I keep every word. To add something, try “add a quest to ring the bank tomorrow”.',
  hint: 'What’s on your mind?',
  ready: 'Here it is. Tap to add it.',
  readyMany: 'Here they are. Tap to add them.',
  change: 'Here it is. Tap to change it.',
  setUp: 'Set up chat',
} as const;

const POLITE = /^(?:(?:hey|hi|ok|okay|please|pls|just|also)[, ]+|(?:can|could|will|would) (?:you|u) (?:please |pls |just )?|i(?:['’]d like| want| need) (?:you )?to (?=(?:add|put)\b))+/i;
const KINDS: Record<string, string> = { ally: 'ally', friend: 'ally', skill: 'skill', enemy: 'enemy', boss: 'enemy', achievement: 'achievement', value: 'value', need: 'need' };

/** The request itself, without the "can you" in front, the "please" behind or the full stop. */
const tidy = (said: string): string => said.trim().replace(POLITE, '').replace(/[.!?]+$/, '').replace(/,? (?:please|pls|plz|thanks|thank you|thx)$/i, '');
/** The words between "remind me" and "to" when they are only about when. */
export const WHEN = /^(?:(?:today|tonight|tomorrow|tmrw?|tmw|morning|afternoon|evening|night|at|on|by|in|the|of|next|this|every|each|other|and|days?|weeks?|months?|noon|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|\d{4}-\d{2}-\d{2}|\d{1,2}(?:[:.]\d{2})? ?(?:am|pm|st|nd|rd|th)?),?(?: |$))+$/i;

/** "Ring gp, buy milk and post parcel" is three things. On separate lines, each line is one. */
function each(list: string): string[] {
  const parts = list.split(/\n/.test(list) ? /\n/ : /,/).map((p) => p.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim());
  const last = /\n/.test(list) ? null : /^(?:and )?(.+?) and (.+)$/i.exec(parts[parts.length - 1]);
  return (last ? [...parts.slice(0, -1), last[1], last[2]] : parts).map((p) => p.replace(/^and /i, '')).filter(Boolean);
}

/** "Add a quest to ring the bank tomorrow", in the words the sheet's own command reader knows. */
export function plainRequest(said: string): string {
  const t = tidy(said);
  const many = /^(?:add|put|make|create|new) (?:me )?(?:these |some |my )?(?:new )?(?:quests|tasks|todos|to-dos)(?:\s*:\s*|\s*\n\s*)([^]+)$/i.exec(t);
  if (many) return each(many[1]).map((q) => `add quest ${q}`).join('\n');
  if (WHEN.test(/^remind me (.+?) to ./i.exec(t)?.[1] ?? '')) return t;
  const quest = /^(?:add|put|make|create|new) (?:me )?(?:an? |the |another )?(?:new )?(?:quest|task|todo|to-do|reminder)(?: called| named| for me)?(?: to| for|:)? (.+)$/i.exec(t)
    ?? /^(?:add|put) (.+?) (?:as (?:an? )?(?:new )?(?:quest|task|todo)|(?:to|on|in) (?:my |the )?(?:quests?|(?:to[- ]?do )?list|tasks?))$/i.exec(t)
    ?? /^(?:to-?do(?! list\b)(?::\s*| )|(?:to do|quest|task):\s*)(.+)$/i.exec(t);
  return quest ? `add quest ${quest[1]}` : said.trim();
}

/** "Add Odell as an ally", "put chess in my skills". Everything it makes waits for a tap. */
export function plainAdds(said: string, sheet: SheetV2, todayIso: string): SheetOperation[] {
  const t = tidy(said);
  const m = /^(?:add|put) (.{1,80}?) (?:as (?:an? )?(?:new )?|(?:to|on|in) (?:my )?)(all(?:y|ies)|friends?|skills?|enem(?:y|ies)|boss(?:es)?|achievements?|values?|needs?)$/i.exec(t);
  // "Add a skill called chess", "new skill chess". "My new boss is awful" and "add value to my day" name nothing.
  const first = m ? null
    : /^(?:add|new|create|make) (?:me )?(?:an? |my )?(?:new )?(ally|friend|skill|enemy|boss|achievement|value|need)(?: called | named |: ?)(.{1,80})$/i.exec(t)
      ?? /^(?:(?:add|create) (?:an? |my )?(?:new )?(ally|friend|skill|enemy|boss|achievement|value|need)|new (ally|skill|enemy)) (?!(?:to|for|that|in|of|on|at|about|with|from|and|is|was|who|which)\b)(.{1,80})$/i.exec(t)?.filter((x) => x !== undefined);
  const [name, kindSaid] = m ? [m[1], m[2]] : [first?.[2], first?.[1]];
  if (!name || !kindSaid) return [];
  const word = kindSaid.toLowerCase().replace(/ies$/, 'y').replace(/^boss(?:es)?$/, 'boss').replace(/(?<!s)s$/, '');
  const kind = KINDS[word];
  return kind ? readOffers([{ kind, name, ...(kind === 'enemy' ? { custom: true } : {}) }], sheet, todayIso) : [];
}

/** Each suits any message, whatever its mood, and none pretends to have understood it. */
const KEPT = [
  'I’ve kept that here, just for you.',
  'Your words are safe in here. Add to them whenever you like.',
  'That’s written down now, so you don’t have to hold on to it.',
  'Kept. Take all the space you need.',
] as const;
const NOT_KEPT = [
  'I couldn’t save that, so copy anything you want to keep.',
  'That one isn’t saved either. Copy it somewhere safe if it matters.',
] as const;
const STEPS = 'I can’t chat back yet. To set that up:\n1. Tap Set up chat, just below.\n2. Get a free key from Google there, or use a paid or shared one.\n3. Paste it in, and I’ll answer you properly.';
const SHORT_STEPS = 'Want an answer? Tap Set up chat, just below.';

/** A question about the app itself, which can be answered honestly without understanding anything else. "Help" alone may be about their day, so it is left out. */
const ASKS_WHAT = /^(?:so |ok(?:ay)? |hey |hi )*(?:what (?:can|do) (?:you|u|this|it)(?: actually| even)? do(?: for me)?|what (?:is|are) (?:this|you)(?: app)?(?: for)?|how (?:does (?:this|it)|do (?:you|i use this))(?: app)?(?: work)?)[?!. ]*$/i;
const WHAT = 'Without a key I can add things to your sheet. Try one of these:\n“Add a quest to ring the bank tomorrow”\n“Remind me to stretch every day at 9am”\n“Add a skill called chess”';

/** The answer to "what can you do", or null when they said something else. */
export const whatICanDo = (said: string, before: readonly string[] = []): string | null => (ASKS_WHAT.test(said.trim())
  ? [WHAT, before.some((b) => b.includes(STEPS)) ? 'To talk with me too, tap Set up chat, just below.' : STEPS].join('\n\n') : null);

/**
 * By design: general replies, never one written for each topic, each ending with how to set chat
 * up. The steps are spelt out once in a chat and are one line after that, so they help without wearing people out.
 * Real people to talk to are named under the chat all the time, so no reply has to guess who needs them.
 */
export function noKeyReply(kept: boolean, before: readonly string[] = []): string {
  const told = (words: string) => before.some((b) => b.includes(words));
  const line = freshLine(kept ? KEPT : NOT_KEPT, before.map((text) => ({ text })));
  return [line, told(STEPS) ? SHORT_STEPS : STEPS].join('\n\n');
}
