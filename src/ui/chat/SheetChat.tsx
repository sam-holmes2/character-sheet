import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { AISettings } from '../../adapters/ai';
import { describeSheetOperation } from '../../adapters/ai';
import { loadChat, saveChat, type LoggedMessage } from '../../adapters/chatLog';
import { loadCompanion, saveCompanion } from '../../adapters/companionStore';
import { answerChat, cutOff, message, newId, type ToCarryOut } from '../../adapters/answerChat';
import { GeminiError } from '../../adapters/gemini';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { EMBLEMS } from '../../assets/artManifest';
import { afterNotesEdit, describeOffer, HELLO, NEW_COMPANION, offerIsOnSheet, offerLines, onlyAdds, soundsAtRisk, takesAway, yesToAdding, type Companion } from '../../domain/companion';
import { linesOf, STYLE_PRESETS, togglePreset, withStyle } from '../../domain/personality';
import { addFacts, noteAsked, SITTING_GAP_MS, type Learned } from '../../domain/recall';
import { canMessageFirst, requestNativeNotifyPermission } from '../../adapters/nativeNotify';
import { allowQuestReminders, choosePopUps, type PopUps } from '../../adapters/notify';
import { announceReply, loadOutreach, moveShownToChat, notesEdited, SHEET_MESSAGE_EVENT, updateOutreach } from '../../adapters/outreach';
import { applyAsk, HOW_OFTEN, howOften, NEW_OUTREACH, rest, skipSoon, withPrefs, type Outreach, type OutreachPrefs } from '../../domain/outreach';
import type { InboxEntry, SheetOperation, SheetV2 } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { ScheduledMessages } from '../components/ScheduledMessages';
import { KeySetup } from '../welcome/KeySetup';
import { AboutUs } from './AboutUs';
import { HelpNow } from './HelpNow';
import { SavedChats } from './SavedChats';
import '../welcome/quickstart.css';
import { stickToEnd } from './stickToEnd';
import './sheetChat.css';

const AI_CHAT_KEY = 'cs-ai-chat-v1';

/** Remembered outside the chat, so a player part-way through setting up comes back to it. */
export function aiChatWanted(): boolean {
  try {
    return localStorage.getItem(AI_CHAT_KEY) === '1';
  } catch {
    return false;
  }
}

export function wantAiChat(wanted: boolean): void {
  try {
    if (wanted) localStorage.setItem(AI_CHAT_KEY, '1');
    else localStorage.removeItem(AI_CHAT_KEY);
  } catch {
    /* storage unavailable: the chat still opens this time */
  }
}

