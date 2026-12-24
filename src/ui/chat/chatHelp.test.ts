import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from '../../adapters/ai';
import { createBlankSheet } from '../../domain/blankSheet';
import { EMERGENCY_LINES } from '../../domain/emergencyLines';
import { comesFirst, helpFor } from '../../domain/emergency';

const SRC = join(import.meta.dirname, '..', '..');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx$/.test(f.name) ? [join(dir, f.name)] : []));
/** Takes the player's words and answers them, or asks them how they are. */
const ANSWERS = /\.(propose\w+|chatTurn)\(|\b(answerChat|askGemini)\(|['"`]\/__journal-chat['"`]|aria-label="(Chat message|Check-in note|Your feedback|Quest name|New quest title)"/;
/** Shows nothing itself: it sorts saved Inbox notes in the background, and the helper it asks never acts on urgent ones. */
const NO_SCREEN = ['App.tsx'];

it('shows the app’s own help on every screen that answers the player', () => {
  const answering = files(SRC).filter((f) => ANSWERS.test(readFileSync(f, 'utf8'))).map((f) => relative(SRC, f)).filter((f) => !NO_SCREEN.includes(f));
  expect(answering.length).toBeGreaterThanOrEqual(5);
  const without = answering.filter((f) => !/<ChatHelp\b/.test(readFileSync(join(SRC, f), 'utf8')));
  expect(without, 'These answer the player but never show help. Render <ChatHelp> from src/ui/chat/ChatHelp.tsx').toEqual([]);
});

it('never lets the helper with no AI act on something urgent', async () => {
  const helper = new LocalDeterministicTriageAdapter(() => '2026-12-23');
  for (const { said } of EMERGENCY_LINES.filter((l) => l.is && l.words)) {
    const answer = await helper.proposeInboxOperations(`${said}\nadd quest buy milk`, createBlankSheet());
    expect(answer.operations, said).toEqual([]);
    expect(answer.reply, said).not.toContain('add quest');
  }
});

it('still takes a command that only mentions something mild', () => {
  expect(comesFirst('add quest buy antihistamines for the itchy rash after dinner')).toBe(false);
  expect(helpFor(['', 'rest 80, mindset 75'])).toEqual({ help: { reaction: null, others: [] }, atRisk: false, abuse: false });
});
