/**
 * CS-164: the sheet messaging first. It writes its next few messages while the app is open and the phone
 * shows them later, so nothing runs in the background and no server is needed. Everything here is pure.
 */
import { dayOf, localDay } from './localDay';
import { isTender } from './recall';
import { isQuestDone, remindsFor } from './questSchedule';
import { shiftOutOfQuietHours } from './notificationPlan';
import { parseHHMM } from './activityMenu';
import { coachRules, SAFETY, type Companion } from './companion';
import { modeOf, voiceOf } from './modes';
import { sheetForAI } from './egress';
import type { SheetV2 } from './types';

export interface OutreachPrefs {
  on: boolean;
  /** Days between messages, or 0 for two or three a day. */
  everyDays: number;
  /** Messages arrive between these times. */
  from: string;
  to: string;
  about: { quests: boolean; talks: boolean; recaps: boolean };
}

/** The one place to change how messages start out. */
export const DEFAULT_OUTREACH: OutreachPrefs = {
  on: true,
  everyDays: 0,
  from: '10:00',
  to: '20:00',
  about: { quests: true, talks: true, recaps: true },
};
export const HOW_OFTEN = [
  { days: 0, label: 'Two or three times a day' },
  { days: 1, label: 'Every day' },
  { days: 2, label: 'Every 2 days' },
  { days: 4, label: 'Twice a week' },
  { days: 7, label: 'Once a week' },
] as const;
/** After this many in a row with no answer, at least two days' worth, it stops and asks. Also how many it writes ahead. */
export const unansweredLimit = ({ everyDays }: Pick<OutreachPrefs, 'everyDays'>) => (everyDays ? 3 : 6);
/** No message this soon after they last wrote. */
const JUST_TALKED = 2 * 3_600_000;
export const LAST_WORDS = 'I’ll go quiet after this one unless you want me.';

/** One notification id per hour of a month, and messages are at least an hour apart, so none replaces another. */
const ID_BASE = 200_101;
const ID_SPAN = 720;
export const outreachId = (atMs: number) => ID_BASE + (Math.floor(atMs / 3_600_000) % ID_SPAN);
export const isOutreachId = (id: number) => id >= ID_BASE && id < ID_BASE + ID_SPAN;

export interface PlannedMessage {
  id: string;
  /** A subject from `subjects`, so a finished or hidden one can be found and dropped. */
  about: string;
  /** The subject as it stood when this was written. If it changes, the message is out of date. */
  what: string;
  text: string;
  atMs: number;
  /** Reworded by the player, so never rewritten. */
  edited?: boolean;
  /** Set when it asks how a plan went: which plan, on which day. */
  followUp?: string;
  /** Shown on the phone in place of `text`, for something sensitive. */
  phone?: string;
}

export interface Outreach {
  prefs: OutreachPrefs;
  /** False until the sheet has said it will message and the player has answered. Nothing is sent before. */
  asked: boolean;
  /** Stopped after too many with no answer, until the player says what they want. */
  paused: boolean;
  planned: PlannedMessage[];
  startedMs: number;
  lastSentMs: number;
  writtenMs: number;
  triedMs: number;
  /** Each try at a follow-up already put on the phone, so one that was sent or deleted never comes back. */
  followed: string[];
  /** When they last wrote in the chat. */
  talkedMs: number;
  /** Nothing is sent before this, after they sounded at risk. */
  restUntilMs?: number;
  /** The last recap put on the phone: which one, and when it is due. */
  recapped?: { at: string; atMs: number };
  /** A notification was tapped, so its message was wanted. */
  tapped: boolean;
}

export const NEW_OUTREACH: Outreach = { prefs: DEFAULT_OUTREACH, asked: false, paused: false, planned: [], startedMs: 0, lastSentMs: 0, writtenMs: 0, triedMs: 0, talkedMs: 0, followed: [], tapped: false };

const HOUR = 3_600_000;
/** The subject of a recap. Its words come from the chat, so Google is never asked to write one. */
export const RECAP = 'recap';
const RECAP_MAX = 240;
/** An older one is out of date. */
const RECAP_KEEPS = 7 * 24 * HOUR;
/** Straight after the chat it came from, it would only repeat it. */
const RECAP_WAITS = 2 * 24 * HOUR;
/** About a week apart, whatever time of day each lands. */
const RECAP_GAP = 6.5 * 24 * HOUR;

