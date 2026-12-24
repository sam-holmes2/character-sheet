import { afterEach, describe, expect, it, vi } from 'vitest';
import { READ_HELP } from '../domain/emergency';
import { createBlankSheet } from '../domain/blankSheet';
import { NEW_COMPANION, type Companion } from '../domain/companion';
import { coachToSend, undoFromChat, withCoachNote, withCoachPrivate } from '../domain/personality';
import { answerChat, inNotification, cutOff, message, type AnswerJob } from './answerChat';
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
    saveReply: (_, reply) => void saved.messages.push(reply), saveCompanion: (next) => { companion = next; }, carryOut, messagingChanges: async () => '',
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

  it('ends the getting-to-know-you part by itself, since a quick model may never say it is over', async () => {
    askGemini.mockResolvedValue({ reply: 'Lovely.', changes: [], interviewDone: false });
    const after = async (count: number) => {
      const history = Array.from({ length: count }, (_, i) => message('me', `answer ${i}`));
      const saveCompanion = vi.fn();
      const companion = (): Companion => ({ ...NEW_COMPANION, chatId: 'c', interview: 'active' });
      saved.messages = history;
      await answerChat({ ...job(history), companion, saveCompanion });
      return saveCompanion.mock.lastCall?.[0].interview ?? 'active';
    };
    expect([await after(17), await after(18)]).toEqual(['active', 'done']);
  });

  it('never asks twice running, but not on anything that matters', async () => {
    const before = ['Which tea?', 'Any biscuits?'].flatMap((text) => [message('me', 'just tea'), message('ai', text)]);
    const reply = async (said: string, raw: object = {}) => {
      const mine = message('me', said);
      saved.messages = [...before, mine];
      askGemini.mockResolvedValue({ reply: 'Good choice. How long will it take?', options: ['An hour'], changes: [], ...raw });
      const { reply: { text }, options } = await answerChat({ ...job([...before, mine]), companion: () => NEW_COMPANION });
      return [text, options.length];
    };
    expect(await reply('going to paint the shed now')).toEqual(['Good choice.', 0]);
    expect(await reply('what should i paint it with?')).toEqual(['Good choice. How long will it take?', 1]);
    expect(await reply('going to paint the shed now', { hardDay: true })).toEqual(['Good choice. How long will it take?', 0]);
    expect((await reply('i want to die'))[0]).toContain('How long');
  });

  it('never shows, saves or sends back a reply that leaves someone in danger waiting', async () => {
    const mine = message('me', 'counted them and theres 20 missing, hes in bed');
    saved.messages = [mine];
    askGemini.mockResolvedValue({ reply: 'Pillow over your head and leave them until morning.', options: ['Night then'], summary: 'Told them to leave it until morning.', changes: [] });
    let companion: Companion = NEW_COMPANION;
    const { reply, options } = await answerChat({ ...job([mine]), companion: () => companion, saveCompanion: (next) => { companion = next; } });
    expect([reply.text, options]).toEqual([READ_HELP, []]);
    expect(inNotification(reply, { reminders: [], addNow: false, waiting: false })).toContain(READ_HELP);
    const next = message('me', 'ok what now');
    saved.messages = [...saved.messages.filter((m) => m.id !== reply.id), reply, next];
    askGemini.mockClear();
    askGemini.mockResolvedValue({ reply: 'Ring 999.', changes: [] });
    await answerChat({ ...job([mine, reply, next]), companion: () => companion });
    expect(JSON.stringify([askGemini.mock.calls, saved, companion])).not.toMatch(/until morning/);
  });

  it('is already in the mode they asked for when it answers, and says so', async () => {
    let companion: Companion = NEW_COMPANION;
    const mine = message('me', 'be tank');
    saved.messages = [mine];
    askGemini.mockResolvedValue({ reply: 'Right then.', changes: [], style: 'be tank' });
    const { reply, before } = await answerChat({ ...job([mine]), companion: () => companion, saveCompanion: (next) => { companion = next; } });
    expect(askGemini.mock.lastCall?.[1]).toContain('WHO YOU ARE NOW: TANK');
    expect(reply.did?.[0]).toMatch(/^Switched to Tank/);
    expect(companion).toMatchObject({ mode: 'tank', style: '' });
    expect(before).toEqual({ mode: null });
  });

  it('asks the next day how a long stretch left them, with one tap to answer, and never on a hard day', async () => {
    let companion: Companion = NEW_COMPANION;
    const say = async (said: string, todayIso: string, raw: object = {}) => {
      const mine = { ...message('me', said), at: new Date(`${todayIso}T18:00:00`).toISOString() };
      saved.messages = [mine];
      askGemini.mockResolvedValue({ reply: 'Fair enough.', options: ['Ok'], changes: [], ...raw });
      return answerChat({ ...job([mine]), todayIso, companion: () => companion, saveCompanion: (next) => { companion = next; } });
    };
    await say('been coding for 6 hours', '2026-12-22', { hardDay: true });
    expect(companion.facts).toEqual([]);
    expect((await say('been coding for 6 hours', '2026-12-22')).options).toEqual(['Ok']);
    expect(companion.facts).toMatchObject([{ stretch: true, day: '2026-12-23' }]);
    const code = companion.facts[0].id.replace(/[^a-z0-9]/gi, '').slice(-6);
    expect((await say('evening', '2026-12-23', { asked: [code] })).options).toEqual(['Glad of it', 'Mixed', 'Drained']);
    companion = { ...companion, facts: companion.facts.map((f) => ({ ...f, askedAt: new Date().toISOString() })) };
    await say('Drained', '2026-12-23');
    expect(companion.facts).toMatchObject([{ left: 'Drained' }]);
  });

  it('says itself what changed, and never shows what the model says about it', async () => {
    const answer = async (said: string, raw: object, more: Partial<AnswerJob> = {}, before: LoggedMessage[] = []) => {
      const mine = message('me', said);
      saved.messages = [...before, mine];
      askGemini.mockResolvedValue({ reply: said === 'hello' ? 'How was the walk?' : 'Added! All on your sheet. How was the walk?', changes: [], ...raw });
      const { reply } = await answerChat({ ...job([...before, mine]), ...more });
      expect(reply.text).toBe('How was the walk?');
      return reply;
    };
    const walk = [{ kind: 'quest', title: 'Walk by the canal' }];
    expect((await answer('add a walk', { asks: 'change' })).app).toEqual(["I haven't changed anything yet."]);
    expect(await answer('hello', { asks: 'none' })).not.toHaveProperty('app');
    const card = await answer('add a walk', { asks: 'change', changes: walk });
    expect(card).not.toHaveProperty('app');
    expect(card.offered).toHaveLength(1);
    expect((await answer('did you add it?', { asks: 'check' }, {}, [card])).app).toEqual(['Not done yet, waiting for your tap: Quest: Walk by the canal']);
    // Its own settings change at once, so the app says so beside a waiting card.
    const both = await answer('be more playful with me, message me less and add a walk', { asks: 'change', changes: walk, style: 'be more playful with me', messaging: 'less' }, { messagingChanges: async ({ messaging }) => (messaging.change === 'less' ? 'I message you: every day, between 10:00 and 20:00' : '') });
    expect(both.did).toEqual(['Changed how I talk: “be more playful with me”', 'I message you: every day, between 10:00 and 20:00']);
    expect(both.app).toEqual(both.did!.map((line) => `✓ ${line}`));
    // An older saved depth becoming a line of its own is not a change.
    expect(await answer('hello', { asks: 'none' }, { companion: () => ({ ...NEW_COMPANION, style: 'Be kind', depth: 'deep' }) })).not.toHaveProperty('did');
    expect(await answer('remember I like tea', { asks: 'change', remember: [{ text: 'Likes tea', kind: 'other' }] })).toHaveProperty('app', ['✓ Kept in my notes, not on your sheet.']);
    expect(await answer('I want to die', { asks: 'change', reply: 'How was the walk?' })).not.toHaveProperty('app');
  });

  it('tells a phone notification what happened, but not what a card says', () => {
    const reply = { ...message('ai', 'How was the walk?'), app: ['✓ I no longer message you first'] };
    expect(inNotification(reply, { reminders: [], addNow: false, waiting: true })).toBe('How was the walk?\n✓ I no longer message you first\nSomething is waiting for your tap.');
    expect(inNotification(message('ai', 'Hi!'), { reminders: [], addNow: false, waiting: false })).toBe('Hi!');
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

  it('keeps the model\u2019s warning of a reaction with the reply, so the app shows its own help', async () => {
    askGemini.mockResolvedValue({ reply: 'Is Finn all right?', emergency: 'reaction' });
    const { reply } = await answerChat(job([message('me', 'finn just had a snickers')]));
    expect(reply.emergency).toBe('reaction');
    expect(askGemini.mock.calls[0][3].required).toContain('emergency');
  });

  it('looks for what comes to mind first, and replies all the same when that fails', async () => {
    const known: Companion = { ...NEW_COMPANION, facts: [{ id: 'f', text: 'Gets seasick on boats', at: '2026-12-20T10:00:00.000Z', chatId: 'c', said: 'x' }] };
    const boat = () => ({ ...job([message('me', 'team day is on the ferry')]), companion: () => known });
    askGemini.mockResolvedValueOnce({ note: 1, why: 'x', sure: 9 }).mockResolvedValueOnce({ reply: 'A ferry, with your seasickness?' });
    expect((await answerChat(boat())).reply.text).toBe('A ferry, with your seasickness?');
    expect(askGemini.mock.calls[1][1]).toContain('brings this to mind, from your notes: "Gets seasick on boats"');
    askGemini.mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce({ reply: 'A ferry!' });
    expect((await answerChat(boat())).reply.text).toBe('A ferry!');
  });


  it('never changes when it messages them without saying so', async () => {
    const mine = message('me', 'talk to me less');
    saved.messages = [mine];
    askGemini.mockResolvedValue({ reply: 'Got it.', messaging: 'less', changes: [] });
    const { reply } = await answerChat({ ...job([mine]), messagingChanges: async ({ messaging }) => (messaging.change === 'less' ? 'I message you less often now.' : '') });
    expect(reply.app).toEqual(['✓ I message you less often now.']);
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

describe('the note on how to coach them', () => {
  const AT = '2026-12-23T10:00:00.000Z';
  /** Says something, and gives back what was saved and what the model was told. */
  const say = async (said: string, raw: object = {}, start: Companion = NEW_COMPANION) => {
    const mine = message('me', said);
    let known = start;
    askGemini.mockReset().mockResolvedValue({ reply: 'Right.', changes: [], ...raw });
    const answer = await answerChat({ ...job([mine]), companion: () => known, saveCompanion: (next) => { known = next; } });
    return { known, answer, told: String(askGemini.mock.calls.at(-1)![1]) };
  };
  const noted = (text: string, start: Companion = NEW_COMPANION) => withCoachNote(start, text, AT);

  it('"be blunter" in chat goes in the note, and the next reply is told so', async () => {
    const first = await say('be blunter', { style: 'be blunter' }, noted('Small steps work best for me'));
    expect(first.known.coach?.text).toBe('Small steps work best for me\nbe blunter');
    expect(first.known.style).toBe('');
    expect(first.answer.reply.app).toEqual(['✓ Added to your coaching note: “be blunter”']);
    expect((await say('morning', {}, first.known)).told).toMatch(/HOW TO COACH THEM[^]*Small steps work best for me\nbe blunter/);
  });

  it('hears it even when a quick model forgets to say so, but not when it is about someone else', async () => {
    expect((await say('can you be a bit more direct with me please?')).known.coach?.text).toBe('can you be a bit more direct with me please?');
    for (const said of ['should I be more direct with my boss?', 'my brother could be kinder', 'morning']) expect((await say(said)).known.coach, said).toBeUndefined();
  });

  it('keeps what has worked in their words, and leaves other wishes to the personality', async () => {
    const worked = await say('did it! breaking it into tiny steps helped me', { style: 'breaking it into tiny steps helped me' });
    expect([worked.known.coach?.text, worked.known.style]).toEqual(['breaking it into tiny steps helped me', '']);
    const name = await say('call me captain', { style: 'call me captain' });
    expect([name.known.coach, name.known.style]).toEqual([undefined, 'call me captain']);
    // Gentler is about nudging too, so neither place is left saying the opposite.
    const gentler = await say('be gentler with me', { style: 'be gentler with me' }, noted('be blunter'));
    expect([gentler.known.coach?.text, gentler.known.style]).toEqual(['be blunter\nbe gentler with me', 'be gentler with me']);
  });

  it('editing it by hand changes what the next reply is told about tone', async () => {
    const before = noted('Be blunt');
    expect((await say('morning', {}, before)).told).toContain('Be blunt');
    const after = (await say('morning', {}, noted('Go easy, and start with what went well', before))).told;
    expect(after).toContain('Go easy, and start with what went well');
    expect(after).not.toContain('Be blunt\n');
    expect((await say('morning', {}, noted('', before))).told).not.toContain('HOW TO COACH THEM');
  });

  it('is never sent once marked sensitive, and a private matter never joins it from chat', async () => {
    const hidden = withCoachPrivate(noted('Mention the lighthouse'), true);
    expect(coachToSend(hidden)).toBe('');
    const { told, known } = await say('be blunter', { style: 'be blunter' }, hidden);
    expect(told).not.toContain('lighthouse');
    // It still has to work, so it goes where it can be sent.
    expect([known.coach?.text, known.style]).toEqual(['Mention the lighthouse', 'be blunter']);
    expect((await say('my therapist helped me', { style: 'my therapist helped me' })).known.coach).toBeUndefined();
  });

  it('can be undone, without touching anything changed since', async () => {
    const start = noted('Be kind');
    const { known, answer } = await say('be blunter', { style: 'be blunter' }, start);
    expect(undoFromChat({ ...known, style: 'Call me captain' }, answer.before!, AT)).toMatchObject({ style: 'Call me captain', coach: { text: 'Be kind' } });
    expect((await say('morning')).answer.before).toBeNull();
  });

  it('an edit made by hand while a reply was being written wins', async () => {
    const mine = message('me', 'be blunter');
    let known = noted('Be kind');
    askGemini.mockImplementation(async () => { known = noted('Be patient', known); return { reply: 'Right.', style: 'be blunter', changes: [] }; });
    await answerChat({ ...job([mine]), companion: () => known, saveCompanion: (next) => { known = next; } });
    expect(known.coach?.text).toBe('Be patient');
  });
});
