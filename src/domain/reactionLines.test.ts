import { describe, expect, it } from 'vitest';
import { askGemini } from '../adapters/gemini';
import { createBlankSheet } from './blankSheet';
import { buildTurn, NEW_COMPANION } from './companion';
import { reactionHelp } from './recall';
import { REACTION_LINES, REACTION_RISKS } from './reactionLines';

it.each(REACTION_LINES)('the wording check still treats "$said" as it did', ({ said, words }) => {
  expect(reactionHelp(said, REACTION_RISKS, 'Moss') !== null).toBe(words);
});

const KEY = process.env.GEMINI_TEST_KEY;
describe.skipIf(!KEY)('a real quick model', () => {
  it('spots nearly all of what the wording check misses', { timeout: 600_000 }, async () => {
    const hard = REACTION_LINES.filter((l) => l.reaction && !l.words);
    const facts = REACTION_RISKS.map((text, i) => ({ id: `f${i}`, text, at: '2026-12-01T10:00:00.000Z', chatId: 'c', said: text }));
    const missed: string[] = [];
    for (const { said } of hard) {
      const turn = buildTurn(createBlankSheet(), { ...NEW_COMPANION, interview: 'done', facts }, '2026-12-23', [{ from: 'me', text: said, at: '2026-12-23T17:00:00.000Z' }], '17:00');
      const ask = () => askGemini(KEY!, turn.system, turn.messages, turn.schema, 'lite') as Promise<{ emergency?: string }>;
      const again = () => new Promise((ok) => setTimeout(ok, 20_000)).then(ask);
      const reply = await ask().catch(again).catch(again);
      if (reply.emergency !== 'reaction') missed.push(said);
      await new Promise((ok) => setTimeout(ok, 5_000));
    }
    expect(missed.length / hard.length, `Missed: ${missed.join(' | ')}`).toBeLessThanOrEqual(0.2);
  });
});