/** What it may write about right now. Hidden, finished and switched-off things are never on the list. */
export function subjects(sheet: SheetV2, companion: Companion, about: OutreachPrefs['about'], dayIso: string): Map<string, string> {
  const out = new Map<string, string>();
  const { mainQuest, quests } = sheetForAI(sheet);
  if (about.talks) out.set('open', 'Nothing in particular: a simple open question about their day or week');
  if (about.quests) {
    if (mainQuest.title) out.set('main', `Main quest: ${mainQuest.title}${mainQuest.nextStep ? `. Next step: ${mainQuest.nextStep}` : ''}`);
    for (const q of quests) {
      // One with its own reminder is left to that, so nothing arrives twice.
      if (!isQuestDone(q, dayIso) && !(remindsFor(q) && (q.dueTime || q.dueTimeByWeekday))) out.set(`quest:${q.id}`, `Quest: ${q.title}${q.nextStep ? `. Next step: ${q.nextStep}` : ''}`);
    }
  }
  const { recap } = companion;
  if (about.recaps && recap?.text.trim() && Date.parse(`${dayIso}T00:00:00`) - Date.parse(recap.at) < RECAP_KEEPS) out.set(RECAP, recap.text.trim().slice(0, RECAP_MAX));
  // Things they asked it not to raise, or only to remember, are never a reason to message.
  if (about.talks) for (const f of companion.facts) if (!isTender(f) && !(f.sensitive && !f.day)) out.set(`fact:${f.id}`, `They told you on ${dayOf(f.at)}: ${f.text}`);
  return out;
}

/** Same day, same minutes, so rewriting a message never moves it. The spread stops it feeling like an alarm. */
function timesOn(dayMs: number, prefs: OutreachPrefs, quiet: { quietStart: string; quietEnd: string }): number[] {
  const from = parseHHMM(prefs.from) ?? 600;
  // Android may run up to an hour late, so aim to finish an hour before the end.
  const span = Math.max(1, (parseHHMM(prefs.to) ?? 1200) - from - 60);
  let hash = 7;
  for (const c of localDay(dayMs)) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  // Short hours fit fewer. Each has its own part of the day, and starts in the first third of it.
  const count = prefs.everyDays ? 1 : Math.max(1, Math.min(2 + (hash % 2), Math.floor(span / 90)));
  const part = span / count;
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = new Date(dayMs);
    at.setHours(0, Math.floor(from + part * i + ((hash >>> (i * 7)) % (count > 1 ? part / 3 : part))), 0, 0);
    const ms = shiftOutOfQuietHours(at.getTime(), quiet.quietStart, quiet.quietEnd);
    if (!out.length || ms - out[out.length - 1] >= HOUR) out.push(ms);
  }
  return out;
}

/** When the next messages are due, stopping at the unanswered limit. */
export function nextTimes(state: Outreach, quiet: { quietStart: string; quietEnd: string }, nowMs: number): number[] {
  const fired = state.planned.filter((m) => m.atMs <= nowMs);
  const last = Math.max(state.lastSentMs, ...fired.map((m) => m.atMs));
  const day = new Date(last || state.startedMs || nowMs);
  day.setHours(12, 0, 0, 0);
  day.setDate(day.getDate() + (last ? state.prefs.everyDays : 1));
  const soonest = Math.max(nowMs + 10 * 60_000, last + HOUR, state.talkedMs + JUST_TALKED, state.restUntilMs ?? 0);
  const left = unansweredLimit(state.prefs) - fired.length;
  const out: number[] = [];
  while (out.length < left) {
    const times = timesOn(day.getTime(), state.prefs, quiet).filter((t) => t >= soonest);
    out.push(...times);
    day.setDate(day.getDate() + (times.length ? state.prefs.everyDays || 1 : 1));
  }
  return out.slice(0, Math.max(0, left));
}

