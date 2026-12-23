import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { buildTurn, NEW_COMPANION, readSheetReply } from './companion';
import { addFacts, holdBackSensitive, keepSummary, noteAsked, openThreads, recapNotes, safeRecap, settleThreads, stretchesOf, summariesAfterEdit, whatToSend, type ChatSummary, type KnownFact } from './recall';

const DAY = '2026-12-22';
const daysAgo = (n: number) => new Date(Date.parse(DAY) - n * 86_400_000).toISOString();
const fact = (text: string, ago: number, more: Partial<KnownFact> = {}): KnownFact => ({ id: text, text, at: daysAgo(ago), chatId: 'old', said: text, ...more });
const me = (text: string) => ({ from: 'me' as const, text, at: `${DAY}T12:00:00.000Z` });

/** Made-up Moss: six details planted months back, one of them from before facts had kinds, under 150 ordinary ones. */
const PLANTED = [
  fact('Their sister Ana is a nurse in Leeds', 200),
  fact('Ana is allergic to walnuts', 190),
  fact('Their grandad died in spring', 185),
  fact('Plays the bass in a band called Low Tide', 180),
  fact('The boiler is noisy and the landlord ignores it', 170),
  fact('Does not want to be asked about the driving test', 160, { kind: 'avoid' }),
];
const THINGS = ['soup', 'cycling', 'jigsaws', 'tea', 'ferns', 'crosswords', 'podcasts', 'swimming', 'baking', 'chess'];
const PLACES = ['at the market', 'on the bus', 'by the canal', 'in the shed', 'near the library', 'over breakfast', 'after lunch', 'on the balcony', 'in the rain', 'before bed', 'at the park', 'on the stairs', 'in the bath', 'by the window', 'at the cafe'];
const ORDINARY = PLACES.flatMap((p, i) => THINGS.map((t, j) => fact(`Had a nice moment with ${t} ${p} and said it was worth doing again`, 150 - (i * 10 + j))));
const MONTHS = [...PLANTED, ...ORDINARY];
const notesFor = (text: string, facts = MONTHS) => whatToSend({ facts, messages: [me(text)], todayIso: DAY, nowTime: '18:00' }).notes;
const shown = (notes: string) => notes.split('YOU ALSO HAVE NOTES')[0];

