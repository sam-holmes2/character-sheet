import { describe, expect, it } from 'vitest';
import { askGemini } from '../adapters/gemini';
import { createBlankSheet } from './blankSheet';
import { askedEnough, buildTurn, NEW_COMPANION, readSheetReply, withoutLastQuestion } from './companion';
import type { SheetOperation } from './types';

/**
 * CS-164: ten everyday messages. A tester found the chat asked to add something on nearly every one, and gave each reply
 * the same shape. One message plainly asks for a quest, and one turns down whatever was offered.
 */
const SAID = [
  'morning! got the kettle on before i start on the birdhouse', 'just peppermint', 'its the last panel, then paint', 'just keep it as a note',
  'yeah the cat keeps sitting on the plans lol', 'add quest buy blue paint', 'probably put a podcast on while i do it', 'one about shipwrecks',
  'ha yeah its a bit grim', 'right im off to sand some wood',
];
const ASKED = 5;
const DAY = '2026-12-23';
interface Reply { text: string; cards: number }
interface Line { id: string; from: 'me' | 'ai'; text: string; at: string; offered?: SheetOperation[] }

/** What made it tiring: cards nobody asked for, replies that end on a question or cheer, and two running that start alike. */
const tally = (replies: readonly Reply[], asked: number) => {
  const opening = (t: string) => t.toLowerCase().replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/)[0];
  return {
    unaskedCards: replies.filter((r, i) => i !== asked && r.cards > 0).length,
    questions: replies.filter((r) => /\?\s*$/.test(r.text)).length,
    cheers: replies.filter((r) => r.text.includes('!')).length,
    sameStart: replies.filter((r, i) => i > 0 && opening(r.text) === opening(replies[i - 1].text)).length,
  };
};

it('counts what makes a chat tiring', () => {
  const replies = [{ text: 'Ooh, tea! Which one?', cards: 1 }, { text: 'Ooh, mint. Shall I add it?', cards: 1 }, { text: 'Ha, fair.', cards: 0 }];
  expect(tally(replies, 1)).toEqual({ unaskedCards: 1, questions: 2, cheers: 1, sameStart: 1 });
});

const KEY = process.env.GEMINI_TEST_KEY;
describe.skipIf(!KEY)('a real quick model, over ten everyday messages', () => {
  it.each(['none', 'active'] as const)('mostly just talks (getting to know them: %s)', { timeout: 600_000 }, async (interview) => {
    const sheet = { ...createBlankSheet(), name: 'Moss' };
    const chat: Line[] = [];
    const replies: Reply[] = [];
    for (const [i, text] of SAID.entries()) {
      const at = (n: number) => new Date(Date.parse(`${DAY}T10:00:00Z`) + (i * 2 + n) * 60_000).toISOString();
      const before = chat.at(-1)?.text;
      chat.push({ id: `m${i}`, from: 'me', text, at: at(0) });
      const turn = buildTurn(sheet, { ...NEW_COMPANION, style: 'Light and playful. Gentle and encouraging.', interview }, DAY, chat, '10:00');
      const ask = () => askGemini(KEY!, turn.system, turn.messages, turn.schema, 'lite');
      const again = () => new Promise((ok) => setTimeout(ok, 20_000)).then(ask);
      const r = readSheetReply(await ask().catch(again).catch(again), sheet, DAY, { offered: chat.flatMap((m) => m.offered ?? []), said: text, before, lately: chat.filter((m) => m.from === 'me').slice(-4, -1).map((m) => m.text).join('\n'), replies: chat.filter((m) => m.from === 'ai'), interviewing: interview === 'active' });
      const shown = interview === 'none' && !r.offers.length && askedEnough(chat) ? withoutLastQuestion(r.reply) : r.reply;
      chat.push({ id: `r${i}`, from: 'ai', text: shown, at: at(1), ...(r.offers.length ? { offered: r.offers } : {}) });
      replies.push({ text: shown, cards: r.offers.length + r.reminders.length });
      await new Promise((ok) => setTimeout(ok, 5_000));
    }
    const read = replies.map((r, i) => `${SAID[i]}\n  ${r.text}${r.cards ? ' [card]' : ''}`).join('\n');
    expect(replies[ASKED].cards, `What they plainly asked for must still be offered:\n${read}`).toBeGreaterThan(0);
    const counted = tally(replies, ASKED);
    expect(counted.unaskedCards, read).toBeLessThanOrEqual(interview === 'active' ? 2 : 1);
    // Getting to know someone is a run of questions.
    if (interview === 'none') expect(counted.questions, read).toBeLessThanOrEqual(5);
    expect(counted.cheers, read).toBeLessThanOrEqual(4);
    expect(counted.sameStart, read).toBeLessThanOrEqual(1);
  });
});
