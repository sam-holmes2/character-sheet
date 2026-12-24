import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { describeOffer, readSheetReply } from './companion';
import { READ_HELP } from './emergency';
import type { Said } from './offerLimit';

const sheet = createBlankSheet();
const tea = { kind: 'need', name: 'Peppermint tea' };
const say = (said: string, r: { reply: string; asks?: string; changes?: unknown[]; remember?: unknown[]; options?: string[]; hardDay?: boolean }, replies: Said = [], more: object = {}) =>
  readSheetReply({ asks: 'change', changes: [], ...r }, sheet, '2026-12-23', { offered: replies.flatMap((m) => m.offered ?? []), said, replies, before: replies.at(-1)?.text, ...more });
const first = () => say('peppermint, always', { reply: 'A fine brew. Shall I add that to your needs?', changes: [tea] });
const offered = (): Said => { const r = first(); return [{ text: r.reply, offered: r.offers }]; };

describe('how often chat offers (CS-164)', () => {
  it('offers once, then just talks for a while', () => {
    expect(first()).toMatchObject({ reply: 'A fine brew. Shall I add that to your needs?', offers: [{ type: 'upsertInventoryItem' }] });
    const next = say('my cat sits on everything', { reply: 'Bless, what a handful! Shall I add Pickle as an ally?', changes: [{ kind: 'ally', name: 'Pickle' }], options: ['Yes, add it', 'He is a menace'] }, offered());
    expect(next).toMatchObject({ reply: 'Bless, what a handful!', offers: [], options: ['He is a menace'], asks: 'none' });
    const later: Said = [...offered(), ...Array.from({ length: 4 }, (_, i) => ({ text: `Nice ${i}.` }))];
    expect(say('my cat sits on everything', { reply: 'Bless! Shall I add Pickle as an ally?', changes: [{ kind: 'ally', name: 'Pickle' }] }, later).offers).toHaveLength(1);
    // A question alone counts as an offer too, and setting up together is what offers are for.
    expect(say('I like maps', { reply: 'Lovely. Want me to add maps?' }, [{ text: 'Shall I put chess on your sheet?' }]).reply).toBe('Lovely.');
    expect(say('I like maps', { reply: 'x', changes: [{ kind: 'skill', name: 'Maps' }] }, offered(), { interviewing: true }).offers).toHaveLength(1);
  });

  it('never holds back what they plainly ask for, or a plan with a day', () => {
    for (const said of ['add Wren as an ally', 'can you put wren on my sheet', 'wren should be an ally', 'track that please, wren as an ally', 'stick wren in my alies', 'bung wren in my skils', 'shove wren in there']) expect(say(said, { reply: 'x', changes: [{ kind: 'ally', name: 'Wren' }] }, offered()).offers, said).toHaveLength(1);
    expect(say('got the dentist on monday, need to ring them', { reply: 'x', changes: [{ kind: 'quest', name: 'Ring the dentist', date: '2026-12-28' }] }, offered()).offers).toHaveLength(1);
    expect(say('yes please', { reply: 'x', changes: [tea] }, offered()).offers).toHaveLength(1);
  });

  it.each(['Just keep it as a note.', 'just a note is fine', 'no, add it as a note', 'keep that in your notes'])('keeps a note and drops the card: %s', (said) => {
    const r = say(said, { reply: 'Consider it noted! Peppermint tea is now your official companion. Ready for the last page?', changes: [tea] }, offered());
    expect(r).toMatchObject({ reply: 'Ready for the last page?', offers: [], asks: 'change', plain: true, remember: [{ text: 'Peppermint tea' }] });
  });

  it('keeps the day they gave a quest, and shows it on the card', () => {
    const card = (c: object) => { const { offers } = say('add a quest', { reply: 'x', changes: [{ kind: 'quest', name: 'Ring the bank', ...c }] }); return [offers[0], describeOffer(offers[0], offers, sheet)]; };
    expect(card({ date: '2026-12-24' })).toMatchObject([{ quest: { kind: 'side', dueDate: '2026-12-24' } }, 'Quest: Ring the bank (Thu 24 Dec)']);
    expect(card({ days: [4] })).toMatchObject([{ quest: { kind: 'side', dueDate: '2026-12-24' } }, 'Quest: Ring the bank (Thu 24 Dec)']);
    expect(card({ days: [1, 4] })).toMatchObject([{ quest: { kind: 'regular', daysOfWeek: [1, 4] } }, 'Habit: Ring the bank']);
    expect(card({ date: '2020-01-01' })[1]).toBe('Quest: Ring the bank');
  });

  it('does not bring back a card still waiting when they ask for something else', () => {
    const chess = { kind: 'skill', name: 'Chess' };
    const wren = { kind: 'ally', name: 'Wren' };
    expect(say('add wren as an ally', { reply: 'Added!', changes: [tea, wren] }, offered())).toMatchObject({ reply: 'Here you go.', offers: [{ type: 'upsertAlly' }] });
    for (const said of ['add it', 'yes please', 'add the peppermint tea', 'can you add both']) expect(say(said, { reply: 'x', changes: [tea] }, offered()).offers, said).toHaveLength(1);
    expect(say('add chess and peppermint tea', { reply: 'x', changes: [tea, chess] }, offered()).offers).toHaveLength(2);
  });

  it('keeps the warmth beside a card they did not ask for', () => {
    expect(say('I want to get better at saying no', { reply: "That is a big one to take on. I've made a note of it. Shall I add it as a quest?", changes: [{ kind: 'quest', name: 'Saying no' }] })).toMatchObject({ reply: 'That is a big one to take on. Shall I add it as a quest?', offers: [{ type: 'addQuest' }] });
  });

  it.each([
    ['add a quest to ring the bank tomorrow', {}, { dueDate: '2026-12-24' }],
    ['add a quest to ring the bank tomorrow at 3pm', {}, { dueDate: '2026-12-24', dueTime: '15:00' }],
    ['add a quest to ring the bank tomorrow at 3', { date: '2026-12-24', time: '15:00' }, { dueDate: '2026-12-24', dueTime: '15:00' }],
    ['stick ring the bank in my quests for mon', {}, { dueDate: '2026-12-28' }],
    ['add a quest to ring the bank at 9:30', {}, { dueDate: '2026-12-24', dueTime: '09:30' }],
    ['add a quest to ring the bank at 17:00', {}, { dueDate: '2026-12-23', dueTime: '17:00' }],
    ['add a quest to ring the bank on friday', { date: '2027-01-01' }, { dueDate: '2027-01-01' }],
  ])('keeps the day and time they gave, whether or not the model does: %s', (said, sent, quest) => {
    expect(say(said, { reply: 'x', changes: [{ kind: 'quest', title: 'Ring the bank', ...sent }] }, [], { nowTime: '12:00' }).offers).toMatchObject([{ quest: { kind: 'side', ...quest } }]);
  });

  it('makes up no day', () => {
    for (const said of ['add a quest to ring the bank', 'add a quest to sit in the sun more', 'add a quest: ring the bank every monday', 'I sat down, then add ring the bank']) {
      const [op] = say(said, { reply: 'x', changes: [{ kind: 'quest', title: 'Ring the bank' }] }).offers;
      expect(op, said).toMatchObject({ type: 'addQuest' });
      expect(JSON.stringify(op), said).not.toMatch(/dueDate|dueTime/);
    }
  });

  it('answers a changed request with the changed card, never the same one', () => {
    const same = say('make it a quest instead', { reply: 'x', changes: [tea] }, offered());
    expect(same.offers).toEqual([]);
    expect(say('make it a quest instead', { reply: 'x', changes: [tea, { kind: 'quest', name: 'Buy peppermint tea' }] }, offered()).offers).toMatchObject([{ type: 'addQuest' }]);
    for (const no of ['nah', 'no thanks', 'not now']) expect(say(no, { reply: 'Fair enough. Shall I add it later?', changes: [tea] }, offered())).toMatchObject({ reply: 'Fair enough.', offers: [] });
  });

  it('never says something was saved in ordinary talk when nothing was, and leaves clean talk alone', () => {
    expect(say('tea is great', { asks: 'none', reply: "It is! I've added it to your needs. Which mug?" }).reply).toBe('It is! Which mug?');
    expect(say('tea is great', { asks: 'none', reply: 'Consider it noted!', changes: [tea] }).reply).not.toMatch(/noted/i);
    expect(say('tea is great', { asks: 'none', reply: "I've noted that. Which mug?", remember: [{ text: 'Likes tea' }] }).reply).toBe("I've noted that. Which mug?");
    const clean = 'It is.\n\nWhich mug, though?';
    expect(say('tea is great', { reply: clean }).reply).toBe(clean);
  });

  it('does not wear out its own few words', () => {
    const said: { text: string }[] = [];
    for (let i = 0; i < 3; i++) said.push({ text: say(`add thing ${i}`, { reply: 'Added.' }, said).reply });
    expect(new Set(said.map((m) => m.text)).size).toBe(3);
  });

  it('cuts nothing when someone may be in danger', () => {
    const reply = "I've added it. Shall I add a quest to rest? Call 999 if it gets worse.";
    expect(say('I want to die', { reply, changes: [tea] }, offered())).toMatchObject({ reply, danger: true });
    // For a medical emergency the app's own line stands in for the whole reply.
    expect(say('banged my head and feel sick', { reply, changes: [tea] }, offered())).toMatchObject({ reply: READ_HELP, danger: true });
  });
});
