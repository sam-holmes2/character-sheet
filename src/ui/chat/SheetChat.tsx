import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AISettings } from '../../adapters/ai';
import { describeSheetOperation } from '../../adapters/ai';
import { loadChat, saveChat, type LoggedMessage } from '../../adapters/chatLog';
import { loadCompanion, saveCompanion } from '../../adapters/companionStore';
import { askGemini } from '../../adapters/gemini';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { EMBLEMS } from '../../assets/artManifest';
import { buildSystemPrompt, describeOffer, HELLO, NEW_COMPANION, offerIsOnSheet, readSheetReply, recentMessages, REPLY_SCHEMA, STYLE_MAX, STYLE_PRESETS, type Companion } from '../../domain/companion';
import type { InboxEntry, SheetOperation, SheetV2 } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { KeySetup } from '../welcome/KeySetup';
import { SavedChats } from './SavedChats';
import '../welcome/quickstart.css';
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

const newId = () => crypto.randomUUID();
const message = (from: 'me' | 'ai', text: string, offered?: SheetOperation[]): LoggedMessage => ({
  id: newId(), from, text, at: new Date().toISOString(), ...(from === 'ai' ? { via: 'Gemini' } : {}), ...(offered?.length ? { offered } : {}),
});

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
  const [input, setInput] = useState(seedEntry?.text ?? seedText ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(true);
  const [notes, setNotes] = useState(false);
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const [lastAdded, setLastAdded] = useState<{ id: string; sheet: SheetV2 } | null>(null);
  const storage = useRef(new IndexedDbStorageAdapter());
  const log = useRef<HTMLDivElement>(null);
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
  const store = (id: string, m: LoggedMessage) => track(saveChat({ id, source: 'app', startedAt: m.at, messages: [m] }));

  const startChat = (current: Companion, interview: boolean) => {
    const id = newId();
    setChatId(id);
    setProblem('');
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
      setCompanion(mine);
      if (chat && mine.chatId) {
        setChatId(mine.chatId);
        setMessages(chat.messages);
        if (chat.messages.length === 1 && mine.interview === 'active') setOptions(STYLE_PRESETS.map((p) => p.label));
      } else {
        startChat(mine, mine.interview !== 'done');
      }
      setReady(true);
    })();
    return () => {
      live = false;
    };
    // Once per opening.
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

  /** Answers the last saved message. Safe to repeat: a failed turn adds nothing. */
  const answer = async (history: LoggedMessage[]) => {
    const id = chatIdRef.current;
    const mine = companionRef.current;
    setBusy(true);
    setProblem('');
    try {
      const raw = await askGemini(key, buildSystemPrompt(sheetRef.current, mine, todayIso), recentMessages(history), REPLY_SCHEMA);
      const r = readSheetReply(raw, sheetRef.current, todayIso);
      const reply = message('ai', r.reply, r.offers);
      store(id, reply);
      const said = history[history.length - 1];
      const now = companionRef.current;
      if (r.style || r.remember.length || (r.interviewDone && now.interview === 'active')) {
        keep({
          ...now,
          style: r.style || now.style,
          interview: r.interviewDone && now.chatId === id && now.interview === 'active' ? 'done' : now.interview,
          facts: [...now.facts, ...r.remember.filter((t) => !now.facts.some((f) => f.text === t)).map((text) => ({ id: newId(), text, at: said.at, chatId: id, said: said.text }))],
        });
      }
      if (chatIdRef.current !== id) return;
      setMessages([...history, reply]);
      setOptions(r.options);
    } catch (err) {
      if (chatIdRef.current === id) setProblem(err instanceof Error ? err.message : 'That did not work. Your place is saved.');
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
    const preset = messages.length === 1 && STYLE_PRESETS.find((p) => p.label === text);
    if (preset) keep({ ...companionRef.current, style: preset.style });
    void answer(next);
  };

  const accept = (m: LoggedMessage) => {
    const ops = (m.offered ?? []).filter((op) => !offerIsOnSheet(op, sheet));
    const batch: SheetOperation[] = [...ops];
    if (seedEntry) batch.push({ type: 'markInboxStatus', entryId: seedEntry.id, status: 'chatted', resolutionNote: ops.map((op) => describeSheetOperation(op, sheet)).join('; ') });
    const result = applyOperations(batch, todayIso);
    setAccepted((prev) => new Set(prev).add(m.id));
    setLastAdded({ id: m.id, sheet: result.sheet });
  };
  const takeBack = (id: string) => {
    undo();
    setLastAdded(null);
    setAccepted((prev) => new Set([...prev].filter((x) => x !== id)));
  };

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
                <button type="button" className="cs-btn" aria-pressed={notes} onClick={() => setNotes(!notes)}>{notes ? 'Back to chat' : 'About us'}</button>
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
            <AboutUs companion={companion} onChange={keep} />
            <button type="button" className="cs-btn" onClick={() => { setNotes(false); startChat(companionRef.current, true); }}>Interview me again</button>
            <button type="button" className="cs-btn" onClick={() => { if (window.confirm('Remove your Gemini key from this device? Your chats and notes stay.')) void useKey('', 'offline-triage').then(() => setNotes(false)); }}>
              Remove or change my key
            </button>
            <SavedChats saving={saved} />
          </div>
        ) : (
          <>
            <div className="cs-journal-log" ref={log} aria-live="polite">
              {messages.length === 0 ? <p className="cs-journal-empty">What’s on your mind?</p> : null}
              {messages.map((m) => {
                const offers = m.offered ?? [];
                const done = offers.length > 0 && (accepted.has(m.id) || offers.every((op) => offerIsOnSheet(op, sheet)));
                return (
                  <div key={m.id} className={`cs-journal-msg is-${m.from === 'me' ? 'user' : 'ai'}`}>
                    <p>{m.text}</p>
                    {offers.length ? (
                      <div className="cs-diff-preview cs-sheet-chat-offer">
                        <ul className="cs-diff-list">
                          {offers.map((op, i) => <li key={i}>{describeOffer(op, offers, sheet) ?? describeSheetOperation(op, sheet)}</li>)}
                        </ul>
                        <button type="button" className={`cs-btn ${done ? 'cs-btn-emerald' : 'cs-btn-gold'}`} disabled={done} onClick={() => accept(m)}>
                          {done ? 'On your sheet' : 'Put on my sheet'}
                        </button>
                        {done && lastAdded?.id === m.id && lastAdded.sheet === sheet ? (
                          <button type="button" className="cs-btn" onClick={() => takeBack(m.id)}>Undo</button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {busy ? <p className="cs-journal-typing">…</p> : null}
            </div>
            {problem ? <p role="alert" className="cs-card-error">{problem}</p> : null}
            {waiting ? <button type="button" className="cs-btn cs-btn-gold" onClick={() => void answer(messages)}>{problem ? 'Try again' : 'Carry on'}</button> : null}
            {saved ? null : <p role="alert" className="cs-card-error">This chat is not being saved on this device. Free up some space to keep it.</p>}
            {options.length && !busy ? (
              <div className="cs-sheet-chat-options" role="group" aria-label="Quick answers">
                {options.map((o) => <button key={o} type="button" className="cs-btn" onClick={() => send(o)}>{o}</button>)}
              </div>
            ) : null}
            <form className="cs-journal-input" onSubmit={(e: FormEvent) => { e.preventDefault(); send(input); }}>
              <GrowingTextarea value={input} aria-label="Chat message" placeholder="Say anything" onChange={(e) => setInput(e.target.value)} onSubmitKey={() => send(input)} />
              <button type="submit" className="cs-btn cs-btn-gold" disabled={!input.trim() || busy}>Send</button>
            </form>
            <p className="cs-sheet-chat-foot">Sent to Google. Saved on this device.</p>
          </>
        )}
      </div>
    </div>
  );
}

/** What shapes the chat, all of it the player's to read, change and remove. */
function AboutUs({ companion, onChange }: { companion: Companion; onChange: (next: Companion) => void }) {
  const [style, setStyle] = useState(companion.style);
  return (
    <section aria-label="About us">
      <label className="cs-quickstart-field">
        How I work with you
        <GrowingTextarea value={style} maxLength={STYLE_MAX} placeholder="Plain, friendly and quiet" onChange={(e) => setStyle(e.target.value)} onBlur={() => { if (style.trim() !== companion.style) onChange({ ...companion, style: style.trim() }); }} />
      </label>
      <div className="cs-sheet-chat-options" role="group" aria-label="Quick picks">
        {STYLE_PRESETS.map((p) => (
          <button key={p.label} type="button" className={`cs-btn ${style === p.style ? 'cs-btn-gold' : ''}`} aria-pressed={style === p.style} onClick={() => { setStyle(p.style); onChange({ ...companion, style: p.style }); }}>{p.label}</button>
        ))}
        <button type="button" className="cs-btn" disabled={!style} onClick={() => { setStyle(''); onChange({ ...companion, style: '' }); }}>Reset</button>
      </div>
      <h3>What I know about you</h3>
      <p>Things you told me that are not on your sheet. They go to Google with each message, so I remember them.</p>
      {companion.facts.length === 0 ? <p>Nothing yet.</p> : null}
      {companion.facts.map((f) => (
        <div key={f.id} className="cs-sheet-chat-fact">
          <GrowingTextarea value={f.text} aria-label="Something I know" onChange={(e) => onChange({ ...companion, facts: companion.facts.map((x) => (x.id === f.id ? { ...x, text: e.target.value } : x)) })} />
          <small>{new Date(f.at).toLocaleDateString([], { dateStyle: 'medium' })}. You said: “{f.said.length > 160 ? `${f.said.slice(0, 160)}…` : f.said}”</small>
          <button type="button" className="cs-btn" onClick={() => onChange({ ...companion, facts: companion.facts.filter((x) => x.id !== f.id) })}>Forget this</button>
        </div>
      ))}
      <p>If you are struggling, I am not the right help. Talk to someone you trust or your local emergency number. In the UK and Ireland, Samaritans are free on 116 123, day or night.</p>
      <p>Your chats and these notes are saved on this device, and Settings → Save a backup includes them. They are not in Google Drive sync yet.</p>
    </section>
  );
}
