import { describe, expect, it } from 'vitest';
import { mergeChat, type LoggedChat } from './chatLog';

const chat = (...texts: string[]): LoggedChat => ({
  id: 'c1', source: 'app', startedAt: '2026-01-01T10:00:00.000Z',
  messages: texts.map((text, i) => ({ id: `m${i}`, from: 'me', text, at: `2026-01-01T10:0${i}:00.000Z` })),
});

describe('mergeChat', () => {
  it('adds new messages and never rewrites or drops a saved one', () => {
    const merged = mergeChat(chat('first', 'second'), chat('changed', 'second', 'third'));
    expect(merged.messages.map((m) => m.text)).toEqual(['first', 'second', 'third']);
    expect(mergeChat(merged, { ...chat(), startedAt: 'later' })).toEqual(merged);
  });
});
