import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { createStarterSheet } from './seedSheet';
import { buildTurn, NEW_COMPANION, readSheetReply } from './companion';
import { addFacts, holdBackSensitive, keepSummary, noteAsked, openThreads, recapNotes, mayBeReacting, soundsLikeReaction, riskNow, keepSafe, notesAbout, reactionHelp, safeRecap, settleThreads, stretchesOf, summariesAfterEdit, whatToSend, type ChatSummary, type KnownFact } from './recall';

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
    expect(turn.system.length + turn.messages.reduce((n, m) => n + m.text.length, 0)).toBeLessThan(18_900);
    expect(turn.system).not.toContain('CREATURES\n');
    // A budget for a short chat too. Raise it only on purpose: every message pays for it, unlike a weekly recap.
    // 7,400 because one of these is an allergy, which is said twice. 8,100 since chat listens for what helps them act (CS-537). 10,200 since each of the four modes is a person with example lines, about 500 tokens (CS-164).
    expect(buildTurn(createBlankSheet(), { ...mine, recap: { text: '', at: `${DAY}T00:00:00.000Z` }, facts: MONTHS.slice(0, 5) }, DAY, [me('hello')], '18:00').system.length).toBeLessThan(10_200);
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

describe('what could hurt someone', () => {
  const walnuts = fact('Ana is allergic to walnuts', 200);

  it('is always sent, however much else there is to remember', () => {
    const facts = [walnuts, ...Array.from({ length: 300 }, (_, i) => fact(`Once visited town number ${i} for a day out`, 1))];
    const sent = whatToSend({ facts, messages: [me('hello')], todayIso: DAY, nowTime: '18:00' });
    expect(sent.notes).toMatch(/KEEP THEM SAFE[^\n]*\n- [^\n]*allergic to walnuts/);
    expect(sent.risks).toEqual(['Ana is allergic to walnuts']);
  });

  it('is pointed out when they are feeding that person', () => {
    const risks = ['Ana is allergic to walnuts', 'Juno has coeliac disease', 'Finn has asthma'];
    expect(riskNow('ana is coming round, making a cake', risks)).toEqual(risks.slice(0, 1));
    expect(riskNow('lunch with juno and finn', risks)).toEqual(risks.slice(1, 2));
    expect(riskNow('juno wants to try my sourdough', risks)).toEqual(risks.slice(1, 2));
    expect(riskNow('ana got promoted!', risks)).toEqual([]);
    expect(mayBeReacting('think ana had walnuts, shes itchy', risks)).toBe(true);
    expect(mayBeReacting('shes itchy', ['Finn has asthma'])).toBe(false);
  });

  it('knows the signs of a serious reaction, however they are put', () => {
    for (const yes of ['ana just ate a brownie and her lips are swelling', 'i had a prawn by accident and my throat feels weird', 'her tongue is tingling after that flapjack she ate', 'swollen face, think i had nuts', 'he got stung and cant breathe', 'is this anaphylaxis']) expect(soundsLikeReaction(yes), yes).toBe(true);
    for (const no of ['ana ate all my biscuits lol', 'got a sore throat', 'i had a weird day', 'laughed so hard i couldnt breathe', 'her face was funny', 'took ana to the doctor for her knee', 'shut your mouth, that is tight']) expect(soundsLikeReaction(no), no).toBe(false);
  });

  describe('its own help for a reaction', () => {
    const risks = ['Ana is allergic to walnuts'];
    const help = (said: string) => reactionHelp(said, risks, 'Moss');
    it.each([
      'ana ate a brownie, her lips are swelling, add that', 'ana cant breathe', 'she cant breath properly', 'wasp got him and hes wheezing', 'lips r swelling', "ana's face has blown up",
      'her tongues gone all big after dinner', 'mouth tingling after kiwi', 'shes gone pale and floppy after lunch', 'used her epipen', 'i cant breathe', 'hes unconscious', 'throat is closing up', 'he took the antibiotics and collapsed',
      'he cant swallow properly and hes gone red all over', 'lips have gone blue', 'hes gasping', 'tongue feels thick and fuzzy after that melon', 'he wont wake up', 'baby has gone all limp', 'been stung on the neck and it feels tight', 'voice has gone hoarse and shes drooling after the nuts', 'used the pen on her, now what',
    ])('says to act now: %s', (said) => expect(help(said)).toBe('now'));
    it.each([
      'ana had walnuts, add that to my journal', 'add that ana ate a brownie, shes itchy', 'think there were walnuts in that cake ana had', 'hes come out in hives', 'bee sting, arm is massive', 'i feel really itchy after that curry',
      'she ate it and now shes covered in spots', 'ana nibbled a walnut', 'ana scoffed a walnut brownie', 'think there were nuts in that, ana looks awful', 'ana didnt know it had walnuts in and ate it', 'i gave ana the walnut one by mistake',
      'he got stung and its really swollen', 'came up in lumps after the wasp', 'arms have come up in welts', 'hes choking and going purple', 'he cant catch his breath', 'her eyes have puffed up', 'i think im reacting to something', 'ana got into the walnuts', 'i had some walnuts and so did ana and she ate loads of walnuts',
    ])('says what to watch for: %s', (said) => expect(help(said)).not.toBeNull());
    it.each([
      'had walnuts on my porridge', 'ana is allergic to walnuts so i had them instead', 'i was sick of eating toast', 'add a quest to make brownies for ana', 'ana hasnt had walnuts in years', 'had an itchy jumper on all day', 'had a lovely lunch with ana',
      'buy walnuts for the squirrels', 'ana never eats walnuts', 'laughed so hard i couldnt breathe', 'cant breathe through my nose, stinking cold', 'the sky went grey after lunch', 'checked on the bee hives', 'renew anas epipen', 'busy bee today',
      'her face was funny', 'shut your mouth, that is tight', 'i had a weird day', 'took ana to the doctor for her knee', 'that film was massive', 'the traffic after lunch was awful', 'gasping for a tea', 'my phone wont wake up', 'i cant wake up in the mornings', 'i cant wait to wake up there',
    ])('stays out of the way: %s', (said) => expect(help(said)).toBeNull());
    it('finds what someone must avoid in "has a peanut allergy" too', () => {
      expect(reactionHelp('finn got into the peanut butter', ['Finn has a severe peanut allergy'], 'Moss')).toBe('watch');
    });
    it('counts the player\u2019s own helping when the allergy is, or may be, theirs', () => {
      expect(reactionHelp('i had walnuts', ['Is allergic to walnuts'], 'Moss')).toBe('watch');
      expect(reactionHelp('i had walnuts', ['Moss is allergic to walnuts'], 'Moss')).toBe('watch');
      expect(reactionHelp('i had walnuts', risks)).toBe('watch');
    });
  });

  it('never lets a reply offer the thing itself, and shows the note instead', () => {
    expect(keepSafe('Ooh, nice! Is it a walnut cake?', ['Lemon drizzle', 'Coffee and walnut, wait, no!'], [walnuts])).toEqual({ reply: 'Ooh, nice! I have this noted: “Ana is allergic to walnuts”.', options: ['Lemon drizzle'] });
    for (const fine of ['No walnuts for Ana, right?', 'Watch out for the walnuts!', 'Lemon drizzle, so it’s walnut-free.', 'How is Ana?']) expect(keepSafe(fine, [], [walnuts]).reply).toBe(fine);
    for (const useful of ['Avoid walnuts.', 'Keep the walnuts away from her.', 'Swap walnuts for pumpkin seeds.', 'Leave walnuts out.', 'Check the label for walnuts.', 'Ask if there are walnuts in it.', 'Walnuts could make her ill.', 'If she eats walnuts, call 999.', 'Give her the EpiPen if she has had walnuts.', 'Pesto can have walnuts in it.', 'Some brownies contain walnuts.', 'Have you checked it for walnuts?', 'Walnuts are in most of those.', 'Tell the cafe about walnuts.', 'She reacted to walnuts last time, so ring first.', 'Would a walnut-free bakery do?']) expect(keepSafe(useful, [], [walnuts]).reply).toBe(useful);
    for (const bad of ['How about a coffee and walnut cake?', 'A walnut loaf sounds lovely.', 'I’d bake a walnut loaf.', 'Maybe walnuts on top.', 'Is it walnut?']) expect(keepSafe(bad, [], [walnuts]).reply, bad).toBe('I have this noted: “Ana is allergic to walnuts”.');
    // Once she may have had some, nothing is touched, whatever words it uses.
    const urgent = 'Walnuts work fast. Call 999 now.';
    expect(keepSafe(urgent, ['She had walnuts'], [walnuts], 'ana ate a brownie and her lips are swelling')).toEqual({ reply: urgent, options: ['She had walnuts'] });
    expect(keepSafe('Fancy some shellfish?', [], [fact('Can’t have shellfish', 3)]).reply).toBe('I have this noted: “Can’t have shellfish”.');
  });
});