type Quiet = { quietStart: string; quietEnd: string };
/** A plan with a day, saved by the chat: when it is, the words to ask afterwards, and whether it is too big to let go. */
type Plan = Companion['facts'][number];
/** A time to message, with its subject when that is already settled. */
export interface Slot {
  atMs: number;
  about?: string;
}

const planKey = (p: Plan) => `${p.id}|${p.day}|${p.time ?? ''}`;
/** Once the chat has asked, it is for the chat to ask again. */
const isOpen = (p: Plan) => !!p.day && !p.settled && !p.asks && !isTender(p);
/** Days before asking again about something big. */
const ASK_AGAIN_AFTER = 3;
/** What a phone may show about something sensitive. The real question waits in the chat. */
export const VAGUE = 'How are you getting on today?';
interface FollowUp {
  atMs: number;
  plan: Plan;
  /** A second and last try, for something big. */
  again: boolean;
}

/**
 * Plans to ask about, soon after they happen and on the same day. Small ones that miss their moment are let go.
 * Big ones move to the next morning, with one more try a few days later. Then it is for the chat to raise.
 */
function followUps(state: Outreach, companion: Companion, quiet: Quiet, nowMs: number): FollowUp[] {
  const { prefs } = state;
  if (!prefs.about.talks) return [];
  const from = parseHHMM(prefs.from) ?? 600;
  const to = parseHHMM(prefs.to) ?? 1200;
  const out: FollowUp[] = [];
  const open = (companion.facts).filter((f) => isOpen(f) && f.day! <= localDay(nowMs + 14 * 24 * HOUR));
  for (const plan of open.sort((a, b) => `${a.day}${a.time ?? '99'}`.localeCompare(`${b.day}${b.time ?? '99'}`))) {
    const starts = parseHHMM(plan.time ?? '');
    // Two hours after it starts, sooner if their hours end first, but never within half an hour of it.
    const minute = Math.max(from, starts === null ? to - 120 : Math.min(starts + 120, to));
    let tries = state.followed.filter((k) => k === planKey(plan)).length;
    let last = Math.max(0, ...state.planned.filter((m) => m.followUp === planKey(plan)).map((m) => m.atMs), tries ? state.lastSentMs : 0);
    for (let day = 0; day <= (plan.big ? 14 : 0) && tries < (plan.big ? 2 : 1); day += 1) {
      if (!day && starts !== null && minute < starts + 30) continue;
      const at = new Date(`${plan.day}T00:00:00`);
      at.setDate(at.getDate() + day);
      at.setHours(0, day ? Math.min(from + 60, to) : minute, 0, 0);
      const atMs = at.getTime();
      if (tries && atMs - last < (ASK_AGAIN_AFTER - 0.5) * 24 * HOUR) continue;
      if (atMs < Math.max(nowMs + 10 * 60_000, state.restUntilMs ?? 0) || shiftOutOfQuietHours(atMs, quiet.quietStart, quiet.quietEnd) !== atMs) continue;
      if ([...out, ...state.planned].some((s) => Math.abs(s.atMs - atMs) < HOUR && !('text' in s && s.atMs > nowMs && !s.followUp && !s.edited))) continue;
      out.push({ atMs, plan, again: tries > 0 });
      tries += 1;
      last = atMs;
    }
  }
  return out;
}

const DAILY_MOST = 3;
/** Whether one more fits: how often they chose is the most they get, never a target. */
function fits(atMs: number, others: readonly number[], { everyDays }: OutreachPrefs, gap = 2 * HOUR): boolean {
  if (everyDays) return others.every((t) => Math.abs(t - atMs) >= everyDays * 20 * HOUR);
  return others.every((t) => Math.abs(t - atMs) >= gap) && others.filter((t) => localDay(t) === localDay(atMs)).length < DAILY_MOST;
}

/** Something big is worth a message even to someone who asked for few. */
const mostFor = (plan: Plan, prefs: OutreachPrefs): OutreachPrefs => (plan.big ? { ...prefs, everyDays: 0 } : prefs);

