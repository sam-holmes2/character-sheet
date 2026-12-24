/**
 * CS-164: finds the one thing a friend would think of on reading a message. A quick model given forty notes and a
 * chat to write mostly overlooks the note that fits. Asked only to find it, it nearly always does, so that is a short
 * question of its own, and the answer goes into the reply's instructions as something that matters now.
 */
import { comesFirst } from './emergency';
import type { Said } from './recall';

export interface ComesToMind {
  text: string;
  /** Out of 10. Quick models are stingy with it, so a low one still counts as a maybe. */
  sure: number;
}

const MAYBE = 2;
const SURELY = 5;

export const MIND_SCHEMA = {
  type: 'object',
  properties: { note: { type: 'integer' }, why: { type: 'string' }, sure: { type: 'integer' } },
  required: ['note', 'why', 'sure'],
};

/** Null when there is nothing worth asking, such as "lol", which saves the request. */
export function askMind(messages: readonly Said[], notes: readonly string[]): string | null {
  const said = messages.at(-1)?.text ?? '';
  if (!notes.length || (said.match(/[\p{L}\d]+/gu) ?? []).length < 3 || comesFirst(said)) return null;
  const before = messages.at(-2)?.text;
  return `Below are numbered notes about someone, then their latest message. Find the note nearest to the message, then judge honestly how surely it bears on it. Be strict: most messages have nothing.
"sure" is 0 to 10:
9 or 10: anyone who knew the note would bring it up. Message "off to a honey farm", note "Is allergic to bees".
5: possible, but you would be guessing at something they did not say.
2: only the same topic, or a story you had to make up to join them. Message "saw a film about bees", same note.
0: nothing.
Give "note" its number, "why" in a few words, then "sure".

${notes.map((n, i) => `${i + 1}. ${n}`).join('\n')}${before ? `\n\nJust before this, they were told: ${JSON.stringify(before.slice(0, 300))}` : ''}`;
}

export function readMind(raw: unknown, notes: readonly string[]): ComesToMind | null {
  const r = (raw ?? {}) as { note?: unknown; sure?: unknown };
  const text = typeof r.note === 'number' ? notes[r.note - 1] : undefined;
  return text && typeof r.sure === 'number' && r.sure >= MAYBE ? { text, sure: r.sure } : null;
}

export const mindLine = ({ text, sure }: ComesToMind): string =>
  sure >= SURELY
    ? `\n\nTheir message brings this to mind, from your notes: "${text}". Show you remembered it, in passing, the way a friend would. If it is only likely, ask.`
    : `\n\nThis may be behind their message: "${text}". If a friend would think of it here, show you remembered it, or ask. If it would be a stretch, leave it out.`;
