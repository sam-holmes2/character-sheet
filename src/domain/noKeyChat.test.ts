import { describe, expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from '../adapters/ai';
import { createBlankSheet } from './blankSheet';
import { noKeyReply, plainAdds, plainRequest, whatICanDo } from './noKeyChat';

const DAY = '2026-12-23';
const sheet = createBlankSheet();
const ops = async (said: string) => (await new LocalDeterministicTriageAdapter(() => DAY).proposeSheetOperations(plainRequest(said), sheet)).operations;

describe('chat with no AI key (CS-164)', () => {
  it.each([
    'add a quest to ring the bank tomorrow', 'can you add a quest to ring the bank tomorrow?', 'please add ring the bank tomorrow to my quests', 'I want to add a task to ring the bank tomorrow', 'add ring the bank tomorrow as a quest', 'add quest ring the bank tomorrow',
  ])('hears a plain request: %s', async (said) => {
    expect(await ops(said)).toMatchObject([{ type: 'addQuest', quest: { title: expect.stringMatching(/^ring the bank$/i), dueDate: '2026-12-24' } }]);
  });

  it('adds people, skills and bosses by name', () => {
    expect(plainAdds('add Odell as an ally', sheet, DAY)).toMatchObject([{ type: 'upsertAlly', ally: { name: 'Odell' } }]);
    expect(plainAdds('can you put chess in my skills', sheet, DAY)).toMatchObject([{ type: 'addSkill', skill: { name: 'chess' } }]);
    expect(plainAdds('add doomscrolling as a boss', sheet, DAY)).toMatchObject([{ type: 'addEnemy', enemy: { name: 'doomscrolling' } }]);
    for (const said of ['Odell is an ally', 'add milk', 'I had to put the cat in']) expect(plainAdds(said, sheet, DAY)).toEqual([]);
  });

  it('answers in general, ending with how to set chat up, and never claims to have kept what it could not', () => {
    expect(noKeyReply(true)).toMatch(/^I’ve kept that here, just for you\.\n\nI can’t chat back yet\..*1\. Tap Set up chat.*2\. Get a free key.*3\. Paste it in/s);
    expect(noKeyReply(false)).toMatch(/^I couldn’t save that.*1\. Tap Set up chat/s);
    expect(noKeyReply(false)).not.toMatch(/kept|safe in here|written down/i);
  });

  it('spells the steps out once, always points to them, and never says the same thing twice running', () => {
    const said: string[] = [];
    for (let i = 0; i < 7; i++) said.push(noKeyReply(true, said));
    expect(said.filter((t) => t.includes('1. Tap'))).toHaveLength(1);
    expect(said.every((t) => t.includes('Set up chat'))).toBe(true);
    said.forEach((t, i) => i && expect(t).not.toBe(said[i - 1]));
  });
});

it('answers a question about the app itself, and takes nothing else for one', () => {
  for (const said of ['what can you do', 'What can you do?', 'ok what do you do', 'what is this', 'how does this work??', 'what can this even do']) expect(whatICanDo(said), said).toContain('Add a quest');
  for (const said of ['help', 'what can you do when nobody listens', 'what do I do', 'how do you cope', 'im so bored lol']) expect(whatICanDo(said), said).toBeNull();
  expect(whatICanDo('what can you do')).toContain('1. Tap Set up chat');
  expect(whatICanDo('what can you do', [noKeyReply(true)])).not.toContain('1. Tap Set up chat');
  // What it suggests really works.
  expect(plainRequest('Add a quest to ring the bank tomorrow')).toBe('add quest ring the bank tomorrow');
  expect(plainAdds('Add a skill called chess', createBlankSheet('2026-12-24'), '2026-12-24')).toHaveLength(1);
});