describe('what goes with each message', () => {
  it('sends everything while it fits, so nobody with a few dozen notes loses any', () => {
    const few = MONTHS.slice(0, 45);
    const notes = notesFor('hello', few);
    for (const f of few) expect(notes).toContain(f.text);
    expect(notes).not.toContain('NOT SHOWN HERE');
  });

  it('finds an old detail when it comes up, by name, by who someone is, or a turn later', () => {
    expect(shown(notesFor('what should I cook for my sister?'))).toContain('Ana is allergic to walnuts');
    expect(shown(notesFor('Ana is visiting'))).toContain('nurse in Leeds');
    expect(shown(notesFor('band practice was rubbish'))).toContain('Low Tide');
    const later = whatToSend({ facts: MONTHS, messages: [me('the landlord rang'), { ...me('Oh? What did they say?'), from: 'ai' }, me('nothing useful')], todayIso: DAY, nowTime: '18:00' }).notes;
    expect(shown(later)).toContain('boiler is noisy');
  });

  it('always sends losses and things to avoid, even from notes saved before they were sorted', () => {
    const care = notesFor('hiya').split('HANDLE WITH CARE')[1];
    expect(care).toContain('grandad died');
    expect(care).toContain('driving test');
  });

  it('names what it left out, stays small, and changes nothing that is saved', () => {
    const before = JSON.stringify(MONTHS);
    const notes = notesFor('hiya');
    expect(notes).toMatch(/NOT SHOWN HERE, mentioning: .*Ana/);
    expect(notes.length).toBeLessThan(5_500);
    expect(JSON.stringify(MONTHS)).toBe(before);
  });

  it('asks how something went the same day, once it is over, and lets it go after that', () => {
    const plan = (id: string, day: string, time?: string) => fact(`Pub quiz ${id}`, 1, { id: `fact-${id}`, kind: 'plan', day, ...(time ? { time } : {}) });
    const at = (f: KnownFact, nowTime: string, today = DAY) => {
      const { due, ahead } = openThreads([f], today, nowTime);
      return due.length ? 'ask' : ahead.length ? 'wait' : 'leave';
    };
    const timed = plan('timed1', DAY, '14:00');
    expect([at(timed, '15:59'), at(timed, '16:00'), at(timed, '09:00', '2026-12-23')]).toEqual(['wait', 'ask', 'leave']);
    const loose = plan('loose1', DAY);
    expect([at(loose, '12:00'), at(loose, '17:00')]).toEqual(['wait', 'ask']);
    expect(notesFor('hiya', [loose])).toMatch(/\[loose1\] ask how it went.*\(for Tuesday 22 December\)/);
    expect(notesFor('hiya', [plan('older1', '2026-12-18')])).toMatch(/older1.*leave it unless they bring it up/);
    const after = noteAsked([loose], ['loose1', 'nonsense'], daysAgo(0));
    expect(at(after[0], '18:00')).toBe('leave');
    expect(notesFor('hiya', after)).toMatch(/already talked about/);
  });

  it('keeps something big open until they say how it went, and lets a missed small thing go', () => {
    const interview = fact('Interview at the aquarium', 8, { id: 'fact-intvw1', kind: 'plan', day: '2026-12-15', time: '14:00', big: true });
    const film = fact('Watching a film', 8, { id: 'fact-film01', kind: 'plan', day: '2026-12-15' });
    const crowded = [...MONTHS, interview, film];
    const goingOn = (facts: KnownFact[]) => notesFor('hiya', facts).split('GOING ON IN THEIR LIFE')[1] ?? '';
    // A week after a missed follow-up, among 150 other notes.
    expect(goingOn(crowded)).toMatch(/\[intvw1\] ask how it went, matters a lot.*aquarium/);
    expect(goingOn(crowded)).not.toContain('Watching a film');

    // Asked and not answered: it waits, is asked once more after a few days, then is left to them. Never lost.
    const state = (facts: KnownFact[], today: string) => Object.entries(openThreads(facts, today, '18:00')).filter(([, v]) => v.length).map(([k]) => k);
    const once = noteAsked([interview], ['intvw1'], '2026-12-22T18:00:00Z');
    expect([state(once, '2026-12-23'), state(once, '2026-12-25')]).toEqual([['waiting'], ['due']]);
    const twice = noteAsked(once, ['intvw1'], '2026-12-25T18:00:00Z');
    expect(state(twice, '2027-03-01')).toEqual(['waiting']);
    expect(state(settleThreads(twice, ['intvw1'], '2027-03-01T09:00:00Z'), '2027-03-01')).toEqual([]);
  });

  it('opens a chat by asking about the thing that matters most, and only then', () => {
    const facts = [fact('Interview at the aquarium', 8, { id: 'fact-intvw1', kind: 'plan', day: '2026-12-15', big: true }), fact('Watching a film', 1, { id: 'fact-film01', kind: 'plan', day: DAY })];
    const system = (messages: Parameters<typeof buildTurn>[3]) => buildTurn(createBlankSheet(), { ...NEW_COMPANION, facts }, DAY, messages, '18:00').system;
    expect(system([me('hiya')])).toMatch(/IN THIS REPLY[^\n]*\n.*\[intvw1\] Interview at the aquarium, Tuesday 15 December/);
    expect(system([me('hiya'), { ...me('Hello'), from: 'ai' }, me('ok')])).not.toContain('IN THIS REPLY');
  });

  const summary = (chatId: string, from: string, text: string, more: Partial<ChatSummary> = {}): ChatSummary => ({ chatId, from, at: from, text, ...more });
  /** One endless chat: a sitting of 10 messages every day, with the last message being what they say now. */
  const endless = (count: number, last: string) => {
    const start = Date.parse('2026-12-22T17:00:00Z');
    return Array.from({ length: count }, (_, i) => {
      const back = count - 1 - i;
      return { from: (back % 2 ? 'ai' : 'me') as 'ai' | 'me', text: back ? `Message ${i} ${'about the garden '.repeat(5)}` : last, at: new Date(start - Math.floor(back / 10) * 86_400_000 - (back % 10) * 60_000).toISOString() };
    });
  };
  const summed = (messages: ReturnType<typeof endless>, special: Record<number, string> = {}) =>
    stretchesOf(messages).slice(0, -1).map((s, i) => summary('b', s.from, special[i] ?? `Garden chat ${i}.`, { at: s.messages.at(-1)!.at }));

  it('carries the last chat into a new one', () => {
    const notes = whatToSend({ facts: [], summaries: [summary('a', daysAgo(3), 'Planned a picnic.'), summary('b', daysAgo(1), 'Picked a tent.')], chatId: 'c', messages: [me('hi')], todayIso: DAY, nowTime: '18:00' }).notes;
    expect(notes).toContain('Picked a tent.');
    expect(notes).not.toContain('picnic');
  });

  it('cuts an endless chat at quiet hours and when a stretch grows long, never between a question and its answer', () => {
    const quiet = endless(30, 'hello');
    expect(stretchesOf(quiet).map((s) => [s.messages.length, s.sameSitting])).toEqual([[10, false], [10, false], [10, false]]);
    const busy = Array.from({ length: 60 }, (_, i) => ({ from: (i % 2 ? 'ai' : 'me') as 'ai' | 'me', text: 'hm', at: new Date(Date.parse(DAY) + i * 60_000).toISOString() }));
    const cut = stretchesOf(busy);
    expect(cut.map((s) => [s.messages.length, s.messages[0].from, s.sameSitting])).toEqual([[24, 'me', false], [24, 'me', true], [12, 'me', true]]);
    // Adding a message never moves an earlier cut, so finished summaries stay true.
    expect(stretchesOf(busy.slice(0, 50)).map((s) => s.from)).toEqual(cut.map((s) => s.from));
  });

  it('sends about the same at 50, 500 and 5,000 messages, and still finds an old stretch that comes up', () => {
    const sizes = [50, 500, 5_000].map((n) => {
      const messages = endless(n, 'did I ever tell you about the lighthouse?');
      const sent = whatToSend({ facts: [], summaries: summed(messages, { 1: 'They told me about a lighthouse holiday.' }), chatId: 'b', messages, todayIso: DAY, nowTime: '18:00' });
      expect(sent.notes).toContain('lighthouse holiday');
      return sent.notes.length + sent.messages.reduce((a, m) => a + m.text.length, 0);
    });
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(100);
    expect(Math.max(...sizes)).toBeLessThan(3_000);
  });

  it('keeps the thread within a long sitting, and falls back to the words where no summary was written', () => {
    const long = Array.from({ length: 41 }, (_, i) => ({ from: (i % 2 ? 'ai' : 'me') as 'ai' | 'me', text: `line ${i}`, at: new Date(Date.parse(DAY) + i * 60_000).toISOString() }));
    const send = (summaries: ChatSummary[]) => whatToSend({ facts: [], summaries, chatId: 'b', messages: long, todayIso: DAY, nowTime: '18:00' });
    const with1 = send([summary('b', long[0].at, 'Picked a tent.', { full: 'Picked a tent. Money is tight.' })]);
    expect(with1.notes).toMatch(/EARLIER IN THIS CHAT\n- Picked a tent. Money is tight./);
    expect(with1.messages).toEqual(long.slice(20));
    expect(send([]).messages).toEqual(long.slice(14));
  });

  it('asks how a big thing went when they come back to the same endless chat', () => {
    const facts = [fact('Interview at the aquarium', 8, { id: 'fact-intvw1', kind: 'plan', day: '2026-12-15', big: true })];
    const back = [...endless(40, 'night'), { ...me('hiya'), at: '2026-12-22T23:30:00.000Z' }];
    expect(whatToSend({ facts, chatId: 'b', messages: back, todayIso: DAY, nowTime: '18:00' }).askNow).toContain('aquarium');
    expect(whatToSend({ facts, chatId: 'b', messages: endless(45, 'hiya'), todayIso: DAY, nowTime: '18:00' }).askNow).toBeUndefined();
  });

  it('sends less than before in a long chat, with the class lists only when something may be added', () => {
    const long = Array.from({ length: 61 }, (_, i) => ({ from: (i % 2 ? 'ai' : 'me') as 'ai' | 'me', text: 'word '.repeat(40), at: new Date(Date.parse(DAY) + i * 60_000).toISOString() }));
    const mine = { ...NEW_COMPANION, chatId: 'b', facts: MONTHS, summaries: stretchesOf(long).slice(0, -1).map((s) => summary('b', s.from, 'Chatted.')) };
    const turn = buildTurn(createBlankSheet(), mine, DAY, long, '18:00');
    expect(turn.system.length + turn.messages.reduce((n, m) => n + m.text.length, 0)).toBeLessThan(17_000);
    expect(turn.system).not.toContain('CREATURES\n');
    // A budget for a short chat too. Raise it only on purpose: every message pays for it, unlike a weekly recap.
    expect(buildTurn(createBlankSheet(), { ...mine, recap: { text: '', at: `${DAY}T00:00:00.000Z` }, facts: MONTHS.slice(0, 5) }, DAY, [me('hello')], '18:00').system.length).toBeLessThan(7_250);
    expect(buildTurn(createBlankSheet(), mine, DAY, [me('can I have a new skill?')], '18:00').system).toContain('CREATURES\n');
    expect(buildTurn(createBlankSheet(), { ...mine, interview: 'active' }, DAY, long, '18:00').system).toContain('CREATURES\n');
  });
});

