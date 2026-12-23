/** CS-164: keeps the sheet's own messages written, scheduled on the phone and moved into the chat. */
import type { Companion } from '../domain/companion';
import { codeOf } from '../domain/recall';
import { normalizeNativeNotifyPrefs, type NativeNotifyPrefs } from '../domain/notificationPlan';
import { addFollowUps, addRecap, buildOutreachPrompt, DEFAULT_OUTREACH, NEW_OUTREACH, nextSlots, OUTREACH_SCHEMA, readOutreach, readShown, shouldWrite, stillWanted, withFresh, wording, type Outreach } from '../domain/outreach';
import type { SheetV2 } from '../domain/types';
import type { AISettings } from './ai';
import { inStore, readKey, saveChat, type LoggedMessage } from './chatLog';
import { loadCompanion } from './companionStore';
import { askGemini } from './gemini';
import { canMessageFirst, clearSheetMessages, getNativeNotifyPermission, scheduleSheetMessages, showReply } from './nativeNotify';
import { IndexedDbStorageAdapter } from './storage';

export const OUTREACH_KEY = 'outreach';
/** A message was tapped while the chat was already open. */
export const SHEET_MESSAGE_EVENT = 'cs:sheet-message';

const settings = new IndexedDbStorageAdapter();
const loadSettings = () => settings.loadSettings<AISettings & { nativeNotify?: Partial<NativeNotifyPrefs> }>();

/** A reply that popped up while they were away and has not been seen in the chat yet. */
const UNSEEN_REPLY = 'cs-chat-unseen';
/** The chat was just read, or a reply came while they were away. */
export const UNSEEN_EVENT = 'cs:chat-unseen';
/** Whether the chat holds something they have not seen. A notification may have been swiped away, or folded into a group. */
export async function hasUnseen(now: Date = new Date()): Promise<boolean> {
  return localStorage.getItem(UNSEEN_REPLY) !== null || (await loadOutreach()).planned.some((m) => m.atMs <= now.getTime());
}

/** One change at a time, so a message being written cannot undo a setting. Never held while Google answers. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

export async function loadOutreach(): Promise<Outreach> {
  const saved = { ...NEW_OUTREACH, ...(await readKey<Outreach>(OUTREACH_KEY)) };
  // A choice added since these were saved starts at its default.
  return { ...saved, prefs: { ...DEFAULT_OUTREACH, ...saved.prefs, about: { ...DEFAULT_OUTREACH.about, ...saved.prefs.about } } };
}
const save = (next: Outreach) => inStore('readwrite', (store) => {
  store.put(next, OUTREACH_KEY);
});

const usable = (s: Outreach, key: string | undefined) => s.prefs.on && s.asked && !s.paused && !!key;

async function putOnPhone(s: Outreach, on: boolean, nowMs: number, showWhenLocked: boolean): Promise<void> {
  const coming = on ? s.planned.filter((m) => m.atMs > nowMs) : [];
  await scheduleSheetMessages(
    coming.map((m) => ({ atMs: m.atMs, text: m.phone ?? wording(s, m) })),
    on ? s.planned.filter((m) => m.atMs <= nowMs) : [],
    showWhenLocked,
  );
}

/** Drops what is out of date, writes more when it is time, and makes the phone match. */
export async function refreshOutreach(sheet: SheetV2, now: Date = new Date()): Promise<void> {
  try {
    const nowMs = now.getTime();
    const plan = await inTurn(async () => {
      const state = await loadOutreach();
      if (!state.prefs.on && !state.planned.length) return null;
      const companion = await loadCompanion();
      const saved = await loadSettings();
      const key = saved?.geminiKey?.trim();
      const notify = normalizeNativeNotifyPrefs(saved?.nativeNotify);
      const on = usable(state, key) && (await getNativeNotifyPermission()) === 'granted';
      const planned = stillWanted(state, sheet, companion, nowMs);
      const write = on && shouldWrite(state, planned.length < state.planned.length, nowMs);
      const kept = { ...state, planned, ...(write ? { triedMs: nowMs } : {}) };
      const newId = () => crypto.randomUUID();
      const next = on ? addRecap(addFollowUps(kept, sheet, companion, notify, nowMs, newId), sheet, companion, notify, nowMs, newId) : kept;
      await save(next);
      await putOnPhone(next, on, nowMs, notify.showWhenLocked);
      if (!write || !key) return null;
      return { state: next, companion, key, notify, slots: nextSlots(next, companion, notify, nowMs) };
    });
    if (!plan?.slots.length) return;
    const { companion, key, notify, slots, state } = plan;
    // The short version holds nothing sensitive they have not agreed to keep.
    const last = [...(companion.summaries ?? [])].sort((a, b) => b.at.localeCompare(a.at))[0]?.text;
    const raw = await askGemini(key, buildOutreachPrompt(sheet, companion, state.prefs, slots, nowMs), [
      { from: 'me' as const, text: `${last ? `(Our last chat, in your words: ${last})\n` : ''}(The app is asking you to write your next messages now.)` },
    ], OUTREACH_SCHEMA);
    await inTurn(async () => {
      const latest = await loadOutreach();
      // Settings changed, or the chat was opened, while Google was answering: leave it for the next go.
      if (JSON.stringify([latest.prefs, latest.lastSentMs, latest.paused]) !== JSON.stringify([state.prefs, state.lastSentMs, state.paused])) return;
      const fresh = readOutreach(raw, slots, sheet, companion, latest.prefs, () => crypto.randomUUID());
      const next = withFresh(latest, fresh, nowMs);
      await save(next);
      await putOnPhone(next, true, nowMs, notify.showWhenLocked);
    });
  } catch {
    // Offline, over the limit or out of storage: messages already on the phone still arrive.
  }
}