const SHOWN = 60;
const dayLine = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
/** CS-164: the sheet itself, talking. Every message is saved before it is sent, so nothing loses its place. */
export function SheetChat({ seedText, seedEntry, onClose, onUseCommands }: {
  seedText?: string | null;
  seedEntry?: InboxEntry | null;
  onClose: () => void;
  onUseCommands: () => void;
}) {
  const { sheet, todayIso, applyOperations, undo } = useSheetStore();
  const [ready, setReady] = useState(false);
  const [key, setKey] = useState('');
  const [companion, setCompanion] = useState<Companion>(NEW_COMPANION);
  const [chatId, setChatId] = useState('');
  const [messages, setMessages] = useState<LoggedMessage[]>([]);
  const [options, setOptions] = useState<readonly string[]>([]);
  /** Sensitive things just said, waiting for a yes. Saying anything else means no. */
  const [asking, setAsking] = useState<{ things: Learned[]; said: LoggedMessage } | null>(null);
  /** Only the recent end is drawn, so typing stays quick in a chat of thousands. The rest is a tap away. */
  const [shown, setShown] = useState(SHOWN);
  const [input, setInput] = useState(seedEntry?.text ?? seedText ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(true);
  const [notes, setNotes] = useState(false);
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const [lastAdded, setLastAdded] = useState<{ id: string; sheet: SheetV2 } | null>(null);
  const [outreach, setOutreach] = useState<Outreach>(NEW_OUTREACH);
  const [blocked, setBlocked] = useState(false);
  const here = useRef(true);
  const storage = useRef(new IndexedDbStorageAdapter());
  /** Who it was before its last reply changed its personality, for Undo. */
  const [styleBefore, setStyleBefore] = useState<Companion | null>(null);
  const hardDay = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const logRef = useCallback((el: HTMLDivElement | null) => {
    log.current = el;
    return el ? stickToEnd(el) : undefined;
  }, []);
  const companionRef = useRef(companion);
  companionRef.current = companion;
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;

  const track = (work: Promise<unknown>) => void work.then(() => setSaved(true), () => setSaved(false));
  const keep = (next: Companion) => {
    companionRef.current = next;
    setCompanion(next);
    track(saveCompanion(next));
  };
  const editNotes = (edited: Companion) => {
    const before = companionRef.current;
    const next = afterNotesEdit(before, edited, sheetRef.current.name);
    companionRef.current = next;
    setCompanion(next);
    const kept = saveCompanion(next);
    track(kept);
    void kept.then(() => notesEdited(before, next, sheetRef.current), () => undefined);
  };
  const store = (id: string, m: LoggedMessage) => track(saveChat({ id, source: 'app', startedAt: m.at, messages: [m] }));

  const change = (fn: (now: Outreach) => Outreach) => track(updateOutreach(sheetRef.current, fn).then(setOutreach));
  /** Android's own question only ever follows a yes here. */
  const allow = () => requestNativeNotifyPermission().then((p) => setBlocked(p !== 'granted'));
  const setMessaging = async (prefs: OutreachPrefs) => {
    if (prefs.on) await allow();
    change((now) => withPrefs(now, prefs, Date.now()));
  };
  const setPopUps = async (pick: PopUps) => {
    if (pick.chat || pick.quests || pick.checkIns) await allow();
    track(choosePopUps(sheetRef.current, pick).then(setOutreach));
  };
  /** Anything it sent while the chat was closed joins the chat, ready for an answer. */
  const takeShown = async (id: string, aheadMs = 0) => {
    const { shown, about, next } = await moveShownToChat(id, new Date(Date.now() + aheadMs));
    setOutreach(next);
    if (about.length) keep({ ...companionRef.current, facts: noteAsked(companionRef.current.facts, about, new Date().toISOString()) });
    // Read back from what is saved: a reply may also have landed while the chat was closed.
    const saved = await loadChat(id);
    if (!saved || chatIdRef.current !== id) return;
    setMessages((prev) => (saved.messages.length > prev.length ? saved.messages : prev));
    if (shown.length) setOptions([]);
  };

  const startChat = (current: Companion, interview: boolean) => {
    const id = newId();
    chatIdRef.current = id;
    setChatId(id);
    setShown(SHOWN);
    setStyleBefore(null);
    hardDay.current = false;
    setProblem('');
    setAsking(null);
    keep({ ...current, chatId: id, interview: interview ? 'active' : current.interview === 'active' ? 'none' : current.interview });
    if (interview) {
      const hello = message('ai', HELLO);
      store(id, hello);
      setMessages([hello]);
      setOptions(STYLE_PRESETS.map((p) => p.label));
    } else {
      setMessages([]);
      setOptions([]);
    }
  };

  useEffect(() => {
    let live = true;
    void (async () => {
      const settings = await storage.current.loadSettings<AISettings>();
      const mine = await loadCompanion().catch(() => NEW_COMPANION);
      const chat = mine.chatId ? await loadChat(mine.chatId).catch(() => undefined) : undefined;
      if (!live) return;
      setKey(settings?.geminiKey ?? '');
      companionRef.current = mine;
      setCompanion(mine);
      if (chat && mine.chatId) {
        chatIdRef.current = mine.chatId;
        setChatId(mine.chatId);
        setMessages(chat.messages);
        if (chat.messages.length === 1 && mine.interview === 'active') setOptions(STYLE_PRESETS.map((p) => p.label));
      } else {
        startChat(mine, mine.interview !== 'done');
      }
      setReady(true);
      // Before anything it sent meanwhile joins the chat, so their message is still the last. A failure leaves "Try again".
      if (chat && settings?.geminiKey && cutOff(chat.messages, Date.now(), navigator.onLine)) await answer(chat.messages, false, settings.geminiKey);
      if (canMessageFirst()) await takeShown(chatIdRef.current).catch(() => undefined);
    })();
    return () => {
      live = false;
    };
    // Once per opening.
  }, []);

  useEffect(() => {
    here.current = true;
    const onMessage = () => {
      if (chatIdRef.current) void takeShown(chatIdRef.current).catch(() => undefined);
    };
    // While they are looking, a message goes straight into the chat just before it would pop up.
    const early = setInterval(() => {
      if (canMessageFirst() && !document.hidden && chatIdRef.current) void takeShown(chatIdRef.current, 40_000).catch(() => undefined);
    }, 20_000);
    window.addEventListener(SHEET_MESSAGE_EVENT, onMessage);
    return () => {
      here.current = false;
      clearInterval(early);
      window.removeEventListener(SHEET_MESSAGE_EVENT, onMessage);
    };
  }, []);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages, busy, ready, notes]);

  const useKey = async (next: string, backend: 'byo-gemini' | 'offline-triage') => {
    const settings = (await storage.current.loadSettings<AISettings>()) ?? {};
    await storage.current.saveSettings<AISettings>({ ...settings, geminiKey: next, chatBackend: backend, provider: backend === 'byo-gemini' ? 'byo-gemini' : 'local-deterministic' });
    setKey(next);
    setProblem('');
  };

  /** What a reply asked for beyond its words. Runs once for each reply, even if the chat was closed meanwhile. */
  const carryOut = (id: string, reply: LoggedMessage, todo: ToCarryOut) => {
    if (todo.reminders.length) {
      const added = applyOperations(todo.reminders, todayIso).sheet;
      sheetRef.current = added;
      setLastAdded({ id: reply.id, sheet: added });
      // Asking for a reminder is a yes to the notification it needs.
      if (canMessageFirst()) void allow().then(() => allowQuestReminders(added));
    }
    if (canMessageFirst()) {
      if (!here.current || document.hidden) {
        void announceReply(reply.text).catch(() => undefined);
        // If the chat was closed and opened again meanwhile, it picks the reply up from here.
        if (!here.current) window.dispatchEvent(new Event(SHEET_MESSAGE_EVENT));
      }
      // A plan just saved or settled changes what is waiting on the phone.
      if (todo.learned) change((o) => o);
      if (todo.popUps) void setPopUps(todo.popUps);
      if (asksAboutMessages(todo.messaging)) change((o) => applyAsk(o, todo.messaging, Date.now()));
    }
    if (todo.addNow && chatIdRef.current === id) accept(reply);
  };

  const messagingChanges = async ({ popUps, messaging }: Pick<ToCarryOut, 'popUps' | 'messaging'>) => {
    if (!canMessageFirst() || (!popUps && !asksAboutMessages(messaging))) return false;
    if (popUps) return true;
    const now = await loadOutreach();
    return applyAsk(now, messaging, Date.now()) !== now;
  };

  /** Answers the last saved message. Safe to repeat: a failed turn adds nothing. */
  const answer = async (history: LoggedMessage[], justAdded = false, withKey = key) => {
    const id = chatIdRef.current;
    setBusy(true);
    setProblem('');
    try {
      const { reply, options: next, atRisk, hardDay: hard, personal, ask, styleBefore: was, companion: known } = await answerChat({
        key: withKey, chatId: id, history, todayIso, hardDay: hardDay.current, justAdded, sheet: () => sheetRef.current, companion: () => companionRef.current, saveReply: store, saveCompanion: keep, carryOut, messagingChanges,
      });
      hardDay.current = hard;
      // Written for a chat that was closed since: take on what it learned, so the next save does not undo it.
      if (known && known !== companionRef.current) {
        companionRef.current = known;
        setCompanion(known);
      }
      if (chatIdRef.current !== id) return;
      setStyleBefore(was);
      setMessages((prev) => (prev.some((m) => m.id === reply.id) ? prev : [...prev, reply]));
      setOptions(next);
      // One question about something personal at a time: the offer itself is the ask.
      setAsking(ask.length && !atRisk && !personal ? { things: ask, said: history[history.length - 1] } : null);
    } catch (err) {
      if (chatIdRef.current === id) setProblem(err instanceof GeminiError ? `${err.message} Your message is saved.` : 'That did not work. Your message is saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const send = (words: string) => {
    const text = words.trim();
    if (!text || busy) return;
    const mine = message('me', text);
    const next = [...messages, mine];
    store(chatId, mine);
    setMessages(next);
    setInput('');
    setOptions([]);
    setAsking(null);
    setStyleBefore(null);
    const preset = messages.length === 1 && STYLE_PRESETS.find((p) => p.label === text);
    if (preset) keep(withStyle(companionRef.current, linesOf(companionRef.current.style).includes(preset.style) ? companionRef.current.style : togglePreset(companionRef.current.style, preset.style), mine.at));
    // A plain yes to the card just above is the same as tapping it.
    const card = messages[messages.length - 1];
    const agreed = !!card && yesToAdding(messages, text, (card.offered ?? []).filter((op) => !offerIsOnSheet(op, sheetRef.current)));
    if (agreed && card) accept(card);
    void answer(next, agreed);
    if (canMessageFirst()) change((o) => (soundsAtRisk(text) ? rest : skipSoon)(o, Date.now()));
  };

  const undoStyle = () => {
    // Puts the depth back too, for a note from before it had a line of its own.
    if (styleBefore) keep({ ...withStyle(companionRef.current, styleBefore.style, new Date().toISOString()), depth: styleBefore.depth });
    setStyleBefore(null);
  };

  const rememberIt = () => {
    const now = companionRef.current;
    if (asking) keep({ ...now, facts: addFacts(now.facts, asking.things, { at: asking.said.at, chatId, said: asking.said.text, newId }) });
    setAsking(null);
  };

  const accept = (m: LoggedMessage) => {
    const now = sheetRef.current;
    const ops = (m.offered ?? []).filter((op) => !offerIsOnSheet(op, now));
    const batch: SheetOperation[] = [...ops];
    if (seedEntry) batch.push({ type: 'markInboxStatus', entryId: seedEntry.id, status: 'chatted', resolutionNote: ops.map((op) => describeSheetOperation(op, now)).join('; ') });
    const result = applyOperations(batch, todayIso);
    sheetRef.current = result.sheet;
    setAccepted((prev) => new Set(prev).add(m.id));
    setLastAdded({ id: m.id, sheet: result.sheet });
  };
  const takeBack = (id: string) => {
    undo();
    setLastAdded(null);
    setAccepted((prev) => new Set([...prev].filter((x) => x !== id)));
  };

  const styleLine = styleBefore ? linesOf(companion.style).filter((l) => !linesOf(styleBefore.style).includes(l)).at(-1) : undefined;
  // Stays for the next few messages, and shows even if Google is slow, down or will not answer.
  const lately = messages.slice(-8).filter((m) => m.from === 'me').map((m) => m.text);
  const needsHelp = lately.some(soundsAtRisk);
  const askToMessage = canMessageFirst() && !busy && !needsHelp && (outreach.paused || (!outreach.asked && messages.some((m) => m.from === 'me') && messages[messages.length - 1].from === 'ai'));
  const waiting = messages.length > 0 && messages[messages.length - 1].from === 'me' && !busy;

  return (
    <div className="cs-backdrop is-center" role="dialog" aria-modal="true" aria-label="Chat" onClick={onClose}>
      <div className="cs-modal cs-modal-wide cs-journal cs-sheet-chat" onClick={(e) => e.stopPropagation()}>
        <header className="cs-journal-head">
          <div className="cs-sheet-chat-title">
            <img className="cs-portrait-frame" src={EMBLEMS.scrollLogo} alt="" />
            <h2 className="cs-journal-title">Your sheet</h2>
          </div>
          <div className="cs-journal-head-actions">
            {ready && key ? (
              <>
                <button type="button" className="cs-btn" aria-pressed={notes} onClick={() => setNotes(!notes)}>{notes ? 'Back to chat' : 'Settings'}</button>
                <button type="button" className="cs-btn" disabled={busy} onClick={() => { setNotes(false); startChat(companionRef.current, false); }}>New</button>
              </>
            ) : null}
            <button type="button" className="cs-btn" onClick={onClose} aria-label="Close chat">✕</button>
          </div>
        </header>

        {!ready ? null : !key ? (
          <div className="cs-sheet-chat-page">
            <KeySetup onReady={(k) => useKey(k, 'byo-gemini')} onSkip={onUseCommands} />
          </div>
        ) : notes ? (
          <div className="cs-sheet-chat-page">
            <AboutUs companion={companion} onChange={editNotes} />
            {canMessageFirst() ? <ScheduledMessages /> : null}
            <button type="button" className="cs-btn" onClick={() => { setNotes(false); startChat(companionRef.current, true); }}>Interview me again</button>
            <button type="button" className="cs-btn" onClick={() => { if (window.confirm('Remove your Gemini key from this device? Your chats and notes stay.')) void useKey('', 'offline-triage').then(() => setNotes(false)); }}>
              Remove or change my key
            </button>
            <SavedChats saving={saved} onDeleted={(id) => keep({ ...companionRef.current, summaries: companionRef.current.summaries?.filter((x) => x.chatId !== id) })} />
          </div>
        ) : (
          <>
            <div className="cs-journal-log" ref={logRef} aria-live="polite">
              {messages.length === 0 ? <p className="cs-journal-empty">What’s on your mind?</p> : null}
              {messages.length > shown ? <button type="button" className="cs-btn" onClick={() => setShown(shown + 200)}>Show earlier messages</button> : null}
              {messages.slice(-shown).map((m, i, all) => {
                const before = all[i - 1] ?? messages[messages.length - all.length - 1];
                const newSitting = before && Date.parse(m.at) - Date.parse(before.at) >= SITTING_GAP_MS;
                const offers = m.offered ?? [];
                const done = offers.length > 0 && (accepted.has(m.id) || offers.every((op) => offerIsOnSheet(op, sheet)));
                // A reminder is set at once, so it is not among what still waits for a tap.
                const isSet = done ? [] : offers.filter((op) => (op.type === 'addQuest' || op.type === 'updateQuest') && offerIsOnSheet(op, sheet));
                const open = offers.filter((op) => !isSet.includes(op));
                const adds = onlyAdds(open, sheet);
                const removes = open.length > 0 && open.every(takesAway);
                return (
                  <Fragment key={m.id}>
                  {newSitting ? <p className="cs-sheet-chat-day">{dayLine(m.at)}</p> : null}
                  <div className={`cs-journal-msg is-${m.from === 'me' ? 'user' : 'ai'}`}>
                    <p>{m.text}</p>
                    {offers.length ? (
                      <div className="cs-diff-preview cs-sheet-chat-offer">
                        {isSet.map((op, n) => <p key={n}>✓ {describeOffer(op, offers, sheet)}</p>)}
                        <ul className="cs-diff-list">
                          {offerLines(open, sheet, (op) => describeSheetOperation(op, sheet)).map((line, i) => (
                            <li key={i}>
                              {line.text}
                              {line.minions.length ? <ul>{line.minions.map((name, n) => <li key={n}>{name}</li>)}</ul> : null}
                            </li>
                          ))}
                        </ul>
                        {done ? null : <p className="cs-sheet-chat-waiting">{adds ? 'Not added yet' : removes ? 'Not removed yet' : 'Not changed yet'}</p>}
                        <button type="button" className={`cs-btn ${done ? 'cs-btn-emerald' : 'cs-btn-gold'}`} disabled={done} onClick={() => accept(m)}>
                          {adds ? (done ? 'On your sheet' : 'Tap to add') : done ? (removes ? 'Removed' : 'Done') : removes ? 'Tap to remove' : 'Tap to change'}
                        </button>
                        {lastAdded?.id === m.id && lastAdded.sheet === sheet ? (
                          <button type="button" className="cs-btn" onClick={() => takeBack(m.id)}>{done ? 'Undo' : 'Undo reminder'}</button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  </Fragment>
                );
              })}
              {busy ? <p className="cs-journal-typing" role="status">Writing<span aria-hidden="true">…</span></p> : null}
            </div>
            <HelpNow said={lately} />
            {askToMessage ? <AskToMessage outreach={outreach} onPick={(pick) => void setPopUps(pick)} onAnswer={(prefs) => void setMessaging(prefs)} /> : null}
            {blocked ? <p role="alert" className="cs-card-error">Your phone is blocking my notifications, so messages and reminders only show in here. To get them, allow notifications in Settings here or in your phone’s settings.</p> : null}
            {problem ? <p role="alert" className="cs-card-error">{problem}</p> : null}
            {waiting ? <button type="button" className="cs-btn cs-btn-gold" onClick={() => void answer(messages)}>{problem ? 'Try again' : 'Carry on'}</button> : null}
            {saved ? null : <p role="alert" className="cs-card-error">This chat is not being saved on this device. Free up some space to keep it.</p>}
            {styleBefore && !busy ? (
              <div className="cs-sheet-chat-options" role="status">
                <p>Personality updated{styleLine ? <>: “{styleLine}”</> : null}</p>
                <button type="button" className="cs-btn" aria-label="Undo personality change" onClick={undoStyle}>Undo</button>
              </div>
            ) : null}
            {asking && !busy ? (
              <div className="cs-sheet-chat-options" role="group" aria-label="Want me to remember that?">
                <p>Want me to remember that? I’d keep: {asking.things.map((t) => `“${t.text}”`).join(' ')}</p>
                <button type="button" className="cs-btn" onClick={rememberIt}>Yes, remember it</button>
                <button type="button" className="cs-btn" onClick={() => setAsking(null)}>No, leave it here</button>
              </div>
            ) : null}
            {options.length && !busy && !asking ? (
              <div className="cs-sheet-chat-options" role="group" aria-label="Quick answers">
                {options.map((o) => <button key={o} type="button" className="cs-btn" onClick={() => send(o)}>{o}</button>)}
              </div>
            ) : null}
            <form className="cs-journal-input" onSubmit={(e: FormEvent) => { e.preventDefault(); send(input); }}>
              <GrowingTextarea value={input} aria-label="Chat message" placeholder="Say anything" onChange={(e) => setInput(e.target.value)} onSubmitKey={() => send(input)} />
              {/* Tapping Send keeps the keyboard open for the next message. */}
              <button type="submit" className="cs-btn cs-btn-gold" disabled={!input.trim() || busy} onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}>Send</button>
            </form>
            <p className="cs-sheet-chat-foot">Sent to Google. Saved here.</p>
          </>
        )}
      </div>
    </div>
  );
}

/** Said once, early on, and again if several messages in a row went unanswered. */
const asksAboutMessages = (m: ToCarryOut['messaging']) => m.change !== 'none' || !!m.everyDays || !!m.from;

function AskToMessage({ outreach, onPick, onAnswer }: { outreach: Outreach; onPick: (pick: PopUps) => void; onAnswer: (prefs: OutreachPrefs) => void }) {
  const { prefs, paused } = outreach;
  const [pops, setPops] = useState<PopUps>({ chat: true, quests: true, checkIns: false });
  const tick = (key: keyof PopUps, label: string) => <label><input type="checkbox" checked={pops[key]} onChange={(e) => setPops({ ...pops, [key]: e.target.checked })} />{label}</label>;
  const less = HOW_OFTEN.find((h) => h.days > prefs.everyDays)?.days ?? prefs.everyDays;
  const pick = (label: string, next: Partial<OutreachPrefs>) => <button type="button" className="cs-btn" onClick={() => onAnswer({ ...prefs, on: true, ...next })}>{label}</button>;
  return (
    <section className="cs-diff-preview cs-sheet-chat-offer" aria-label="Messages from me">
      <p>{paused
        ? 'I sent you a few messages, then went quiet when you didn’t answer. What would you like now?'
        : 'What should I pop up on your phone for? Pick what suits how you’ll use me. Your phone will ask you to allow it, and the words stay hidden while it’s locked.'}</p>
      {paused ? null : (
        <div className="cs-scheduled">
          {tick('chat', `Chats: my replies, and a hello ${howOften(prefs.everyDays)} between ${prefs.from} and ${prefs.to}`)}
          {tick('quests', 'Quests: reminders for ones with a time')}
          {tick('checkIns', 'Check-ins: a nudge to rate how you feel')}
        </div>
      )}
      <div className="cs-sheet-chat-options">
        {paused
          ? <>{pick('Carry on', {})}{pick('Less often', { everyDays: less })}{pick('Stop', { on: false })}</>
          : <>
              <button type="button" className="cs-btn cs-btn-gold" onClick={() => onPick(pops)}>Sounds good</button>
              <button type="button" className="cs-btn" onClick={() => onPick({ chat: false, quests: false, checkIns: false })}>Not now</button>
            </>}
      </div>
    </section>
  );
}