describe('sensitive things', () => {
  const learn = (remember: string[], sensitive: string[], summary: string, known: Partial<Parameters<typeof holdBackSensitive>[1]> = {}) =>
    holdBackSensitive({ remember: [...sensitive.map((text) => ({ text, sensitive: true })), ...remember.map((text) => ({ text }))], summary }, { facts: [], chatId: 'c', from: 'start', said: 'words', ...known });

  it('holds them back from facts and the summary until the player says yes, and asks', () => {
    const got = learn(['Likes tea', 'Their mum was diagnosed with cancer'], ['Money is tight this month'], 'They made tea. Their mum has cancer. Money is tight. They picked a film.');
    expect(got.remember).toEqual([{ text: 'Likes tea' }]);
    expect(got.summary).toBe('They made tea. They picked a film.');
    expect(got.ask.map((f) => f.text)).toEqual(['Money is tight this month', 'Their mum was diagnosed with cancer']);
  });

  it('uses them only in the chat they were said in, never in a later one or the topic list', () => {
    const { summary: text, full, sensitive } = learn(['Their grandad died in spring'], [], 'They talked about grandad. They baked bread.');
    const chat = [...Array.from({ length: 24 }, (_, i) => ({ from: (i % 2 ? 'ai' : 'me') as 'ai' | 'me', text: `line ${i}`, at: new Date(Date.parse(DAY) + i * 60_000).toISOString() })), { ...me('hello'), at: `${DAY}T00:30:00.000Z` }];
    const summaries = keepSummary([], { chatId: 'c', from: chat[0].at, at: chat[23].at, text, full, sensitive });
    const facts = MONTHS.filter((f) => !f.text.includes('grandad'));
    const notes = (chatId: string, messages: typeof chat) => whatToSend({ facts, summaries, chatId, messages, todayIso: DAY, nowTime: '18:00' }).notes;
    expect(notes('c', chat)).toContain('grandad died');
    // Neither another chat nor the same one after a break starts from it.
    for (const later of [notes('another', [me('hello')]), notes('c', [...chat.slice(0, 24), { ...me('hello'), at: `${DAY}T20:00:00.000Z` }])]) {
      expect(later).toContain('baked bread');
      expect(later).not.toMatch(/grandad/i);
    }
    // Later summaries leave it out too.
    expect(learn([], [], 'Grandad came up. They baked bread.', { summaries }).summary).toBe('They baked bread.');
  });

  it('does not lose a sentence only because it names the player', () => {
    expect(learn([], ['Moss’s nan died in March'], 'Moss came second at the quiz. Moss misses nan.', { name: 'Moss' }).summary).toBe('Moss came second at the quiz.');
  });

  it('asks once about the same thing, but does ask about a new one', () => {
    const summaries = [{ chatId: 'old', from: 'start', at: daysAgo(4), text: 'x', sensitive: ['Their grandad died in spring'] }];
    expect(learn([], ['Still grieving their grandad'], '', { summaries }).ask).toEqual([]);
    expect(learn([], ['Behind on the loan'], '', { summaries }).ask).toEqual([{ text: 'Behind on the loan', kind: 'avoid', sensitive: true }]);
    expect(learn([], ['Still grieving their grandad'], 'They miss their grandad since he died.', { facts: [fact('Their grandad died in spring', 9)] })).toMatchObject({ ask: [], summary: 'They miss their grandad since he died.' });
  });

  it('takes not wanting to talk about it as a no: it is not kept and never asked, then or later', () => {
    for (const said of ['i dont want to talk about it', 'I’d rather not talk about my nan', 'can we leave it there', 'let’s change the subject', 'don’t really want to go into it']) {
      const got = holdBackSensitive({ remember: [{ text: 'Their nan died in March', kind: 'avoid', sensitive: true }, { text: 'Does not want to talk about their nan', kind: 'avoid' }, { text: 'Got a dog' }], summary: 'Their nan died in March. They got a dog.' }, { facts: [], chatId: 'c', from: 'start', said });
      expect(got, said).toMatchObject({ remember: [{ text: 'Got a dog' }], summary: 'They got a dog.', ask: [] });
      const summaries = keepSummary([], { chatId: 'c', from: 'start', at: daysAgo(0), text: got.summary, sensitive: got.sensitive });
      expect(learn([], ['Misses their nan since she died'], '', { summaries }).ask, said).toEqual([]);
    }
    for (const said of ['i dont talk to him much', 'my nan died in march', 'not chatting to dad']) expect(learn([], ['Their nan died in March'], '', { said }).ask, said).toHaveLength(1);
  });

  it('still asks when it only turned up in the summary', () => {
    const got = learn([], [], 'They came second. Their nan died in March.', { said: 'my nan died in march' });
    expect(got).toMatchObject({ summary: 'They came second.', ask: [{ text: 'Their nan died in March.' }] });
    expect(learn([], [], 'Their nan died in March.', { said: 'anyway, tea' }).ask).toEqual([]);
  });

  it('asks once about the same trouble in a chat, however it is put next', () => {
    const later = (first: string, next: string) => {
      const got = learn([], [first], '');
      expect(got.ask).toHaveLength(1);
      return learn([], [next], '', { summaries: [{ chatId: 'c', from: 'start', at: DAY, text: '', sensitive: got.sensitive }] });
    };
    const flowers = later('Their nan died on Sunday', 'The funeral flowers have not been sorted yet');
    expect(flowers).toMatchObject({ ask: [], remember: [] });
    expect(later('Avoiding bank letters due to money worries', 'Avoiding bank mail and finds money matters difficult').ask).toEqual([]);
    expect(later('Their nan died on Sunday', 'They are in debt').ask).toHaveLength(1);
  });

  it('takes "please remember" as the yes', () => {
    const got = learn(['Their grandad died in spring'], ['Money is tight'], '', { said: 'please remember this' });
    expect(got.ask).toEqual([]);
    expect(got.remember.map((f) => f.text).sort()).toEqual(['Money is tight', 'Their grandad died in spring']);
  });
});

