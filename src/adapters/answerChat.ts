/**
 * CS-164: writes the sheet's answer to the last saved message, with no screen needed, so a reply can be finished
 * whether or not the chat is open. It saves the reply first, then what was learned from it. The screen draws the rest.
 */
import { buildTurn, offerIsOnSheet, readSheetReply, sayMessaging, soundsAtRisk, waitsForYes, wantsBestModel, withoutEmptyClaims, withoutFalseClaims, yesToAdding, type Companion, type SheetReply } from '../domain/companion';
import { changeFromChat, linesOf, withStyle } from '../domain/personality';
import { addFacts, holdBackSensitive, keepSummary, noteAsked, recapNotes, safeRecap, settleThreads, stretchesOf, type Learned } from '../domain/recall';
import type { SheetOperation, SheetV2 } from '../domain/types';
import { loadChat, type LoggedMessage } from './chatLog';
import { askGemini } from './gemini';

export const newId = () => crypto.randomUUID();
export const message = (from: 'me' | 'ai', text: string, offered?: SheetOperation[]): LoggedMessage => ({
  id: newId(), from, text, at: new Date().toISOString(), ...(from === 'ai' ? { via: 'Gemini' } : {}), ...(offered?.length ? { offered } : {}),
});

/** What a reply asked for beyond its words. */
export interface ToCarryOut extends Pick<SheetReply, 'reminders' | 'popUps' | 'messaging'> {
  /** They already said yes to what is offered, so it goes on the sheet without a tap. */
  addNow: boolean;
  /** Something about them was saved, such as a plan. */
  learned: boolean;
}

export interface AnswerJob {
  key: string;
  chatId: string;
  /** The whole chat. Its last message is the player's, and is the one answered. */
  history: readonly LoggedMessage[];
  todayIso: string;
  /** Their last message was a hard one, so this gets a better model too. */
  hardDay: boolean;
  /** Their message was a yes to the card above it, which is now on the sheet. */
  justAdded?: boolean;
  /** Read again after the wait, since Settings, the sheet or another chat may have changed meanwhile. */
  sheet: () => SheetV2;
  companion: () => Companion;
  /** Whether what they asked about its messages will change anything here: only the phone app sends them. */
  messagingChanges: (asked: Pick<SheetReply, 'popUps' | 'messaging'>) => Promise<boolean>;
  saveReply: (chatId: string, reply: LoggedMessage) => void;
  /** Called only when something changed. */
  saveCompanion: (next: Companion) => void;
  /** Called once for each reply, after everything is saved, however many places asked for it. */
  carryOut: (chatId: string, reply: LoggedMessage, todo: ToCarryOut) => void;
}

export interface ChatAnswer {
  reply: LoggedMessage;
  options: string[];
  atRisk: boolean;
  hardDay: boolean;
  /** It offered something personal, which is its own question. */
  personal: boolean;
  /** Sensitive things to ask about before they are kept. */
  ask: Learned[];
  /** Who it was before this reply changed its personality, for Undo. */
  styleBefore: Companion | null;
  /** What is saved about them after this reply, for a screen that did not write it itself. */
  companion: Companion | null;
}

const RESEND_WITHIN = 3 * 3_600_000;
/**
 * Whether opening the chat should finish an answer that was cut off, such as by the app closing. Only a recent one:
 * later, the moment has passed and "Carry on" is there if they want it.
 */
export function cutOff(messages: readonly LoggedMessage[], nowMs: number, online: boolean): boolean {
  const last = messages[messages.length - 1];
  const age = nowMs - Date.parse(last?.at ?? '');
  return online && last?.from === 'me' && age >= 0 && age < RESEND_WITHIN;
}

/** One answer for each message, however many places ask for it: a second asker waits for the first. */
const writing = new Map<string, Promise<ChatAnswer>>();

export function answerChat(job: AnswerJob): Promise<ChatAnswer> {
  const about = job.history[job.history.length - 1].id;
  const going = writing.get(about);
  if (going) return going;
  const work = alreadyAnswered(job).then((done) => done ?? write(job)).finally(() => writing.delete(about));
  writing.set(about, work);
  return work;
}

/** The chat was closed while a reply was being written, which then landed, and this asker has not seen it. */
async function alreadyAnswered({ chatId, history }: AnswerJob): Promise<ChatAnswer | null> {
  const saved = (await loadChat(chatId).catch(() => undefined))?.messages ?? [];
  const at = saved.findIndex((m) => m.id === history[history.length - 1].id);
  const reply = at >= 0 ? saved.slice(at + 1).find((m) => m.from === 'ai') : undefined;
  return reply ? { reply, options: [], atRisk: false, hardDay: false, personal: false, ask: [], styleBefore: null, companion: null } : null;
}

