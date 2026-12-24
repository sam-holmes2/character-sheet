import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { AISettings } from '../../adapters/ai';
import { describeSheetOperation } from '../../adapters/ai';
import { loadChat, saveChat, type LoggedMessage } from '../../adapters/chatLog';
import { loadCompanion, saveCompanion } from '../../adapters/companionStore';
import { answerChat, inNotification, cutOff, message, newId, type ToCarryOut } from '../../adapters/answerChat';
import { GeminiError } from '../../adapters/gemini';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { EMBLEMS } from '../../assets/artManifest';
import { asTapped, afterNotesEdit, describeOffer, HELLO, NEW_COMPANION, offerIsOnSheet, offerLines, onlyAdds, stillDoing, takesAway, withoutChat, yesToAdding, type Companion } from '../../domain/companion';
import { undoFromChat, type BeforeChat } from '../../domain/personality';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { comesFirst, helpFor } from '../../domain/emergency';
import { tapsFor } from '../../domain/longStretch';
import { addFacts, codeOf, noteAsked, isRisk, SITTING_GAP_MS, type Learned } from '../../domain/recall';
import { canMessageFirst, requestNativeNotifyPermission } from '../../adapters/nativeNotify';
import { allowQuestReminders, choosePopUps, type PopUps } from '../../adapters/notify';
import { announceReply, loadOutreach, moveShownToChat, notesEdited, SHEET_MESSAGE_EVENT, updateOutreach } from '../../adapters/outreach';
import { applyAsk, HOW_OFTEN, howOften, messagesNow, NEW_OUTREACH, rest, skipSoon, withPrefs, type Outreach, type OutreachPrefs } from '../../domain/outreach';
import type { InboxEntry, SheetOperation, SheetV2 } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { ScheduledMessages } from '../components/ScheduledMessages';
import { isUntouchedBlankSheet } from '../../domain/blankSheet';
import { KeySetup } from '../welcome/KeySetup';
import { openQuickstart } from '../welcome/Quickstart';
import { AboutUs } from './AboutUs';
import { ModePicker } from './ModePicker';
import { MODE_INFO, MODES, SHEETY, stayingGentle, withMode } from '../../domain/modes';
import { ROLE_ART } from '../format';
import { ChatHelp } from './ChatHelp';
import { ChatList } from './ChatList';
import { SavedChats } from './SavedChats';
import '../welcome/quickstart.css';
import { stickToEnd } from './stickToEnd';
import { dropDraft, keepDraft, readDraft } from '../useKeptDraft';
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
  const seed = seedEntry?.text ?? seedText ?? '';
  const [input, setInput] = useState(seed);
  /** Chats a reply is being written for. Another can be used meanwhile. */
  const [writing, setWriting] = useState<ReadonlySet<string>>(new Set());
  const busy = writing.has(chatId);
  /** The same, known at once, so two presses in the same moment ask once. */
  const asked = useRef(new Set<string>());
  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(true);
  const [page, setPage] = useState<'chat' | 'modes' | 'chats' | 'settings'>('chat');
  /** A message found by searching, to go to instead of the end. */
  const [found, setFound] = useState('');
  /** Unsent words from before, set aside while the box holds something brought from the Inbox. */
  const aside = useRef('');
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const [lastAdded, setLastAdded] = useState<{ id: string; sheet: SheetV2 } | null>(null);
  const [outreach, setOutreach] = useState<Outreach>(NEW_OUTREACH);
  const [blocked, setBlocked] = useState(false);
  const here = useRef(true);
  const storage = useRef(new IndexedDbStorageAdapter());
  /** Its personality and coaching note before its last reply changed them, for Undo. */
  const [before, setBefore] = useState<BeforeChat | null>(null);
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
    if (shown.length) setOptions(tapsFor(companionRef.current.facts, about, codeOf));
  };

  // Words not sent yet are kept for their chat, so closing this by accident loses nothing.
  useEffect(() => {
    if (!chatId) return;
    const unsent = [aside.current, input === seed ? '' : input].filter((t) => t.trim()).join('\n');
    if (unsent) keepDraft(`chat:${chatId}`, unsent);
    else dropDraft(`chat:${chatId}`);
  }, [chatId, input, seed]);

  const goTo = (id: string) => {
    // On first opening there is no chat to leave, and the box may already hold words brought from elsewhere.
    if (chatIdRef.current) {
      aside.current = '';
      setInput(readDraft<string>(`chat:${id}`) ?? '');
    }
    chatIdRef.current = id;
    setChatId(id);
    setShown(SHOWN);
    setFound('');
    setBefore(null);
    hardDay.current = false;
    setProblem('');
    setAsking(null);
    setOptions([]);
    setPage('chat');
  };

  const openChat = async (id: string, messageId = '') => {
    const chat = id === chatIdRef.current && !messageId ? undefined : await loadChat(id).catch(() => undefined);
    if (!chat) return setPage('chat');
    if (id !== chatIdRef.current) {
      goTo(id);
      const now = companionRef.current;
      keep({ ...now, chatId: id, interview: now.interview === 'active' ? 'none' : now.interview });
    }
    setMessages(chat.messages);
    const at = chat.messages.findIndex((m) => m.id === messageId);
    if (at >= 0) setShown(Math.max(SHOWN, chat.messages.length - at + 10));
    setFound(messageId);
    setUnread((prev) => new Set([...prev].filter((x) => x !== id)));
    setPage('chat');
  };

  const startChat = (current: Companion, interview: boolean) => {
    const id = newId();
    goTo(id);
    keep({ ...current, chatId: id, interview: interview ? 'active' : current.interview === 'active' ? 'none' : current.interview });
    if (interview) {
      const hello = message('ai', HELLO);
      store(id, hello);
      setMessages([hello]);
      setOptions([...MODES.map((m) => MODE_INFO[m].pick), SHEETY.pick]);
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
        const unsent = readDraft<string>(`chat:${mine.chatId}`) ?? '';
        if (seed) aside.current = unsent;
        else setInput((typed) => typed || unsent);
        setMessages(chat.messages);
        if (chat.messages.length === 1 && mine.interview === 'active') setOptions([...MODES.map((m) => MODE_INFO[m].pick), SHEETY.pick]);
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
    const it = found ? document.getElementById(`chat-${found}`) : null;
    if (it) it.scrollIntoView({ block: 'center' });
    else log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages, busy, ready, page, found]);

  const useKey = async (next: string, backend: 'byo-gemini' | 'offline-triage') => {
    const settings = (await storage.current.loadSettings<AISettings>()) ?? {};
    const landed = await storage.current.saveSettings<AISettings>({ ...settings, geminiKey: next, chatBackend: backend, provider: backend === 'byo-gemini' ? 'byo-gemini' : 'local-deterministic' });
    setKey(next);
    setProblem(landed === 'device' ? '' : next ? 'Your key is not saved on this device, so you will need to add it again next time.' : 'Your key could not be removed from this device. Try again, or delete it in Google AI Studio.');
  };

  /** What a reply asked for beyond its words. Runs once for each reply, even if the chat was closed meanwhile. */
  const carryOut = (id: string, reply: LoggedMessage, todo: ToCarryOut) => {
    let accepting = todo.addNow && chatIdRef.current === id;
    // The reminder is in the card too, so taking the card sets both, as one thing to undo.
    if (accepting) accepting = accept(reply, id);
    if (accepting) reply.tapped = true;
    if (todo.reminders.length) {
      if (!accepting) {
        sheetRef.current = applyOperations(todo.reminders, todayIso).sheet;
        setLastAdded({ id: reply.id, sheet: sheetRef.current });
      }
      const added = sheetRef.current;
      // Asking for a reminder is a yes to the notification it needs.
      if (canMessageFirst()) void allow().then(() => allowQuestReminders(added));
    }
    if (canMessageFirst()) {
      if (!here.current || document.hidden) {
        void announceReply(inNotification(reply, todo)).catch(() => undefined);
        // If the chat was closed and opened again meanwhile, it picks the reply up from here.
        if (!here.current) window.dispatchEvent(new Event(SHEET_MESSAGE_EVENT));
      }
      // A plan just saved or settled changes what is waiting on the phone.
      if (todo.learned) change((o) => o);
      if (todo.popUps) void setPopUps(todo.popUps);
      if (asksAboutMessages(todo.messaging)) {
        // Turning them on is a yes to the question Android asks, and a no there shows below.
        void loadOutreach().then((o) => (!o.prefs.on && applyAsk(o, todo.messaging, Date.now()).prefs.on ? allow() : undefined)).then(() => change((o) => applyAsk(o, todo.messaging, Date.now())), () => setSaved(false));
      }
    }
  };

  const messagingChanges = async ({ popUps, messaging }: Pick<ToCarryOut, 'popUps' | 'messaging'>) => {
    if (!canMessageFirst() || (!popUps && !asksAboutMessages(messaging))) return '';
    if (popUps) return `Pop-ups on your phone: ${[popUps.chat && 'chats', popUps.quests && 'quests', popUps.checkIns && 'check-ins'].filter(Boolean).join(', ') || 'none'}`;
    const now = await loadOutreach();
    const next = applyAsk(now, messaging, Date.now());
    return next === now ? '' : messagesNow(next.prefs);
  };

  /** Answers the last saved message. Safe to repeat: a failed turn adds nothing. */
  const answer = async (history: LoggedMessage[], justAdded = false, withKey = key) => {
    const id = chatIdRef.current;
    if (asked.current.has(id)) return;
    asked.current.add(id);
    setWriting((prev) => new Set(prev).add(id));
    try {
      const { reply, options: next, atRisk, hardDay: hard, personal, ask, before: was, companion: known } = await answerChat({
        key: withKey, chatId: id, history, todayIso, hardDay: hardDay.current, justAdded, sheet: () => sheetRef.current, companion: () => companionRef.current, saveReply: store, saveCompanion: keep, carryOut, messagingChanges, canMessage: canMessageFirst(),
      });
      // Written for a chat that was closed since: take on what it learned, so the next save does not undo it.
      if (known && known !== companionRef.current) {
        companionRef.current = known;
        setCompanion(known);
      }
      if (chatIdRef.current !== id) {
        setUnread((prev) => new Set(prev).add(id));
        return;
      }
      hardDay.current = hard;
      setBefore(was);
      setMessages((prev) => (prev.some((m) => m.id === reply.id) ? prev : [...prev, reply]));
      setOptions(next);
      // One question about something personal at a time: the offer itself is the ask.
      setAsking(ask.length && !atRisk && !personal ? { things: ask, said: history[history.length - 1] } : null);
    } catch (err) {
      if (chatIdRef.current === id) setProblem(err instanceof GeminiError ? `${err.message} Your message is saved.` : 'That did not work. Your message is saved. Try again.');
    } finally {
      asked.current.delete(id);
      setWriting((prev) => new Set([...prev].filter((x) => x !== id)));
    }
  };

  const send = (words: string) => {
    const text = words.trim();
    if (!text || busy || asked.current.has(chatId)) return;
    const mine = message('me', text);
    const next = [...messages, mine];
    store(chatId, mine);
    setMessages(next);
    setFound('');
    // A tapped suggestion leaves anything half written in the box.
    if (text === input.trim()) {
      setInput(aside.current);
      aside.current = '';
    }
    setOptions([]);
    setAsking(null);
    setBefore(null);
    // A plain yes to the card just above is the same as tapping it.
    const card = messages[messages.length - 1];
    const agreed = !!card && yesToAdding(messages, text, (card.offered ?? []).filter((op) => !offerIsOnSheet(op, sheetRef.current, card.tapped)), false, sheetRef.current);
    // Before the card, which may have something to say that must stay.
    setProblem('');
    const took = agreed && !!card && accept(card);
    void answer(next, took);
    if (canMessageFirst()) change((o) => (comesFirst(text) ? rest : skipSoon)(o, Date.now()));
  };

  const undoStyle = () => {
    if (before) keep(undoFromChat(companionRef.current, before, new Date().toISOString()));
    setBefore(null);
  };

  const rememberIt = () => {
    const now = companionRef.current;
    if (asking) keep({ ...now, facts: addFacts(now.facts, asking.things, { at: asking.said.at, chatId, said: asking.said.text, newId }) });
    setAsking(null);
  };

  const remember = (id: string, m: LoggedMessage, tapped: boolean) => {
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, tapped } : x)));
    store(id, { ...m, tapped });
  };
  const accept = (m: LoggedMessage, id = chatIdRef.current): boolean => {
    const now = sheetRef.current;
    const ops = (m.offered ?? []).filter((op) => !offerIsOnSheet(op, now, m.tapped)).map((op) => asTapped(op, now, new Date().toISOString()));
    const live = stillDoing(ops, now, todayIso);
    if (ops.length && !live.length) {
      setProblem('That did not change anything. What it was about may have been changed or removed since.');
      return false;
    }
    const lost = ops.filter((op) => !live.includes(op));
    setProblem(lost.length ? `Done, apart from: ${lost.map((op) => describeOffer(op, m.offered ?? [], now) ?? describeSheetOperation(op, now)).join('; ')}. That may have been changed or removed since.` : '');
    const batch: SheetOperation[] = [...live];
    if (seedEntry) batch.push({ type: 'markInboxStatus', entryId: seedEntry.id, status: 'chatted', resolutionNote: live.map((op) => describeSheetOperation(op, now)).join('; ') });
    const result = applyOperations(batch, todayIso);
    sheetRef.current = result.sheet;
    remember(id, m, true);
    setAccepted((prev) => new Set(prev).add(m.id));
    setLastAdded({ id: m.id, sheet: result.sheet });
    return true;
  };
  const takeBack = (id: string) => {
    undo();
    setLastAdded(null);
    const m = messages.find((x) => x.id === id);
    if (m?.tapped) remember(chatIdRef.current, m, false);
    setAccepted((prev) => new Set([...prev].filter((x) => x !== id)));
  };

  // Stays for the next few messages, and shows even if Google is slow, down or will not answer.
  const risks = companion.facts.filter(isRisk).map((f) => f.text);
  const recent = messages.slice(-8);
  const said = recent.filter((m) => m.from === 'me').map((m) => m.text);
  const known = { risks, playerName: sheet.name, spotted: recent.flatMap((m) => m.emergency ?? []) };
  const { help, atRisk: riskNow, abuse } = helpFor(said, known);
  const askToMessage = canMessageFirst() && !busy && !riskNow && !abuse && !help.reaction && !help.others.length && (outreach.paused || (!outreach.asked && messages.some((m) => m.from === 'me') && messages[messages.length - 1].from === 'ai'));
  // Who is really talking, which for a while after something hard is Support.
  const talking = stayingGentle(companion) ? 'support' as const : companion.mode;
  const who = talking ? MODE_INFO[talking] : SHEETY;
  const undoing = before?.mode !== undefined ? 'Mode' : before?.style === undefined ? 'Coaching note' : 'Personality';
  const waiting = messages.length > 0 && messages[messages.length - 1].from === 'me' && !busy;

  return (
    <div className="cs-backdrop is-center" role="dialog" aria-modal="true" aria-label="Chat" onClick={onClose}>
      <div className="cs-modal cs-modal-wide cs-journal cs-sheet-chat" onClick={(e) => e.stopPropagation()}>
        <header className={`cs-journal-head ${ready && key && page === 'chat' ? 'is-talking' : ''}`}>
          <div className="cs-sheet-chat-title">
            <img className="cs-portrait-frame" src={EMBLEMS.scrollLogo} alt="" />
            <h2 className="cs-journal-title">Your sheet</h2>
          </div>
          <div className="cs-journal-head-actions">
            {ready && key ? (
              <>
                {page === 'chat' ? (
                  <>
                    <button type="button" className="cs-btn cs-mode-now" aria-label={`Talking to ${who.name}. Change`} onClick={() => setPage('modes')}><img src={talking ? ROLE_ART[MODE_INFO[talking].name] : EMBLEMS.scrollLogo} alt="" />{who.name}</button>
                    <button type="button" className="cs-btn" aria-label={unread.size ? 'Chats, new reply' : undefined} onClick={() => setPage('chats')}>Chats{unread.size ? ' •' : ''}</button>
                    <button type="button" className="cs-btn" onClick={() => setPage('settings')}>Settings</button>
                  </>
                ) : <button type="button" className="cs-btn" onClick={() => setPage('chat')}>Back to chat</button>}
              </>
            ) : null}
            <button type="button" className="cs-btn" onClick={onClose} aria-label="Close chat">✕</button>
          </div>
        </header>

        {!ready ? null : !key ? (
          <div className="cs-sheet-chat-page">
            <KeySetup onReady={(k) => useKey(k, 'byo-gemini')} onSkip={onUseCommands}
              onQuickPicks={isUntouchedBlankSheet(sheet) ? () => { onClose(); openQuickstart(); } : undefined} />
          </div>
        ) : page === 'chats' ? (
          <ChatList current={chatId} unread={unread} onOpen={(id, m) => void openChat(id, m)} onNew={() => startChat(companionRef.current, false)} />
        ) : page === 'modes' ? (
          <div className="cs-sheet-chat-page">
            <p>Who do you want to talk to? It’s all still me. You can also say it in chat, such as “be Tank”.</p>
            <ModePicker now={companion} onPick={(mode) => { keep(withMode(companionRef.current, mode)); setPage('chat'); }} />
          </div>
        ) : page === 'settings' ? (
          <div className="cs-sheet-chat-page">
            <AboutUs companion={companion} onChange={editNotes} />
            {canMessageFirst() ? <ScheduledMessages /> : null}
            <button type="button" className="cs-btn" onClick={() => startChat(companionRef.current, true)}>Do the Quickstart again</button>
            <button type="button" className="cs-btn" onClick={() => { if (window.confirm('Remove your Gemini key from this device? Your chats and notes stay.')) void useKey('', 'offline-triage').then(() => setPage('chat')); }}>
              Remove or change my key
            </button>
            <SavedChats saving={saved} onDeleted={(id) => keep(withoutChat(companionRef.current, id))} />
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
                const done = offers.length > 0 && (accepted.has(m.id) || offers.every((op) => offerIsOnSheet(op, sheet, m.tapped)));
                // A reminder is set at once, so it is not among what still waits for a tap.
                const isSet = done ? [] : offers.filter((op) => (op.type === 'addQuest' || op.type === 'updateQuest') && offerIsOnSheet(op, sheet));
                const open = offers.filter((op) => !isSet.includes(op));
                const adds = onlyAdds(open, sheet);
                const removes = open.length > 0 && open.every(takesAway);
                return (
                  <Fragment key={m.id}>
                  {newSitting ? <p className="cs-sheet-chat-day">{dayLine(m.at)}</p> : null}
                  <div id={`chat-${m.id}`} className={`cs-journal-msg is-${m.from === 'me' ? 'user' : 'ai'}${m.id === found ? ' is-found' : ''}`}>
                    <p>{m.text}</p>
                    {m.app?.map((line) => <p key={line} className="cs-sheet-chat-app">{line}</p>)}
                    {m.open === 'workout' ? <button type="button" className="cs-btn" onClick={() => { onClose(); window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT)); }}>Open Workout</button> : null}
                    {offers.length ? (
                      <div className="cs-diff-preview cs-sheet-chat-offer">
                        {isSet.map((op, n) => <p key={n}>✓ {describeOffer(op, offers, sheet)}</p>)}
                        <ul className="cs-diff-list">
                          {offerLines(open, sheet, (op) => describeSheetOperation(op, sheet, todayIso)).map((line, i) => (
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
            <ChatHelp said={said} {...known} />
            {askToMessage ? <AskToMessage outreach={outreach} onPick={(pick) => void setPopUps(pick)} onAnswer={(prefs) => void setMessaging(prefs)} /> : null}
            {blocked ? <p role="alert" className="cs-card-error">Your phone is blocking my notifications, so messages and reminders only show in here. To get them, allow notifications in Settings here or in your phone’s settings.</p> : null}
            {problem ? <p role="alert" className="cs-card-error">{problem}</p> : null}
            {waiting ? <button type="button" className="cs-btn cs-btn-gold" onClick={() => { setProblem(''); void answer(messages); }}>{problem ? 'Try again' : 'Carry on'}</button> : null}
            {saved ? null : <p role="alert" className="cs-card-error">This chat is not being saved on this device. Free up some space to keep it.</p>}
            {before && !busy ? (
              <div className="cs-sheet-chat-options" role="status">
                <p>{undoing} updated</p>
                <button type="button" className="cs-btn" aria-label={`Undo ${undoing.toLowerCase()} change`} onClick={undoStyle}>Undo</button>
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