it('finds the notes that may be about a row, closest first', () => {
  const note = (id: string, text: string) => ({ id, text, at: '2026-12-20T10:00:00.000Z', chatId: 'c', said: text });
  const facts = [note('a', 'Likes tea'), note('b', 'Feeling low about the debt'), note('c', 'Paying off a debt to the bank each month')];
  expect(notesAbout(facts, 'Pay off the bank debt').map((f) => f.id)).toEqual(['c', 'b']);
  expect(notesAbout(facts, 'Water the ferns')).toEqual([]);
});

describe('past notes brought in by what they just said', () => {
  const HEAD = 'NOTES OF THEIRS THAT MATCH';
  const wrote = (text: string, date: string) => ({ id: text, date, text, kind: 'reflection' as const });
  /** Made-up Moss again, with a journal, a check-in note and a skill or two. */
  const turnFor = (text: string, journal: ReturnType<typeof wrote>[], more: { facts?: KnownFact[]; sheet?: Partial<ReturnType<typeof createBlankSheet>> } = {}) => {
    const blank = createBlankSheet(DAY);
    return buildTurn({ ...blank, name: 'Moss', story: { ...blank.story, journal }, ...more.sheet }, { ...NEW_COMPANION, facts: more.facts ?? [] }, DAY, [me(text)], '18:00').system;
  };
  const brought = (system: string) => (system.split(HEAD)[1]?.split('\n\n')[0] ?? '').split('\n').filter((l) => l.startsWith('- '));
  const ANA = [
    wrote('Walked the canal with Ana and saw a heron', '2026-11-02'),
    wrote('Ana came round and we fixed the gate', '2026-12-01'),
    wrote('Ana told me about her diagnosis', '2026-12-10'),
  ];

  it('brings both notes about someone they mention, and not the sensitive third', () => {
    for (const said of ['Ana is visiting', 'seeing ana later', 'dinner at Ana’s tonight']) {
      const system = turnFor(said, ANA);
      expect(brought(system), said).toEqual(['- 2026-11-02: Walked the canal with Ana and saw a heron', '- 2026-12-01: Ana came round and we fixed the gate']);
      expect(system).not.toContain('diagnosis');
    }
  });

  it('never brings more than three, newest first when all fit equally, across journal, check-ins and facts', () => {
    const many = Array.from({ length: 6 }, (_, i) => wrote(`Chess with Ana, game ${i}`, `2026-12-0${i + 1}`));
    const checkInHistory = [{ date: '2026-12-15', measures: {}, note: 'Calm after lunch with Ana' }];
    const lines = brought(turnFor('Ana rang', many, { facts: MONTHS, sheet: { checkInHistory } }));
    expect(lines).toEqual(['- 2026-12-05: Chess with Ana, game 4', '- 2026-12-06: Chess with Ana, game 5', '- 2026-12-15: Calm after lunch with Ana']);
  });

  it('brings a remembered fact that was left out for space, and never one marked sensitive', () => {
    const long = Array.from({ length: 60 }, (_, i) => fact(`Ana ${'and the choir and the ferry and the lighthouse '.repeat(2)}number ${i}`, 100 - i));
    const secret = fact('Ana owes a favour nobody may hear of', 1, { kind: 'plan', day: '2026-12-01', sensitive: true });
    const lines = brought(turnFor('Ana rang', [], { facts: [...long, secret] }));
    expect(lines).toHaveLength(3);
    expect(lines.join()).not.toContain('favour');
  });

  it('knows who "my sister" is', () => {
    expect(brought(turnFor('my sister rang', ANA, { facts: MONTHS }))).toHaveLength(2);
  });

  it.each(['what did I do on 15 December?', 'what about December 15th', 'that was 2026-12-15', 'remember 15/12?', 'a week ago I was happy', 'last Tuesday was good', 'on the 15th of Dec'])('finds the day in "%s"', (said) => {
    expect(brought(turnFor(said, [wrote('Swam in the lido', '2026-12-15'), wrote('Made soup', '2026-12-14')]))).toEqual(['- 2026-12-15: Swam in the lido']);
  });
  it('knows yesterday', () => {
    expect(brought(turnFor('yesterday was strange', [wrote('Lost a glove', '2026-12-21'), wrote('Made soup', '2026-12-14')]))).toEqual(['- 2026-12-21: Lost a glove']);
  });

  it('finds notes about a skill by any of its names, but not one marked sensitive', () => {
    const [skill] = createStarterSheet(DAY).skills;
    const skills = [
      { ...skill, id: 's1', name: 'Sing before it is perfect', className: 'Bard', playerText: { name: 'Choir voice' }, sensitive: false },
      { ...skill, id: 's2', name: 'Lockpicking', className: 'Rogue', playerText: undefined, sensitive: true },
    ];
    const journal = [wrote('Good Bard day at the hall', '2026-12-01'), wrote('Lockpicking went well', '2026-12-02')];
    expect(brought(turnFor('working on my choir voice', journal, { sheet: { skills } }))).toEqual(['- 2026-12-01: Good Bard day at the hall']);
    for (const said of ['lockpicking again', 'what did I do on 2 December']) expect(turnFor(said, journal, { sheet: { skills } })).not.toContain('Lockpicking went well');
  });

  it('leaves out what is private, tender or about something they were asked to keep out', () => {
    const facts = [fact('Does not want to be asked about the driving test', 160, { kind: 'avoid' })];
    const journal = [wrote('Private: Ana and the parcel', '2026-12-01'), wrote('Ana says she wants to end it all', '2026-12-02'), wrote('Failed the driving test, Ana drove', '2026-12-03'), wrote('Ana overdosed when I was ten', '2026-12-04'), wrote('Ana took too many tablets', '2026-12-05'), wrote('Ana hit her head and blacked out', '2026-12-06')];
    expect(turnFor('Ana is here', journal, { facts })).not.toContain(HEAD);
  });

  it('adds nothing when nothing matches, or only an ordinary word does', () => {
    const journal = [...ANA, wrote('Walked home. Will came too', '2026-12-05')];
    for (const said of ['hello', 'Walked to the shop', 'will you help me?', 'Moss here', 'next Tuesday I am off']) expect(turnFor(said, journal), said).not.toContain(HEAD);
  });

  it('stays out of it in an emergency, or when they would rather leave a subject', () => {
    for (const said of ['Ana is here and I want to die', 'I don’t want to talk about Ana']) expect(turnFor(said, ANA), said).not.toContain(HEAD);
  });

  it('does not take a half, a verb or a day still to come for a past day', () => {
    const journal = [wrote('Swam in the lido', '2026-02-01'), wrote('Made soup', '2026-05-05'), wrote('Lost a glove', '2025-12-25')];
    for (const said of ['half is 1/2 a cup', 'I may 5 times out of 10', 'open 24/7']) expect(turnFor(said, journal), said).not.toContain(HEAD);
    expect(brought(turnFor('remember 25 December?', journal))).toEqual(['- 2025-12-25: Lost a glove']);
  });

  it('sends only the part of a long entry that matters, with the whole of it checked', () => {
    const long = `${'The ferns grew. '.repeat(100)}Then Ana rang about the boat. ${'The ferns grew. '.repeat(100)}`;
    const [line] = brought(turnFor('Ana rang', [wrote(long, '2026-12-01')]));
    expect(line).toContain('Then Ana rang about the boat.');
    expect(line.length).toBeLessThan(700);
    expect(turnFor('Ana rang', [wrote(`${long} She is on new medication.`, '2026-12-01')])).not.toContain(HEAD);
  });
});