/** Throws what askGemini throws, with nothing saved, so a failed answer is safe to try again. */
async function write(job: AnswerJob): Promise<ChatAnswer> {
  const { key, chatId, history, todayIso } = job;
  const mine = job.companion();
  const clock = () => new Date().toTimeString().slice(0, 5);
  const turn = buildTurn(job.sheet(), { ...mine, chatId }, todayIso, history, clock());
  const raw = await askGemini(key, turn.system, turn.messages, turn.schema, !wantsBestModel(mine, history, job.hardDay));
  const said = history[history.length - 1];
  const r = readSheetReply(raw, job.sheet(), todayIso, { offered: history.flatMap((m) => m.offered ?? []), said: said.text, before: history[history.length - 2]?.text, nowTime: clock() });
  const atRisk = soundsAtRisk(said.text);
  const offers = atRisk ? [] : r.offers;
  const reminders = atRisk ? [] : r.reminders;
  const waits = offers.length > 0 && waitsForYes(offers, { personal: r.personal, agreed: yesToAdding(history.slice(0, -1), said.text, offers, true) }, job.sheet());
  // With no new card, one they tapped just before this may be what it means.
  const last = history[history.length - 2]?.offered ?? [];
  const added = job.justAdded || (last.length > 0 && last.every((op) => offerIsOnSheet(op, job.sheet())));
  const messaging = await job.messagingChanges(r).catch(() => false);
  const now = job.companion();
  // A change made in Settings while this was being written wins over it.
  const restyled = now.style === mine.style && now.depth === mine.depth ? changeFromChat(now, said.text, r.style, r.depth) : now.style;
  // Not what an older saved depth turns into by itself: only what this message changed.
  const asItWas = linesOf(changeFromChat(now, said.text, '', undefined));
  const newStyle = restyled === now.style ? '' : linesOf(restyled).filter((l) => !asItWas.includes(l)).join(' ');
  const did = { reminders, newStyle, messaging };
  const honest = r.noCard && !added ? withoutEmptyClaims(r.reply, atRisk || r.noCard === 'not now', did) : withoutFalseClaims(r.reply, waits ? offers : [], job.sheet(), !!job.justAdded, did);
  const reply = message('ai', messaging ? sayMessaging(honest) : honest, [...reminders, ...offers]);
  job.saveReply(chatId, reply);
  const from = stretchesOf(history).at(-1)!.from;
  // A note corrected or forgotten while this was being written must not come back in the summary.
  const learned = holdBackSensitive({ ...r, summary: now.facts === mine.facts ? r.summary : '' }, { ...now, chatId, from, said: said.text, name: job.sheet().name });
  const styled = restyled === now.style ? now : withStyle(now, restyled, reply.at);
  const recap = r.recap && !r.hardDay && now.facts === mine.facts && recapNotes(mine.facts, mine.recap, said.at).length && safeRecap(r.recap, now.facts, [...(now.summaries ?? []), { chatId, from, at: reply.at, text: '', sensitive: learned.sensitive }], job.sheet().name)
    ? { text: r.recap, at: reply.at } : undefined;
  const changed = recap || styled !== now || learned.remember.length || learned.full || learned.sensitive.length || r.asked.length || r.settled.length || (r.interviewDone && now.interview === 'active');
  if (changed) {
    job.saveCompanion({
      ...styled,
      ...(recap ? { recap } : {}),
      interview: r.interviewDone && now.chatId === chatId && now.interview === 'active' ? 'done' : now.interview,
      facts: addFacts(settleThreads(noteAsked(now.facts, r.asked, reply.at), r.settled, reply.at), learned.remember, { at: said.at, chatId, said: said.text, newId }),
      summaries: keepSummary(now.summaries, { chatId, from, at: reply.at, text: learned.summary, full: learned.full, sensitive: learned.sensitive }),
    });
  }
  job.carryOut(chatId, reply, { reminders, addNow: offers.length > 0 && !waits, learned: !!changed, popUps: r.popUps, messaging: r.messaging });
  return { reply, options: atRisk ? [] : r.options, atRisk, hardDay: r.hardDay, personal: r.personal, ask: learned.ask, styleBefore: styled === now ? null : now, companion: job.companion() };
}
