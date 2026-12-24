/**
 * CS-164: writes the sheet's answer to the last saved message, with no screen needed, so a reply can be finished
 * whether or not the chat is open. It saves the reply first, then what was learned from it. The screen draws the rest.
 */
import { askMind, MIND_SCHEMA, readMind, type ComesToMind } from '../domain/bringToMind';
import { comesFirst, timeToStop } from '../domain/emergency';
import { gentleNow } from '../domain/hardTimes';
import { appLines, askedEnough, buildTurn, keepWhole, readSheetReply, waitsForYes, wantsBestModel, withoutEcho, withoutLastQuestion, withoutRepeats, yesToAdding, type Companion, type SheetReply } from '../domain/companion';
import { askedFor, changeFromChat, coachFromChat, linesOf, withCoachNote, withStyle, type BeforeChat } from '../domain/personality';
import { modeAsked, MODE_INFO, stayingGentle, withMode, SHEETY } from '../domain/modes';
import { answerLongStretch, noteLongStretch, tapsFor } from '../domain/longStretch';
import { bearsOnRisk, codeOf, addFacts, holdBackSensitive, isRisk, isSensitive, keepSafe, keepSummary, noteAsked, recapNotes, safeRecap, settleThreads, stretchesOf, type Learned } from '../domain/recall';
import { rememberOffers } from '../domain/offerLimit';
import { talkedAbout } from '../domain/whatMatters';
import type { SheetOperation, SheetV2 } from '../domain/types';
import { loadChat, type LoggedMessage } from './chatLog';
import { askGemini } from './gemini';

export const newId = () => crypto.randomUUID();
export const message = (from: 'me' | 'ai', text: string, offered?: SheetOperation[]): LoggedMessage => ({
  id: newId(), from, text, at: new Date().toISOString(), ...(from === 'ai' ? { via: 'Gemini' } : {}), ...(offered?.length ? { offered } : {}),
});

/** The reply for a phone notification, with what really happened and none of what a card says. */
export function inNotification({ text, app = [] }: LoggedMessage, { reminders, addNow, waiting }: Pick<ToCarryOut, 'reminders' | 'addNow' | 'waiting'>): string {
  return [text, ...app, ...(reminders.length ? ['✓ Reminder set.'] : []), ...(waiting ? ['Something is waiting for your tap.'] : addNow ? ['✓ On your sheet.'] : [])].join('\n');
}

/** What a reply asked for beyond its words. */
export interface ToCarryOut extends Pick<SheetReply, 'reminders' | 'popUps' | 'messaging'> {
  /** They already said yes to what is offered, so it goes on the sheet without a tap. */
  addNow: boolean;
  /** A card needs their tap. */
  waiting: boolean;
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
  /** Whether it can message them first on this device. */
  canMessage?: boolean;
  /** What will change about its messages, or nothing: only the phone app sends them. */
  messagingChanges: (asked: Pick<SheetReply, 'popUps' | 'messaging'>) => Promise<string>;
  saveReply: (chatId: string, reply: LoggedMessage) => void;
  /** Called only when something changed. */
  saveCompanion: (next: Companion) => void;
  /** Called once for each reply, after everything is saved, however many places asked for it. */
  carryOut: (chatId: string, reply: LoggedMessage, todo: ToCarryOut) => void;
}

export interface ChatAnswer {
  reply: LoggedMessage;
  options: readonly string[];
  atRisk: boolean;
  hardDay: boolean;
  /** It offered something personal, which is its own question. */
  personal: boolean;
  /** Sensitive things to ask about before they are kept. */
  ask: Learned[];
  /** Its personality and coaching note, where this reply changed them, for Undo. */
  before: BeforeChat | null;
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
  return reply ? { reply, options: [], atRisk: false, hardDay: false, personal: false, ask: [], before: null, companion: null } : null;
}

/** It aims for 8 to 15 messages. */
const INTERVIEW_MOST = 18;
const MIND_MS = 2_500;
/** A nicety, so it never holds a reply up for long and never makes one fail. */
async function comesToMind(key: string, history: readonly LoggedMessage[], notes: readonly string[]): Promise<ComesToMind | null> {
  const ask = askMind(history, notes);
  if (!ask) return null;
  const said = history[history.length - 1];
  const found = askGemini(key, ask, [said], MIND_SCHEMA, 'lite').then((raw) => readMind(raw, notes), () => null);
  return Promise.race([found, new Promise<null>((ok) => setTimeout(() => ok(null), MIND_MS))]);
}