/** The times to write for now: follow-ups first, then ordinary ones around them. */
export function nextSlots(state: Outreach, companion: Companion, quiet: Quiet, nowMs: number): Slot[] {
  const fired = state.planned.filter((m) => m.atMs <= nowMs);
  const before = [state.lastSentMs, ...fired.map((m) => m.atMs)];
  // One whose words came with the chat is on the phone already, or was deleted from it.
  const waiting = state.planned.filter((m) => m.atMs > nowMs && m.followUp);
  const out: Slot[] = waiting.map((m) => ({ atMs: m.atMs, about: m.about }));
  const taken = () => [...before, ...out.map((s) => s.atMs)];
  const room = unansweredLimit(state.prefs) - fired.length;
  for (const { atMs, plan, again } of followUps(state, companion, quiet, nowMs)) {
    if (!plan.ask && !plan.sensitive && !again && out.length < room && !waiting.some((m) => m.followUp === planKey(plan)) && fits(atMs, taken(), mostFor(plan, state.prefs), HOUR)) out.push({ atMs, about: `fact:${plan.id}` });
  }
  // A recap takes one of the ordinary times, and gives way to a follow-up.
  const recap = state.planned.find((m) => m.atMs > nowMs && m.about === RECAP);
  if (recap && fits(recap.atMs, taken(), state.prefs)) out.push({ atMs: recap.atMs, about: RECAP });
  for (const atMs of nextTimes(state, quiet, nowMs)) if (out.length < room && fits(atMs, taken(), state.prefs)) out.push({ atMs });
  return out.filter((s) => s.about !== RECAP && !waiting.some((m) => m.atMs === s.atMs)).sort((a, b) => a.atMs - b.atMs);
}

/** Adds one, keeping the ordinary messages that still fit around it. */
function putIn(planned: readonly PlannedMessage[], fixed: readonly PlannedMessage[], mine: PlannedMessage, prefs: OutreachPrefs): PlannedMessage[] {
  const kept = [...fixed];
  for (const m of planned) {
    if (!fixed.includes(m) && kept.length + 1 < unansweredLimit(prefs) && fits(m.atMs, [mine.atMs, ...kept.map((k) => k.atMs)], prefs)) kept.push(m);
  }
  return [...kept, mine].sort((a, b) => a.atMs - b.atMs);
}

/** Puts follow-ups whose words the chat already wrote on the phone, in place of ordinary messages near them. */
export function addFollowUps(state: Outreach, sheet: SheetV2, companion: Companion, quiet: Quiet, nowMs: number, newId: () => string): Outreach {
  let planned = state.planned;
  const followed = [...state.followed];
  for (const { atMs, plan, again } of followUps(state, companion, quiet, nowMs)) {
    const words = plan.ask?.trim();
    const about = `fact:${plan.id}`;
    const what = subjects(sheet, companion, state.prefs.about, plan.day!).get(about);
    if (!words || !what) continue;
    const fixed = planned.filter((m) => m.atMs <= nowMs || m.followUp || m.edited);
    if (!fits(atMs, [state.lastSentMs, ...fixed.map((m) => m.atMs)], mostFor(plan, state.prefs), HOUR) || fixed.length >= unansweredLimit(state.prefs)) continue;
    const mine = { id: newId(), about, what, text: `${again ? 'No rush, but I’m still wondering: ' : ''}${words}`.slice(0, 240), atMs, followUp: planKey(plan), ...(plan.sensitive ? { phone: VAGUE } : {}) };
    planned = putIn(planned, fixed, mine, state.prefs);
    followed.push(planKey(plan));
  }
  if (planned === state.planned) return state;
  // A recap that gave way is planned again.
  const moved = state.planned.some((m) => m.about === RECAP) && !planned.some((m) => m.about === RECAP);
  return { ...state, planned, followed: followed.slice(-60), ...(moved ? { recapped: undefined } : {}) };
}

