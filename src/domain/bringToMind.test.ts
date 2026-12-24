import { describe, expect, it } from 'vitest';
import { askMind, mindLine, readMind } from './bringToMind';
import { createBlankSheet } from './blankSheet';
import { buildTurn, NEW_COMPANION } from './companion';

const at = '2026-12-23T18:00:00.000Z';
const me = (text: string) => ({ from: 'me' as const, text, at });
const notes = ['Vegetarian since school', 'Gets seasick on boats'];

describe('what comes to mind', () => {
  it('is only asked for when there is something to go on', () => {
    expect(askMind([me('team day is on the ferry')], notes)).toContain('2. Gets seasick on boats');
    for (const not of ['lol', 'morning!', 'i want to end it all']) expect(askMind([me(not)], notes), not).toBeNull();
    expect(askMind([me('team day is on the ferry')], [])).toBeNull();
  });

  it('takes only a real note, and leaves the unlikely ones', () => {
    expect(readMind({ note: 2, why: 'x', sure: 9 }, notes)).toEqual({ text: notes[1], sure: 9 });
    for (const not of [{ note: 0, sure: 9 }, { note: 7, sure: 9 }, { note: 1, sure: 1 }, { note: '1', sure: 9 }, null]) expect(readMind(not, notes)).toBeNull();
    expect(mindLine({ text: notes[1], sure: 9 })).toContain('Show you remembered it');
    expect(mindLine({ text: notes[1], sure: 2 })).toContain('If it would be a stretch, leave it out');
  });

  it('never picks from tender things, and waits on a hard day', () => {
    const facts = [...notes, 'Their nan died in March'].map((text, i) => ({ id: `f${i}`, text, at: '2026-12-01T10:00:00.000Z', chatId: 'c', said: text }));
    const ordinary = (said: string) => buildTurn(createBlankSheet(), { ...NEW_COMPANION, facts }, '2026-12-23', [me(said)], '18:00').ordinary;
    expect(ordinary('team day is on the ferry')).toEqual(notes);
    expect(ordinary('what an awful day that was')).toEqual([]);
  });
});