/** Throws what askGemini throws, with nothing saved, so a failed answer is safe to try again. */
async function write(job: AnswerJob): Promise<ChatAnswer> {
  const { key, chatId, history, todayIso } = job;
  const said = history[history.length - 1];
  const saved = job.companion();
  // Heard before anything is written, so this very reply is already in it.
  const wants = modeAsked(said.text);
  const picked = wants === 'sheety' ? undefined : wants;
  const switched = !!wants && picked !== saved.mode;
  const mine = switched ? withMode(saved, picked, said.at) : saved;
  const clock = () => new Date().toTimeString().slice(0, 5);
  const plan = (mind?: ComesToMind | null) => buildTurn(job.sheet(), { ...mine, chatId }, todayIso, history, clock(), mind, job.canMessage);
  const first = plan();
  const mind = await comesToMind(key, history, first.ordinary);
  const turn = mind ? plan(mind) : first;
  const raw = await askGemini(key, turn.system, turn.messages, turn.schema, !wantsBestModel(mine, history, job.hardDay));
  const risks = mine.facts.filter(isRisk).map((f) => f.text);
  const r = readSheetReply(raw, job.sheet(), todayIso, { offered: history.flatMap((m) => m.offered ?? []), offeredBefore: mine.offeredOnce?.filter((o) => o.chatId !== chatId), said: said.text, before: history[history.length - 2]?.text, lately: history.slice(0, -1).filter((m) => m.from === 'me').slice(-3).map((m) => m.text).join('\n'), spottedLately: history.filter((m) => m.from === 'ai').slice(-3).flatMap((m) => m.emergency ?? []), nowTime: clock(), replies: history.filter((m) => m.from === 'ai'), talk: history, interviewing: mine.interview === 'active', justAdded: job.justAdded, risks });
  const atRisk = comesFirst(said.text);
  const offers = atRisk ? [] : r.offers;
  const reminders = atRisk ? [] : r.reminders;
  const waits = offers.length > 0 && !r.agreed && waitsForYes(offers, { personal: r.personal, agreed: yesToAdding(history.slice(0, -1), said.text, offers, true, job.sheet()) }, job.sheet());
  const messaging = await job.messagingChanges(r).catch(() => '');
  const now = switched ? withMode(job.companion(), picked, said.at) : job.companion();
  // A change made in Settings while this was being written wins over it.
  const asked = wants ? '' : askedFor(said.text, r.style);
  const heard = coachFromChat(now, said.text, asked);
  const coached = now.coach?.text === mine.coach?.text ? heard : { ...heard, text: now.coach?.text ?? '', line: '' };
  const restyled = now.style === mine.style && now.depth === mine.depth ? changeFromChat(now, said.text, coached.forStyle, r.depth) : now.style;
  // Not what an older saved depth turns into by itself: only what this message changed.
  const asItWas = linesOf(changeFromChat(now, said.text, '', undefined));
  const newStyle = restyled === now.style ? '' : linesOf(restyled).filter((l) => !asItWas.includes(l)).join(' ');
  const did = [...(switched ? [stayingGentle({ ...now, gentle: gentleNow(history, now) }, said.at) || `Switched to ${(picked ? MODE_INFO[picked] : SHEETY).name}: ${(picked ? MODE_INFO[picked] : SHEETY).does}`] : []), ...(coached.line ? [`Added to your coaching note: “${coached.line}”`] : []), ...(newStyle && newStyle !== coached.line ? [`Changed how I talk: “${newStyle}”`] : []), ...(messaging ? [messaging] : [])];
  const from = stretchesOf(history).at(-1)!.from;
  // A note corrected or forgotten while this was being written must not come back in the summary.
  const learned = holdBackSensitive({ ...r, summary: now.facts === mine.facts ? r.summary : '' }, { ...now, chatId, from, said: said.text, name: job.sheet().name });
  const busy = atRisk || offers.length > 0 || reminders.length > 0;
  // A plain yes adds the card at once, and then "until you tap" would be untrue.
  const line = appLines({ asks: r.asks, did, busy, whole: r.danger && waits, noted: learned.remember.length > 0, before: history }, job.sheet());
  // The same line twice running is noise, unless they asked or it stands beside a reply left whole.
  const last = history.filter((m) => m.from === 'ai').at(-1)?.app ?? [];
  const app = r.asks === 'change' && !r.plain && !r.danger && !did.length && line.join() === last.join() ? [] : [...(r.leftOut && !atRisk ? [r.leftOut] : []), ...line];
  // Never on anything hard, risky or useful: only small talk loses its last question, and the taps that answered it.
  const light = !keepWhole(r.reply, history) && mine.interview !== 'active' && !busy && !r.danger && !r.hardDay && !r.gentle && !job.hardDay && !r.emergency && !r.asked.length && !learned.ask.length && !bearsOnRisk(said.text, r.reply, risks);
  const small = light && askedEnough(history, now);
  // Nothing is trimmed when someone may be hurt, or has asked for something and needs the whole answer.
  const own = light && r.asks === 'none' ? withoutEcho(withoutRepeats(r.reply, history), said.text) : r.reply;
  const text = small ? withoutLastQuestion(own) : own;
  // Nothing may cut a reply to someone who may be in danger.
  const safe = r.danger ? { reply: r.reply, options: atRisk ? [] : r.options } : keepSafe(text, atRisk || text !== own ? [] : r.options, mine.facts, said.text);
  const reply: LoggedMessage = { ...message('ai', safe.reply, [...reminders, ...offers]), ...(now.mode ? { mode: now.mode } : {}), ...(did.length ? { did } : {}), ...(app.length ? { app } : {}), ...(r.emergency ? { emergency: r.emergency } : {}), ...(r.gentle ? { gentle: true } : {}), ...(r.sore.length ? { sore: r.sore } : {}), ...(r.openWorkout && !atRisk ? { open: 'workout' as const } : {}) };
  job.saveReply(chatId, reply);
  const restyle = restyled !== now.style;
  const styled = withCoachNote(restyle ? withStyle(now, restyled, reply.at) : now, coached.text, reply.at);
  const recap = r.recap && !r.hardDay && now.facts === mine.facts && recapNotes(mine.facts, mine.recap, said.at).length && safeRecap(r.recap, now.facts, [...(now.summaries ?? []), { chatId, from, at: reply.at, text: '', sensitive: learned.sensitive }], job.sheet().name)
    ? { text: r.recap, at: reply.at } : undefined;
  // Asked to say when the getting-to-know-you part is over, a quick model may never do so, and would go on offering cards.
  const interviewOver = now.interview === 'active' && now.chatId === chatId && (r.interviewDone || history.filter((m) => m.from === 'me').length >= INTERVIEW_MOST);
  const noted = addFacts(settleThreads(noteAsked(now.facts, r.asked, reply.at), r.settled, reply.at), learned.remember, { at: said.at, chatId, said: said.text, newId });
  // Never set up on a hard day or in the first questions, where hours of anything may mean something else.
  const quietly = r.danger || r.hardDay || job.hardDay || now.interview === 'active';
  const answered = answerLongStretch(noted, said.text, reply.at);
  const facts = quietly ? answered : noteLongStretch(answered, said.text, { at: said.at, chatId, newId });
  const stretched = facts.length !== noted.length || facts.some((f, i) => f !== noted[i]);
  // Kept with the person and not the chat, so a new chat or a message from the app is gentle too.
  const gentle = gentleNow([...history, reply], now);
  const changed = switched || gentle?.until !== now.gentle?.until || stretched || recap || styled !== now || learned.remember.length || learned.full || learned.sensitive.length || r.asked.length || r.settled.length || interviewOver;
  const offeredOnce = rememberOffers(now.offeredOnce ?? [], offers, chatId);
  // A hard or risky conversation is never put on show.
  const hard = atRisk || !!gentle || r.danger || r.hardDay || job.hardDay || r.personal || !!r.emergency || timeToStop(said.text) || isSensitive(said.text);
  const known = now.talked ?? [];
  const talked = hard ? known : talkedAbout(known, said.text, offers, job.sheet(), { day: todayIso, chatId });
  if (changed || talked !== known || (offeredOnce !== now.offeredOnce && offeredOnce.length)) {
    job.saveCompanion({
      ...styled,
      gentle,
      offeredOnce,
      talked,
      ...(recap ? { recap } : {}),
      interview: interviewOver ? 'done' : now.interview,
      facts,
      summaries: keepSummary(now.summaries, { chatId, from, at: reply.at, text: learned.summary, full: learned.full, sensitive: learned.sensitive }),
    });
  }
  job.carryOut(chatId, reply, { reminders, addNow: offers.length > 0 && !waits, waiting: waits, learned: !!changed, popUps: r.popUps, messaging: r.messaging });
  const taps = atRisk ? [] : tapsFor(now.facts, r.asked, codeOf);
  return { reply, options: taps.length ? taps : safe.options, atRisk, hardDay: r.hardDay, personal: r.personal, ask: learned.ask, before: styled === now && !switched ? null : { ...(switched ? { mode: saved.mode ?? null } : {}), ...(restyle ? { style: now.style, depth: now.depth } : {}), ...(coached.line ? { coach: now.coach?.text ?? '' } : {}) }, companion: job.companion() };
}