/** Puts a waiting recap in the next ordinary time, in place of what was there. Each goes once, about a week apart. */
export function addRecap(state: Outreach, sheet: SheetV2, companion: Companion, quiet: Quiet, nowMs: number, newId: () => string): Outreach {
  const { recap } = companion;
  // One that was replaced before it was shown does not count.
  const last = state.recapped && (state.recapped.atMs <= nowMs || state.planned.some((m) => m.about === RECAP)) ? state.recapped.atMs : 0;
  if (!recap || state.recapped?.at === recap.at) return state;
  const fixed = state.planned.filter((m) => m.atMs <= nowMs || m.followUp || m.edited);
  if (fixed.length >= unansweredLimit(state.prefs)) return state;
  const atMs = nextTimes(state, quiet, nowMs).find((t) => t - last >= RECAP_GAP && t - Date.parse(recap.at) >= RECAP_WAITS && fits(t, [state.lastSentMs, ...fixed.map((m) => m.atMs)], state.prefs) && subjects(sheet, companion, state.prefs.about, localDay(t)).has(RECAP));
  if (!atMs) return state;
  const text = subjects(sheet, companion, state.prefs.about, localDay(atMs)).get(RECAP)!;
  return { ...state, recapped: { at: recap.at, atMs }, planned: putIn(state.planned, fixed, { id: newId(), about: RECAP, what: text, text, atMs }, state.prefs) };
}

/** Google's new messages in place of the old ones. A recap that no longer fits is planned again next time. */
export function withFresh(state: Outreach, fresh: readonly PlannedMessage[], nowMs: number): Outreach {
  const stays = (m: PlannedMessage) => m.atMs <= nowMs || !!m.edited || (!!m.followUp && !fresh.some((f) => f.about === m.about));
  const others = [state.lastSentMs, ...[...state.planned.filter(stays), ...fresh].map((m) => m.atMs)];
  const left = { ...state, planned: state.planned.filter((m) => stays(m) || m.about === RECAP) };
  const kept = takeOff(left, (m) => stays(m) || fits(m.atMs, others, state.prefs));
  return {
    ...kept,
    followed: [...kept.followed, ...fresh.flatMap((m) => m.followUp ?? [])].slice(-60),
    writtenMs: nowMs,
    planned: [...kept.planned, ...fresh.filter((m) => !kept.planned.some((k) => k.atMs === m.atMs))].sort((a, b) => a.atMs - b.atMs),
  };
}

/** Drops messages whose subject is finished, changed, hidden or no longer allowed. Shown ones stay until read. */
export function stillWanted(state: Outreach, sheet: SheetV2, companion: Companion, nowMs: number): PlannedMessage[] {
  const today = subjects(sheet, companion, state.prefs.about, localDay(nowMs));
  return state.planned.filter((m) => {
    if (m.atMs <= nowMs) return true;
    // They have talked about it, or it has moved.
    if (m.followUp && !(companion.facts).some((f) => isOpen(f) && planKey(f) === m.followUp)) return false;
    return today.get(m.about) === m.what && subjects(sheet, companion, state.prefs.about, localDay(m.atMs)).has(m.about);
  });
}

/**
 * Takes messages off before they are shown. A follow-up among them was never asked, so it can be planned again,
 * and its later try goes too, or that would say "still wondering" about something it never asked.
 */
function takeOff(state: Outreach, keep: (m: PlannedMessage) => boolean): Outreach {
  const gone = state.planned.filter((m) => !keep(m));
  const off = (m: PlannedMessage) => gone.includes(m) || (!!m.followUp && gone.some((g) => g.followUp === m.followUp && g.atMs < m.atMs));
  const followed = [...state.followed];
  for (const m of state.planned) if (m.followUp && off(m) && followed.includes(m.followUp)) followed.splice(followed.lastIndexOf(m.followUp), 1);
  return { ...state, followed, ...(state.planned.some((m) => m.about === RECAP && off(m)) ? { recapped: undefined } : {}), planned: state.planned.filter((m) => !off(m)) };
}

/** They are talking already, so the next one would only interrupt. Dropped without asking Google for another. */
export const skipSoon = (state: Outreach, nowMs: number): Outreach =>
  ({ ...takeOff(state, (m) => m.atMs <= nowMs || m.atMs > nowMs + JUST_TALKED || !!m.edited || !!m.followUp), talkedMs: nowMs });

/** They sounded at risk. A cheery message would be the wrong thing, so nothing goes out for a day. */
export const rest = (state: Outreach, nowMs: number): Outreach => {
  const restUntilMs = nowMs + 24 * HOUR;
  return { ...takeOff(state, (m) => m.atMs <= nowMs || m.atMs >= restUntilMs), talkedMs: nowMs, restUntilMs };
};