/** Changes settings, then brings the phone into line without making the player wait for new messages. */
export async function updateOutreach(sheet: SheetV2, change: (now: Outreach) => Outreach): Promise<Outreach> {
  const next = await inTurn(async () => {
    const changed = change(await loadOutreach());
    await save(changed);
    return changed;
  });
  void refreshOutreach(sheet);
  return next;
}

let edited: ReturnType<typeof setTimeout> | undefined;
/** Their notes changed in Settings. Something forgotten comes off the phone at once; typing is waited for. */
export function notesEdited(before: Companion, after: Companion, sheet: SheetV2): void {
  if (!canMessageFirst()) return;
  clearTimeout(edited);
  edited = setTimeout(() => void refreshOutreach(sheet), after.facts.length < before.facts.length ? 0 : 2_000);
}

/** Pops up a reply they are not there to see. */
export async function announceReply(text: string): Promise<void> {
  if (!(await loadOutreach()).prefs.on) return;
  localStorage.setItem(UNSEEN_REPLY, '1');
  window.dispatchEvent(new Event(UNSEEN_EVENT));
  const saved = await loadSettings();
  await showReply(text, normalizeNativeNotifyPrefs(saved?.nativeNotify).showWhenLocked);
}

export function markTapped(): Promise<void> {
  return inTurn(async () => save({ ...(await loadOutreach()), tapped: true })).catch(() => undefined);
}

/** Saves shown messages in the chat first, then forgets them, so none can be lost in between. */
export function moveShownToChat(chatId: string, now: Date = new Date()): Promise<{ shown: LoggedMessage[]; about: string[]; next: Outreach }> {
  localStorage.removeItem(UNSEEN_REPLY);
  return inTurn(async () => {
    const { shown, next } = readShown(await loadOutreach(), now.getTime());
    const facts = shown.some((m) => m.followUp) ? (await loadCompanion()).facts : [];
    const about = facts.filter((f) => shown.some((m) => m.followUp && m.about === `fact:${f.id}`)).map(codeOf);
    const messages = shown.map((m): LoggedMessage => ({ id: m.id, from: 'ai', text: m.text, at: new Date(m.atMs).toISOString(), via: 'Gemini' }));
    if (messages.length) await saveChat({ id: chatId, source: 'app', startedAt: messages[0].at, messages });
    await save(next);
    await clearSheetMessages(shown);
    window.dispatchEvent(new Event(UNSEEN_EVENT));
    if (next.paused) await putOnPhone(next, false, now.getTime(), false);
    return { shown: messages, about, next };
  });
}