describe('what a reply adds to memory', () => {
  const from = { at: daysAgo(0), chatId: 'c', said: 'words', newId: () => 'new' };

  it('reads kinds and days, still accepts plain lines, and drops what is out of shape', () => {
    const read = readSheetReply({ reply: 'x', summary: 'We talked.', remember: ['Likes tea', { text: 'Will swim', kind: 'plan', day: '2026-12-24', time: '07:30' }, { text: 'Will nap tomorrow night', kind: 'plan', day: '2026-12-24', time: 'late' }, { text: 'Sad', kind: 'diagnosis', day: 'soon' }, { kind: 'now' }, null] }, createBlankSheet(), DAY);
    expect(read.remember).toEqual([{ text: 'Likes tea' }, { text: 'Will swim', kind: 'plan', day: '2026-12-24', time: '07:30' }, { text: 'Will nap', kind: 'plan', day: '2026-12-24' }, { text: 'Sad' }]);
    expect(read.summary).toBe('We talked.');
  });

  it('keeps every earlier fact as it was and skips a repeat', () => {
    const known = [fact('Likes tea.', 9)];
    expect(addFacts(known, [{ text: 'likes tea' }, { text: 'Likes coffee', kind: 'other' }], from)).toEqual([known[0], { id: 'new', text: 'Likes coffee', kind: 'other', at: from.at, chatId: 'c', said: 'words' }]);
  });

  it('learns that an open plan matters when it comes up again, without a second copy', () => {
    const plan = fact('Interview at the aquarium', 1, { kind: 'plan', day: '2026-12-24' });
    const again = addFacts([plan], [{ text: 'Has the aquarium interview', kind: 'plan', day: '2026-12-24', time: '14:00', big: true }], from);
    expect(again).toEqual([{ ...plan, time: '14:00', big: true }]);
    expect(addFacts([plan], [{ text: 'Interview at the aquarium moved', kind: 'plan', day: '2026-12-29' }], from)).toHaveLength(2);
  });

  it('replaces only this stretch’s summary, and takes a forgotten fact out of what was written since', () => {
    const one = (from: string, at: string, text: string): ChatSummary => ({ chatId: 'a', from, at, text });
    const saved = [one('1', daysAgo(9), 'They like tea.'), one('2', daysAgo(2), 'They like tea. They have a cat.')];
    expect(keepSummary(saved, one('2', daysAgo(0), 'New.')).map((s) => s.text)).toEqual(['They like tea.', 'New.']);
    expect(keepSummary(saved, one('2', daysAgo(0), ''))).toEqual(saved);
    const known = [fact('Likes tea', 5), fact('Has a cat', 5)];
    expect(summariesAfterEdit(saved, known, [known[1]])!.map((s) => s.text)).toEqual(['They like tea.', 'They have a cat.']);
    expect(summariesAfterEdit(saved, known, known)).toEqual(saved);
  });
});

