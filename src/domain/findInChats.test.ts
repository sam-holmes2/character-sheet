import { describe, expect, it } from 'vitest';
import { findInChats, keepsQuiet, openChats, titleOf } from './findInChats';

const chat = (id: string, day: string, texts: string[], source: 'app' | 'pasted' = 'app') => ({
  id, source, startedAt: `${day}T09:00:00.000Z`,
  messages: texts.map((text, i) => ({ id: `${id}${i}`, from: (i % 2 ? 'ai' : 'me') as 'me' | 'ai', text, at: `${day}T09:0${i}:00.000Z` })),
});
const chats = [
  chat('a', '2026-12-01', ['hi', 'Hello!', 'thinking about a café for the birthday do', 'Which one?']),
  chat('b', '2026-12-03', ['The band can’t agree on a name']),
  chat('c', '2026-12-04', []),
  chat('d', '2026-12-05', ['Pasted birthday notes'], 'pasted'),
];

describe('saved chats', () => {
  it('does not name a chat in their own words once help was shown', () => {
    const hurt = chat('e', '2026-12-06', ['my dad beats me', 'I’m sorry this is happening.']);
    expect([titleOf(hurt), keepsQuiet(hurt)]).toEqual(['Chat', true]);
    expect(hurt.messages[0].text).toBe('my dad beats me');
  });
  it('lists the ones that can be carried on, latest first, named by words that say something', () => {
    expect(openChats(chats).map((c) => [c.id, titleOf(c)])).toEqual([['b', 'The band can’t agree on a name'], ['a', 'thinking about a café for the birthday do']]);
    expect(titleOf(chat('e', '2026-12-05', ['word '.repeat(30)])).length).toBeLessThanOrEqual(45);
  });

  it('finds messages holding every word, however they were typed', () => {
    expect(findInChats(chats, 'BIRTHDAY cafe')).toMatchObject([{ chatId: 'a', messageId: 'a2', from: 'me' }]);
    expect(findInChats(chats, "can't agree")).toHaveLength(1);
    for (const none of ['', ' ', 'a', 'birthday band']) expect(findInChats(chats, none), none).toEqual([]);
  });

  it('shows the words around the match in a long message', () => {
    const [found] = findInChats([chat('l', '2026-12-05', [`${'before '.repeat(40)}the red kite ${'after '.repeat(40)}`])], 'kite');
    expect(found.text).toContain('the red kite');
    expect(found.text.length).toBeLessThan(130);
  });
});
