import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankSheet } from '../domain/blankSheet';
import { NEW_COMPANION, type Companion } from '../domain/companion';
import { answerChat, cutOff, message, type AnswerJob } from './answerChat';
import type { LoggedMessage } from './chatLog';

const saved = vi.hoisted(() => ({ messages: [] as LoggedMessage[] }));
const askGemini = vi.hoisted(() => vi.fn());
vi.mock('./gemini', () => ({ askGemini }));
vi.mock('./chatLog', () => ({ loadChat: async () => ({ messages: saved.messages }) }));

const carryOut = vi.hoisted(() => vi.fn());
const job = (history: LoggedMessage[]): AnswerJob => {
  let companion: Companion = NEW_COMPANION;
  return {
    key: 'k', chatId: 'c', history, todayIso: '2026-12-22', hardDay: false, sheet: createBlankSheet, companion: () => companion,
    saveReply: (_, reply) => void saved.messages.push(reply), saveCompanion: (next) => { companion = next; }, carryOut, messagingChanges: async () => false,
  };
};

afterEach(() => { saved.messages = []; askGemini.mockReset(); carryOut.mockReset(); });

describe('one answer for each message', () => {
  it('shares a reply still being written, and finds one that landed after the chat was closed', async () => {
    const mine = message('me', 'hello');
    saved.messages = [mine];
    askGemini.mockImplementation(() => new Promise((ok) => setTimeout(() => ok({ reply: 'Hi!' }), 5)));
    const [a, b] = await Promise.all([answerChat(job([mine])), answerChat(job([mine]))]);
    const later = await answerChat(job([mine]));
    expect([b.reply.id, later.reply.id]).toEqual([a.reply.id, a.reply.id]);
    expect(askGemini).toHaveBeenCalledTimes(1);
    expect(saved.messages).toHaveLength(2);
    expect(carryOut).toHaveBeenCalledTimes(1);
  });

  it('never says something was added when nothing was, and passes on what they asked about messages', async () => {
    const mine = message('me', 'message me less');
    saved.messages = [mine];
    askGemini.mockResolvedValue({ reply: 'Done, I have added that to your sheet. How was the walk?', messaging: 'less', changes: [] });
    const { reply } = await answerChat(job([mine]));
    expect(reply.text).not.toContain('added that to your sheet');
    expect(reply.text).toContain('How was the walk?');
    expect(carryOut.mock.calls[0][2]).toMatchObject({ reminders: [], addNow: false, messaging: { change: 'less' } });
  });

  it('finishes a cut-off answer by itself only when online and within a few hours', () => {
    const mine = message('me', 'hello');
    const at = Date.parse(mine.at);
    expect(cutOff([message('ai', 'hi'), mine], at + 60_000, true)).toBe(true);
    expect(cutOff([mine], at + 60_000, false)).toBe(false);
    expect(cutOff([mine], at + 4 * 3_600_000, true)).toBe(false);
    expect(cutOff([mine, message('ai', 'hi')], at + 60_000, true)).toBe(false);
    expect(cutOff([], at, true)).toBe(false);
  });

  it('writes a recap when one is due, and requires it of the model only then', async () => {
    const facts = ['Likes tea', 'Plays bass', 'Has a cat'].map((text, i) => ({ id: `f${i}`, text, at: '2026-12-20T10:00:00.000Z', chatId: 'c', said: text }));
    const first = { ...job([message('me', 'morning')]) };
    let known: Companion = { ...NEW_COMPANION, facts };
    first.companion = () => known;
    first.saveCompanion = (next) => { known = next; };
    askGemini.mockResolvedValue({ reply: 'Morning!', recap: 'You like tea and play bass. Is that right?' });
    const { reply } = await answerChat(first);
    expect(known.recap).toEqual({ text: 'You like tea and play bass. Is that right?', at: reply.at });
    await answerChat({ ...first, history: [message('me', 'back')] });
    expect(askGemini.mock.calls.map((c) => c[3].required.includes('recap'))).toEqual([true, false]);
    expect(known.recap?.at).toBe(reply.at);
  });

  it('keeps what it says about its personality beside a waiting card, only when that reply changed it', async () => {
    const changes = [{ kind: 'quest', title: 'Walk by the canal' }];
    const answer = async (said: string, raw: object, companion: Companion = NEW_COMPANION) => {
      const mine = message('me', said);
      saved.messages = [mine];
      askGemini.mockResolvedValue({ changes, ...raw });
      const { reply, styleBefore } = await answerChat({ ...job([mine]), companion: () => companion });
      expect(reply.offered).toHaveLength(1);
      return [reply.text, !!styleBefore];
    };
    const talk = "Got it, I've changed how I talk. Fancy the walk?";
    expect(await answer('be more playful with me. might walk later', { reply: talk, style: 'be more playful with me' })).toEqual([talk, true]);
    expect(await answer('use shorter replies. might walk later', { reply: 'Done, shorter replies from now on.', style: 'use shorter replies' })).toEqual(['Done, shorter replies from now on.', true]);
    expect(await answer('might walk later', { reply: talk, style: '' })).toEqual(['Fancy the walk?', false]);
    // An older saved depth becoming a line of its own is not something this reply changed.
    expect((await answer('might walk later', { reply: talk, style: '' }, { ...NEW_COMPANION, style: 'Be kind', depth: 'deep' }))[0]).toBe('Fancy the walk?');
  });

  it('says it will message them less only where that changes something', async () => {
    for (const changes of [true, false]) {
      const mine = message('me', 'message me less. might walk later');
      saved.messages = [mine];
      askGemini.mockResolvedValue({ reply: "Done, I'll message you less. Fancy the walk?", messaging: 'less', changes: [{ kind: 'quest', title: 'Walk by the canal' }] });
      const { reply } = await answerChat({ ...job([mine]), messagingChanges: async ({ messaging }) => changes && messaging.change === 'less' });
      expect(reply.text).toBe(changes ? "Done, I'll message you less. Fancy the walk?" : 'Fancy the walk?');
    }
  });

  it('never changes when it messages them without saying so', async () => {
    const mine = message('me', 'talk to me less');
    saved.messages = [mine];
    askGemini.mockResolvedValue({ reply: 'Got it.', messaging: 'less', changes: [] });
    const { reply } = await answerChat({ ...job([mine]), messagingChanges: async ({ messaging }) => messaging.change === 'less' });
    expect(reply.text).toBe('Got it. I have changed when I message you.');
  });

  it('saves nothing when it fails, and can be tried again', async () => {
    const mine = message('me', 'hello');
    saved.messages = [mine];
    askGemini.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ reply: 'Hi!' });
    await expect(answerChat(job([mine]))).rejects.toThrow('offline');
    expect(saved.messages).toHaveLength(1);
    expect((await answerChat(job([mine]))).reply.text).toBe('Hi!');
  });
});