describe('weekly recap', () => {
  const now = `${DAY}T18:00:00.000Z`;
  const three = [fact('Likes tea', 3), fact('Plays bass in a band', 2), fact('Their cat is called Biscuit', 1)];

  it('is written only when enough is new, at most weekly, and never from anything sensitive', () => {
    expect(recapNotes(three, undefined, now)).toEqual(three.map((f) => f.text));
    expect(recapNotes(three.slice(1), undefined, now)).toEqual([]);
    expect(recapNotes(three, { text: 'x', at: daysAgo(6) }, now)).toEqual([]);
    expect(recapNotes(three, { text: 'x', at: daysAgo(8) }, now)).toHaveLength(3);
    const more = [...three, fact('Their nan died in March', 1), fact('Is seeing a new flatmate', 1, { sensitive: true }), fact('Never mention the marathon', 1, { kind: 'avoid' })];
    expect(recapNotes(more, undefined, now)).toEqual(three.map((f) => f.text));
  });

  it('is dropped whole if it touches something sensitive, agreed to or not', () => {
    expect(safeRecap('You like tea and play bass. Have I got that right?', three, undefined)).toBe(true);
    expect(safeRecap('You like tea and miss your nan since she died?', three, undefined)).toBe(false);
    expect(safeRecap('You like tea and trained for the marathon?', [...three, fact('Never mention the marathon', 1, { kind: 'avoid' })], undefined)).toBe(false);
    expect(safeRecap('Hi Moss, you like tea?', three, [{ chatId: 'c', from: 's', at: now, text: '', sensitive: ['Moss is behind on the loan'] }], 'Moss')).toBe(true);
    expect(safeRecap('', three, undefined)).toBe(false);
    expect(safeRecap(`${'You like tea. '.repeat(20)}Right?`, three, undefined)).toBe(false);
    for (const wrong of ['Moss likes tea. Is that right?', 'You like tea.']) expect(safeRecap(wrong, three, undefined)).toBe(false);
  });
});