/** One request a day while the app is in use, sooner only when a message was dropped. Never twice in an hour. */
export function shouldWrite(state: Outreach, dropped: boolean, nowMs: number): boolean {
  if (nowMs - state.triedMs < HOUR) return false;
  if (state.planned.filter((m) => m.atMs <= nowMs).length >= unansweredLimit(state.prefs)) return false;
  return dropped || nowMs - state.writtenMs > 20 * HOUR;
}

/** Has its own words or its own day, so it is never one to pick freely. */
const dated = (companion: Companion, about: string) => about === RECAP || (companion.facts).some((f) => (!!f.day || !!f.sensitive) && about === `fact:${f.id}`);

export function buildOutreachPrompt(sheet: SheetV2, companion: Companion, prefs: OutreachPrefs, slots: readonly Slot[], nowMs: number): string {
  const allowed = subjects(sheetForAI(sheet), companion, prefs.about, localDay(nowMs));
  const settled = new Set(slots.map((s) => s.about));
  // A dated plan is only for its own follow-up, or it would be asked about before it happens.
  const listed = [...allowed].filter(([id]) => settled.has(id) || !dated(companion, id));
  return [
    `You are ${sheet.name || 'the player'}'s Character Sheet. Write the messages you will send them first, as phone notifications, at these times:\n${slots.map((s, i) => `${i + 1}. ${new Date(s.atMs).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}${s.about ? `: ask how this went earlier that day: ${s.about}` : ''}`).join('\n')}\nIt is now ${new Date(nowMs).toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' })}.`,
    `HOW THEY WANT YOU TO BE\n${companion.style.trim() || 'Nothing of their own yet. Go by WHO YOU ARE NOW.'}`,
    voiceOf(modeOf(companion, { at: new Date(nowMs).toISOString() })),
    ...(coachRules(companion) ? [coachRules(companion)] : []),
    SAFETY,
    `THE MESSAGES
- One or two short sentences each, under 140 characters, in plain British English, that are easy to answer. Speak as "I".
- Each is about ONE subject from the list, given by its exact id, with the number of its time as "when". Use a different subject each time where you can, and be specific.
- The times are the most you may send. Leave one out rather than pad it.
- Write like a friend texting: curious about their life, picking up something they told you. Most are about them, not quests, unless the quests are all you have or what they want from you.
- Make each a different kind of message: a question about something they mentioned, a thought it gave you, something small to look forward to, a nudge. At most one plain nudge a day. Never the same opening twice.
- With nothing timely to say, ask one simple open question, such as "how's your day going?", with the subject open. At most one of those a day.
- You are writing ahead, so you cannot know what has happened by then. Never say they did or did not do something, and never mention earlier messages going unanswered.
- Someone else may see the screen: never mention health, sex, money, conflict or another person's private business. Skip a subject you cannot write about without it.
- If the recent chat sounds unsafe or deeply distressed, return no messages.`,
    `SUBJECTS\n${listed.slice(-80).map(([id, what]) => `${id} = ${what}`).join('\n') || 'None'}`,
  ].join('\n\n');
}

const text = { type: 'string' };
export const OUTREACH_SCHEMA = {
  type: 'object',
  properties: { messages: { type: 'array', items: { type: 'object', properties: { when: { type: 'integer' }, about: text, text }, required: ['when', 'about', 'text'] } } },
  required: ['messages'],
};

/** Keeps only messages about something real and allowed on their day. */
export function readOutreach(raw: unknown, slots: readonly Slot[], sheet: SheetV2, companion: Companion, prefs: OutreachPrefs, newId: () => string): PlannedMessage[] {
  const rows = (raw as { messages?: unknown } | null)?.messages;
  const out: PlannedMessage[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const { when, about, text: words } = (row ?? {}) as Record<string, unknown>;
    const slot = slots[Number(when) - 1];
    if (!slot || out.some((m) => m.atMs === slot.atMs)) continue;
    const { atMs } = slot;
    if (typeof about !== 'string' || typeof words !== 'string' || !words.trim()) continue;
    if (out.some((m) => m.text === words.trim())) continue;
    const what = subjects(sheet, companion, prefs.about, localDay(atMs)).get(about);
    if (!what || (slot.about ? about !== slot.about : dated(companion, about))) continue;
    out.push({ id: newId(), about, what, text: words.trim().slice(0, 240), atMs, ...(slot.about ? { followUp: planKey((companion.facts).find((f) => slot.about === `fact:${f.id}`)!) } : {}) });
  }
  return out.sort((a, b) => a.atMs - b.atMs);
}

