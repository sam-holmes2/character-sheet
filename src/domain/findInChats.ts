import { privateName, type Emergency } from './emergency';

/** CS-164: naming, ordering and searching saved chats. All on the device; nothing is sent anywhere. */
interface Line {
  id: string;
  from: 'me' | 'ai';
  text: string;
  at: string;
  emergency?: Emergency;
}
interface Chat {
  id: string;
  source: 'app' | 'pasted';
  startedAt: string;
  messages: readonly Line[];
}

export interface Found {
  chatId: string;
  messageId: string;
  from: 'me' | 'ai';
  at: string;
  /** The words around the match, cut to fit a list. */
  text: string;
}

const TITLE = 44;
const AROUND = 40;
const MOST = 50;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text);
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase();

/** Help was shown in this chat, so the list must not repeat what was said: someone they fear may see it. */
export const keepsQuiet = (chat: Chat): boolean =>
  privateName(chat.messages.filter((m) => m.from === 'me').map((m) => m.text), { spotted: chat.messages.flatMap((m) => m.emergency ?? []) });

/** Their first words that say something, so "hi" does not name every chat. */
export function titleOf(chat: Chat): string {
  if (keepsQuiet(chat)) return 'Chat';
  const mine = chat.messages.filter((m) => m.from === 'me').map((m) => m.text.trim().replace(/\s+/g, ' ')).filter(Boolean);
  return cut(mine.find((t) => t.split(' ').length > 2) ?? mine[0] ?? chat.messages[0]?.text ?? 'New chat', TITLE);
}

const lastAt = (chat: Chat) => chat.messages[chat.messages.length - 1]?.at ?? chat.startedAt;

/** Chats that can be carried on, the latest used first. */
export const openChats = <T extends Chat>(chats: readonly T[]): T[] =>
  chats.filter((c) => c.source === 'app' && c.messages.length > 0).sort((a, b) => lastAt(b).localeCompare(lastAt(a)));

/** Messages holding every word typed, newest first. Accents, capitals and curly quotes make no difference. */
export function findInChats(chats: readonly Chat[], query: string): Found[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length || words.join('').length < 2) return [];
  return openChats(chats)
    .flatMap((c) => c.messages.filter((m) => { const t = plain(m.text); return words.every((w) => t.includes(w)); }).map((m) => ({ chatId: c.id, messageId: m.id, from: m.from, at: m.at, text: around(m.text, words) })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MOST);
}

function around(text: string, words: readonly string[]): string {
  const flat = text.replace(/\s+/g, ' ');
  const at = Math.max(0, Math.min(...words.map((w) => plain(flat).indexOf(w)).filter((i) => i >= 0)));
  const from = at > AROUND ? flat.indexOf(' ', at - AROUND) + 1 : 0;
  return `${from > 0 ? '…' : ''}${cut(flat.slice(from), AROUND * 3)}`;
}