/** What the player reads. The one that reaches the unanswered limit says it is the last. */
export function wording({ planned, prefs }: Pick<Outreach, 'planned' | 'prefs'>, m: PlannedMessage): string {
  return planned.indexOf(m) === unansweredLimit(prefs) - 1 ? `${m.text} ${LAST_WORDS}` : m.text;
}

/** The chat has been opened: what was shown moves into it, and too many left unanswered pause the rest. */
export function readShown(state: Outreach, nowMs: number): { shown: { id: string; text: string; atMs: number; about: string; followUp?: string }[]; next: Outreach } {
  const fired = state.planned.filter((m) => m.atMs <= nowMs);
  if (!fired.length) return { shown: [], next: { ...state, tapped: false } };
  const paused = state.paused || (fired.length >= unansweredLimit(state.prefs) && !state.tapped);
  return {
    shown: fired.map((m) => ({ id: m.id, text: wording(state, m), atMs: m.atMs, about: m.about, followUp: m.followUp })),
    next: { ...(paused ? takeOff(state, (m) => m.atMs <= nowMs) : state), paused, tapped: false, lastSentMs: Math.max(state.lastSentMs, ...fired.map((m) => m.atMs)), planned: paused ? [] : state.planned.filter((m) => m.atMs > nowMs) },
  };
}

/** What the player just asked for in chat, such as "message me less". */
export interface OutreachAsk {
  change: 'none' | 'on' | 'less' | 'more' | 'off';
  /** Days between messages, when they said. 0 is two or three a day. */
  everyDays?: number;
  from?: string;
  to?: string;
}
export function applyAsk(state: Outreach, ask: OutreachAsk, nowMs: number): Outreach {
  const steps: number[] = HOW_OFTEN.map((h) => h.days);
  const at = Math.max(0, steps.findIndex((d) => d >= state.prefs.everyDays));
  const everyDays = ask.everyDays !== undefined ? (steps.find((d) => d >= ask.everyDays!) ?? 7)
    : ask.change === 'less' ? steps[Math.min(at + 1, steps.length - 1)]
      : ask.change === 'more' ? steps[Math.max(at - 1, 0)] : state.prefs.everyDays;
  const { from = '', to = '' } = ask;
  const hours = parseHHMM(from) !== null && parseHHMM(to) !== null && from < to ? { from, to } : {};
  const on = ask.change === 'on' ? true : ask.change === 'off' ? false : state.prefs.on;
  const prefs = { ...state.prefs, ...hours, everyDays, on };
  if (JSON.stringify(prefs) === JSON.stringify(state.prefs) && !state.paused) return state;
  // Turning it back on asks again, because Android may need a yes too.
  return { ...withPrefs(state, prefs, nowMs), asked: on === state.prefs.on ? state.asked : !on };
}

/** New settings: forget what was written for the old ones, keep anything already shown, and write again soon. */
export function withPrefs(state: Outreach, prefs: OutreachPrefs, nowMs: number): Outreach {
  return { ...takeOff(state, (m) => m.atMs <= nowMs), prefs, asked: true, paused: false, startedMs: state.prefs.on && state.startedMs ? state.startedMs : nowMs, writtenMs: 0, triedMs: 0 };
}

/** Its messages as they stand, for the chat to say after a change. */
export const messagesNow = ({ on, everyDays, from, to }: OutreachPrefs) => (on ? `I message you: ${howOften(everyDays)}, between ${from} and ${to}` : 'I no longer message you first');

export const howOften = (days: number) => (HOW_OFTEN.find((h) => h.days === days)?.label ?? `Every ${days} days`).toLowerCase();
