import { textSize } from '../textSize';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ByoGeminiAdapter,
  LocalDeterministicTriageAdapter,
  LocalLlmAdapter,
  describeSheetOperation,
  type AISettings,
} from '../../adapters/ai';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { EMBLEMS } from '../../assets/artManifest';
import { NOT_SURE, OTHER } from '../../domain/cardBridge';
import { stillDoing, takesAway } from '../../domain/chatChanges';
import {
  ACCOUNT_LABELS,
  ALIGN_SUBMODES,
  CHAT_BACKENDS,
  CHAT_BACKEND_LABELS,
  JOURNAL_LEADS,
  JOURNAL_MODES,
  MODE_INFO,
  SUBMODE_INFO,
  type AlignSubmode,
  type ChatBackendId,
  type CompactSheetContext,
  type ElementMode,
  type JournalAccountId,
  type JournalCard,
  type JournalFailure,
  type JournalLead,
  type JournalMessage,
  type JournalMode,
  type JournalReply,
  type LocalLlmConfig,
} from '../../domain/journalModes';
import { STILL_AT_RISK_REPLY } from '../../domain/atRisk';
import { comesFirst, helpFirst, privateName } from '../../domain/emergency';
import { NO_KEY, noKeyReply, plainAdds, plainRequest, whatICanDo } from '../../domain/noKeyChat';
import type { InboxEntry, SheetOperation, SheetV2 } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { EditorPopout } from '../components/EditorPopout';
import { useEscapeClose } from '../components/useEscapeClose';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { useCapabilities } from '../capabilities';
import { aiChatWanted, SheetChat, wantAiChat } from './SheetChat';
import { ChatHelp, RealPeople } from './ChatHelp';
import { SavedChats, useSavedChats } from './SavedChats';
import { dropDraft, keepDraft, readDraft } from '../useKeptDraft';
import { answers } from '../../domain/checkIn';
import { asksForWorkout, builderStart } from '../../domain/chatWorkout';
import { OPEN_WORKOUT_EVENT, type OpenWorkout } from '../../domain/workout';

/**
 * CS-52 / CS-70 unified Chat & private Journal.
 * Transcripts live in the local journal vault (written by the loopback bridge) or, without that
 * bridge, in this device's chat log (adapters/chatLog.ts). Never written into the sheet. Sheet updates are proposed as diff cards
 * (auto-applied when Auto-apply is on, or confirmed with Apply) with one-step Undo.
 */

interface JournalChatProps {
  open: boolean;
  card: JournalCard | null;
  seedEntry?: InboxEntry | null;
  seedText?: string | null;
  onOpenSettings?: () => void;
  onClose: () => void;
}

interface ShownMessage extends JournalMessage {
  id: string;
  account?: JournalAccountId;
  backendLabel?: string;
  loggedOnly?: boolean;
  proposedOps?: SheetOperation[];
  /** With no AI key: ends with the way to set chat up. */
  setUp?: boolean;
  applied?: boolean;
}

interface ChatSession {
  id: string;
  mode: JournalMode;
  sub: AlignSubmode;
  lead: JournalLead;
  shownLens: ElementMode | null;
  messages: ShownMessage[];
  card: JournalCard | null;
  cardNote: string;
  proposed: { option: string; note?: string } | null;
  confirming: { option: string; note?: string } | null;
  recorded: string | null;
  seedEntry: InboxEntry | null;
  input: string;
  busy: boolean;
  error: string;
  /** The last message got no answer, so it can be sent again. */
  sendFailed: boolean;
  handoff: string | null;
  handedOff: boolean;
}

const DEFAULT_MODE_KEY = 'cs.journal.defaultMode';
const LEAD_KEY = 'cs.journal.lead';
const AUTO_APPLY_KEY = 'cs.journal.autoApply';

const LEAD_LABELS: Record<JournalLead, string> = {
  log: 'Log only',
  you: 'You lead',
  ai: 'AI leads',
};

const newSessionId = () => `j_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function loadDefaultMode(): JournalMode {
  const v = localStorage.getItem(DEFAULT_MODE_KEY) as JournalMode | null;
  return v && JOURNAL_MODES.includes(v) ? v : 'auto';
}

function loadDefaultLead(): JournalLead {
  const v = localStorage.getItem(LEAD_KEY) as JournalLead | null;
  return v && JOURNAL_LEADS.includes(v) ? v : 'you';
}

function loadAutoApply(): boolean {
  const v = localStorage.getItem(AUTO_APPLY_KEY);
  return v === null ? true : v === 'true';
}

function createSession(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: newSessionId(),
    mode: loadDefaultMode(),
    sub: 'open',
    lead: loadDefaultLead(),
    shownLens: null,
    messages: [],
    card: null,
    cardNote: '',
    proposed: null,
    confirming: null,
    recorded: null,
    seedEntry: null,
    input: '',
    busy: false,
    error: '',
    sendFailed: false,
    handoff: null,
    handedOff: false,
    ...overrides,
  };
}

function resolveChatBackend(s?: AISettings | null, canJournalChat = false): ChatBackendId {
  if (s?.chatBackend && CHAT_BACKENDS.includes(s.chatBackend)) {
    if (!canJournalChat && (s.chatBackend === 'personal-claude' || s.chatBackend === 'codex')) {
      return 'offline-triage';
    }
    return s.chatBackend;
  }
  if (s?.provider === 'byo-gemini') return 'byo-gemini';
  if (s?.provider === 'local-deterministic' && !canJournalChat) return 'offline-triage';
  return canJournalChat ? 'personal-claude' : 'offline-triage';
}

function buildSheetContext(sheet: SheetV2, todayIso: string): CompactSheetContext {
  return {
    todayIso,
    name: sheet.name,
    mainQuest: sheet.mainQuest.title
      ? { title: sheet.mainQuest.title, ...(sheet.mainQuest.nextStep ? { nextStep: sheet.mainQuest.nextStep } : {}) }
      : undefined,
    quests: sheet.quests.map((q) => ({
      id: q.id,
      kind: q.kind,
      title: q.title,
      ...(q.dueTime ? { dueTime: q.dueTime } : {}),
      ...(q.daysOfWeek?.length ? { daysOfWeek: q.daysOfWeek } : {}),
      ...(q.priority ? { priority: q.priority } : {}),
      doneToday: q.completedDates.includes(todayIso),
    })),
    skills: sheet.skills.map((s) => ({
      id: s.id,
      name: s.name,
      className: s.className,
      mastery: s.mastery,
    })),
    enemies: sheet.enemies.map((e) => ({
      id: e.id,
      name: e.name,
      rank: e.rank,
      hp: e.hp,
    })),
    checkIn: answers(sheet),
  };
}

function sessionTabLabel(s: ChatSession, idx: number, playerName: string): string {
  // Someone they fear may be looking, so nothing they said, or a card or thought it came from, names the chat.
  if (privateName([s.card?.title ?? '', s.cardNote, ...s.messages.filter((m) => m.role === 'user').map((m) => m.text)], { playerName })) return `Chat ${idx + 1}`;
  if (s.card?.title) {
    return s.card.title.length > 26 ? `${s.card.title.slice(0, 25)}…` : s.card.title;
  }
  const first = s.messages.find((m) => m.text.trim())?.text.trim();
  if (first) {
    return first.length > 24 ? `${first.slice(0, 23)}…` : first;
  }
  return `Chat ${idx + 1}`;
}

/** Stays for the next few messages, and shows whatever answers them, or if nothing can. */
const lately = (s: ChatSession) => [s.cardNote, ...s.messages.slice(-8).filter((m) => m.role === 'user').map((m) => m.text)];

const UNSENT = 'chat:commands';

export function JournalChat({ open, card, seedEntry, seedText, onOpenSettings, onClose }: JournalChatProps) {
  const { sheet, todayIso, applyOperations, canUndo, undo, getLatestSheet } = useSheetStore();
  const caps = useCapabilities();
  const storageRef = useRef(new IndexedDbStorageAdapter());

  const initialSessionRef = useRef<ChatSession | null>(null);
  if (!initialSessionRef.current) initialSessionRef.current = createSession({ input: readDraft<string>(UNSENT) ?? '' });
  const [sessions, setSessions] = useState<ChatSession[]>(() => [initialSessionRef.current!]);
  // Words not sent yet outlast a reload. A note as it came from the Inbox is still there anyway.
  const unsent = sessions.filter((s) => s.input.trim() && s.input.trim() !== s.seedEntry?.text.trim()).map((s) => s.input).join('\n');
  useEffect(() => {
    if (unsent) keepDraft(UNSENT, unsent);
    else dropDraft(UNSENT);
  }, [unsent]);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => initialSessionRef.current!.id);

  const [backend, setBackend] = useState<ChatBackendId>(() => (caps.journalChat ? 'personal-claude' : 'offline-triage'));
  const [geminiKey, setGeminiKey] = useState('');
  const [localLlm, setLocalLlm] = useState<LocalLlmConfig>({});
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [sheetChat, setSheetChat] = useState(false);
  const [accounts, setAccounts] = useState<{ id: JournalAccountId; state: string; ok: boolean }[] | null>(null);
  const [savedDefault, setSavedDefault] = useState<JournalMode>(loadDefaultMode);
  const [autoApply, setAutoApply] = useState<boolean>(loadAutoApply);

  const cardIdRef = useRef<string | null>(null);
  const seedAppliedRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const autoOpenedIdsRef = useRef(new Set<string>());

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  /** Chats waiting for an answer. Known at once, unlike `busy`, so two quick presses send one message. */
  const sendingRef = useRef(new Set<string>());
  const backendRef = useRef(backend);
  backendRef.current = backend;
  const geminiKeyRef = useRef(geminiKey);
  geminiKeyRef.current = geminiKey;
  const localLlmRef = useRef(localLlm);
  localLlmRef.current = localLlm;
  const autoApplyRef = useRef(autoApply);
  autoApplyRef.current = autoApply;

  const active = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  // The Mac's journal vault keeps its own transcripts; every other install keeps them on the device.
  const saving = useSavedChats(sessions, !caps.journalChat);
  // With no AI and no Mac, the modes, leads and backends do nothing, so they are not shown.
  const noKey = backend === 'offline-triage' && !caps.journalChat && !active.card;
  const lastSaid = active.messages.filter((m) => m.role === 'ai').at(-1);
  const setUpChat = () => { wantAiChat(true); setSheetChat(true); };

  const savingRef = useRef(saving);
  savingRef.current = saving;

  const [more, setMore] = useState(false);
  // One listener for both, or Escape would close the pop-out and the chat behind it together.
  useEscapeClose(open, () => (more ? setMore(false) : onClose()));
  useEffect(() => { if (!open) setMore(false); }, [open]);

  const updateSession = (id: string, fn: (s: ChatSession) => ChatSession) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? fn(s) : s)));
  };

  // A new card starts or switches to a session with that card as its header.
  useEffect(() => {
    if (!open) return;
    const id = card?.id ?? null;
    if (id !== cardIdRef.current) {
      cardIdRef.current = id;
      if (card) {
        const existing = sessionsRef.current.find((s) => s.card?.id === card.id);
        if (existing) {
          setActiveSessionId(existing.id);
        } else {
          const cur = sessionsRef.current;
          const fresh = createSession({ card, cardNote: card.note ?? '' });
          if (cur.length === 1 && cur[0].messages.length === 0 && !cur[0].card && !cur[0].seedEntry && !cur[0].input.trim() && !cur[0].busy) {
            setSessions([fresh]);
          } else {
            setSessions((prev) => [...prev, fresh]);
          }
          setActiveSessionId(fresh.id);
        }
      }
    }
  }, [open, card]);

  // Seed input when opened from Check-in "Save & Chat" or Inbox "Chat".
  useEffect(() => {
    if (!open) {
      seedAppliedRef.current = null;
      return;
    }
    const seedKey = seedEntry ? `entry:${seedEntry.id}` : seedText ? `text:${seedText}` : null;
    if (!seedKey || seedKey === seedAppliedRef.current) return;
    seedAppliedRef.current = seedKey;
    const text = seedEntry ? seedEntry.text : (seedText ?? '');
    const cur = sessionsRef.current;
    const currentActive = cur.find((s) => s.id === activeSessionId) ?? cur[0];
    // Something half written keeps its own chat.
    if (currentActive && currentActive.messages.length === 0 && !currentActive.card && !currentActive.busy && !currentActive.input.trim()) {
      updateSession(currentActive.id, (s) => ({
        ...s,
        seedEntry: seedEntry ?? null,
        input: text,
      }));
    } else {
      const fresh = createSession({ seedEntry: seedEntry ?? null, input: text });
      setSessions((prev) => [...prev, fresh]);
      setActiveSessionId(fresh.id);
    }
  }, [open, seedEntry, seedText, activeSessionId]);

  // Load saved backend, Gemini key, and Local LLM config from IndexedDB whenever Chat opens.
  useEffect(() => {
    if (!open) {
      setSettingsLoaded(false);
      return;
    }
    let cancelled = false;
    void storageRef.current.loadSettings<AISettings>().then((s) => {
      if (cancelled) return;
      setBackend(resolveChatBackend(s, import.meta.env.DEV && caps.journalChat));
      setGeminiKey(s?.geminiKey ?? '');
      setSheetChat(!caps.journalChat && (aiChatWanted() || s?.chatBackend === 'byo-gemini'));
      setLocalLlm({
        kind: s?.localLlmKind,
        baseUrl: s?.localLlmUrl,
        model: s?.localLlmModel,
      });
      setSettingsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [open, caps.journalChat]);

  useEffect(() => {
    if (!open || !import.meta.env.DEV || !caps.journalChat) return;
    void fetch('/__journal-chat', { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      .then((r) => r.json())
      .then((b: { accounts?: { id: JournalAccountId; state: string; ok: boolean }[] }) => setAccounts(b.accounts ?? null))
      .catch(() => setAccounts(null));
  }, [open, caps.journalChat]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [active.id, active.messages, active.busy]);

  /** Anything that takes something away waits for a tap, whatever the switch says. */
  const mayApplyNow = (ops: readonly SheetOperation[]) => ops.length > 0 && autoApplyRef.current && !ops.some((op) => takesAway(op) || op.type === 'discardWorkout' || op.type === 'resetLevel');
  /** Whether it changed anything. The Inbox note it came from stays waiting when it did not. */
  const applyBatch = (ops: SheetOperation[], targetSeedEntry: InboxEntry | null): boolean => {
    const live = stillDoing(ops, getLatestSheet(), todayIso);
    if (!live.length) return false;
    const batch: SheetOperation[] = [...live];
    if (targetSeedEntry) {
      batch.push({
        type: 'markInboxStatus',
        entryId: targetSeedEntry.id,
        status: 'chatted',
        resolutionNote: live.map((op) => describeSheetOperation(op, sheet, todayIso)).join('; '),
      });
    }
    applyOperations(batch, todayIso);
    return true;
  };

  const applyProposedOps = (targetSessionId: string, msgId: string, ops: SheetOperation[], targetSeedEntry: InboxEntry | null) => {
    if (!applyBatch(ops, targetSeedEntry)) {
      updateSession(targetSessionId, (s) => ({ ...s, error: 'That did not change anything. What it was about may have been changed or removed since.' }));
      return;
    }
    updateSession(targetSessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.id === msgId ? { ...m, applied: true } : m)),
    }));
  };

  const send = async (
    targetSessionId: string,
    history: ShownMessage[],
    opts: { mode?: JournalMode; sub?: AlignSubmode; lead?: JournalLead } = {},
  ) => {
    const targetSession = sessionsRef.current.find((s) => s.id === targetSessionId);
    if (!targetSession || sendingRef.current.has(targetSessionId)) return;
    sendingRef.current.add(targetSessionId);
    const activeLead = opts.lead ?? targetSession.lead;
    const activeMode = opts.mode ?? targetSession.mode;
    const activeSub = opts.sub ?? targetSession.sub;
    const activeBackend = backendRef.current;
    const activeLocalLlm = localLlmRef.current;
    const activeGeminiKey = geminiKeyRef.current;
    // Someone at risk gets help first: no commands are looked for, and nothing they say changes the sheet.
    const said = [...history].reverse().find((m) => m.role === 'user')?.text ?? '';
    const urgent = helpFirst(said);
    const stillNeedsHelp = history.slice(-8).some((m) => m.role === 'user' && comesFirst(m.text));

    updateSession(targetSessionId, (s) => ({
      ...s,
      busy: true,
      error: '',
      handoff: null,
      handedOff: false,
    }));

    try {
      // 1. Log-only mode: zero AI tokens, save straight to the local journal vault.
      if (activeLead === 'log') {
        if (!import.meta.env.DEV || !caps.journalChat) {
          updateSession(targetSessionId, (s) => ({
            ...s,
            error: 'Local journal logging requires the local dev plugin. Switch to Offline Smart Triage for local sheet edits.',
          }));
          return;
        }
        const r = await fetch('/__journal-chat', {
          signal: AbortSignal.timeout(20_000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: targetSessionId,
            mode: activeMode,
            sub: activeSub,
            lead: 'log',
            messages: history.map(({ role, text, mode: m }) => ({ role, text, mode: m })),
            card: targetSession.card
              ? { ...targetSession.card, note: targetSession.cardNote.trim() || targetSession.card.note }
              : undefined,
          }),
        });
        const body = (await r.json()) as JournalReply | JournalFailure;
        if (!body.ok) {
          updateSession(targetSessionId, (s) => ({ ...s, error: body.error }));
          return;
        }
        if (!body.saved) {
          updateSession(targetSessionId, (s) => ({
            ...s,
            error: 'Could not save to Google Drive. Check that Drive is mounted.',
          }));
          return;
        }
        updateSession(targetSessionId, (s) => ({
          ...s,
          messages: s.messages.map((m, idx) => (idx === s.messages.length - 1 ? { ...m, loggedOnly: true } : m)),
        }));
        return;
      }

      // 2. Client-side backends (Offline Smart Triage or BYO Gemini for non-journal sheet commands).
      if (activeBackend === 'offline-triage' || activeBackend === 'byo-gemini') {
        const lastUser = [...history].reverse().find((m) => m.role === 'user');
        if (!lastUser) {
          updateSession(targetSessionId, (s) => ({
            ...s,
            error:
              activeBackend === 'offline-triage'
                ? 'Offline Smart Triage needs a command like "add quest testing" or "rest 80".'
                : 'Gemini BYO is for sheet commands; type a command or switch to Personal Claude / Codex / Local LLM in Settings.',
          }));
          return;
        }
        if (urgent) {
          updateSession(targetSessionId, (s) => ({ ...s, messages: [...s.messages, { id: `a-${Date.now()}`, role: 'ai', text: urgent }] }));
          return;
        }
        // CS-51: with no AI to ask, the builder does it.
        if (activeBackend === 'offline-triage' && !stillNeedsHelp && asksForWorkout(lastUser.text)) {
          updateSession(targetSessionId, (s) => ({ ...s, messages: [...s.messages, { id: `a-${Date.now()}`, role: 'ai', text: 'Tick what you have in Workout, and it builds one for you.' }] }));
          onClose();
          window.dispatchEvent(new CustomEvent<OpenWorkout>(OPEN_WORKOUT_EVENT, { detail: { build: true, ...builderStart(lastUser.text) } }));
          return;
        }
        if (activeBackend === 'offline-triage' && !caps.journalChat && !targetSession.card) {
          const adds = plainAdds(lastUser.text, sheet, todayIso);
          const saidBefore = history.filter((m) => m.role === 'ai').map((m) => m.text);
          const read = adds.length ? null : await new LocalDeterministicTriageAdapter(() => todayIso).proposeSheetOperations(plainRequest(lastUser.text), sheet);
          const ops = read ? read.operations : adds;
          const onlyAdds = ops.every((op) => /^add|^upsert/.test(op.type));
          const answer = ops.length
            ? (onlyAdds ? (ops.length > 1 ? NO_KEY.readyMany : NO_KEY.ready) : NO_KEY.change) + (read?.cannot ? ` ${read.cannot}` : '')
            : stillNeedsHelp ? STILL_AT_RISK_REPLY : read?.cannot ? read.cannot : whatICanDo(lastUser.text, saidBefore) ?? noKeyReply(savingRef.current, saidBefore);
          updateSession(targetSessionId, (s) => ({
            ...s,
            messages: [...s.messages, { id: `a-${Date.now()}`, role: 'ai', text: answer, setUp: !stillNeedsHelp, proposedOps: ops.length ? ops : undefined }],
          }));
          return;
        }
        const adapter =
          activeBackend === 'byo-gemini'
            ? new ByoGeminiAdapter({ apiKey: activeGeminiKey })
            : new LocalDeterministicTriageAdapter(() => todayIso);
        const proposal = await adapter.proposeSheetOperations(lastUser.text, sheet);
        const hasOps = proposal.operations.length > 0;
        const shouldAutoApply = hasOps && mayApplyNow(proposal.operations) && applyBatch(proposal.operations, targetSession.seedEntry);
        updateSession(targetSessionId, (s) => ({
          ...s,
          messages: [
            ...s.messages,
            {
              id: `a-${Date.now()}`,
              role: 'ai',
              text: hasOps || !stillNeedsHelp ? proposal.reply : STILL_AT_RISK_REPLY,
              backendLabel: CHAT_BACKEND_LABELS[activeBackend],
              proposedOps: hasOps ? proposal.operations : undefined,
              applied: shouldAutoApply,
            },
          ],
        }));
        return;
      }

      // 3. Standalone Local LLM adapter directly to loopback Ollama / LM Studio.
      if (activeBackend === 'local-llm' && (!import.meta.env.DEV || !caps.journalChat)) {
        const adapter = new LocalLlmAdapter({
          kind: activeLocalLlm.kind,
          baseUrl: activeLocalLlm.baseUrl,
          model: activeLocalLlm.model,
        });
        const res = await adapter.chatTurn(
          history.map(({ role, text }) => ({ role, text })),
          sheet,
        );
        const hasOps = !urgent && res.operations.length > 0;
        const shouldAutoApply = hasOps && mayApplyNow(res.operations) && applyBatch(res.operations, targetSession.seedEntry);
        const modelTag = activeLocalLlm.model?.trim() || (activeLocalLlm.kind === 'openai-compat' ? 'local-model' : 'qwen2.5:7b');
        updateSession(targetSessionId, (s) => ({
          ...s,
          messages: [
            ...s.messages,
            {
              id: `a-${Date.now()}`,
              role: 'ai',
              text: res.reply,
              backendLabel: `Local LLM (${modelTag})`,
              proposedOps: hasOps ? res.operations : undefined,
              applied: shouldAutoApply,
            },
          ],
        }));
        return;
      }

      if (!import.meta.env.DEV || !caps.journalChat) {
        updateSession(targetSessionId, (s) => ({
          ...s,
          error: 'Local Claude/Codex chat requires the local dev plugin. Switch to Offline Smart Triage, Local LLM, or Gemini in Settings.',
        }));
        return;
      }

      // 4. Mac loopback bridge: Personal Claude, Codex CLI, or DEV Local LLM (with steering + Drive transcripts).
      // Longer than the bridge's own limits: up to three minutes for each account it tries.
      const r = await fetch('/__journal-chat', {
        signal: AbortSignal.timeout(600_000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: targetSessionId,
          mode: activeMode,
          sub: activeSub,
          lead: activeLead,
          backend: activeBackend,
          ...(activeBackend === 'local-llm' ? { localLlm: activeLocalLlm } : {}),
          messages: history.map(({ role, text, mode: m }) => ({ role, text, mode: m })),
          card: targetSession.card
            ? { ...targetSession.card, note: targetSession.cardNote.trim() || targetSession.card.note }
            : undefined,
          sheetContext: buildSheetContext(sheet, todayIso),
        }),
      });
      const body = (await r.json()) as JournalReply | JournalFailure;
      if (!body.ok) {
        updateSession(targetSessionId, (s) => ({
          ...s,
          ...(body.limited && body.handoff ? { handoff: body.handoff } : {}),
          error:
            body.error +
            (body.accounts?.length
              ? ` (${body.accounts.map((a) => `${ACCOUNT_LABELS[a.id]}: ${a.state}`).join('; ')})`
              : ''),
        }));
        return;
      }
      const hasOps = !urgent && Boolean(body.proposedOps && body.proposedOps.length > 0);
      const shouldAutoApply = hasOps && !!body.proposedOps && mayApplyNow(body.proposedOps) && applyBatch(body.proposedOps, targetSession.seedEntry);
      const localTag =
        activeBackend === 'local-llm'
          ? `Local LLM (${activeLocalLlm.model?.trim() || (activeLocalLlm.kind === 'openai-compat' ? 'local-model' : 'qwen2.5:7b')})`
          : undefined;
      updateSession(targetSessionId, (s) => ({
        ...s,
        shownLens: body.mode ?? s.shownLens,
        error: body.saved ? '' : 'Reply shown but not saved: the Google Drive folder was not reachable.',
        ...(body.proposedAnswer && !s.recorded ? { proposed: body.proposedAnswer } : {}),
        messages: [
          ...s.messages,
          {
            id: `a-${Date.now()}`,
            role: 'ai',
            text: body.reply,
            mode: body.mode ?? undefined,
            account: body.account,
            ...(localTag ? { backendLabel: localTag } : {}),
            proposedOps: hasOps ? body.proposedOps : undefined,
            applied: shouldAutoApply,
          },
        ],
      }));
    } catch (err) {
      updateSession(targetSessionId, (s) => ({
        ...s,
        error: activeLead === 'log'
          ? 'I can’t tell if that saved. Your words are still here. Try again: it won’t save them twice.'
          : activeBackend === 'byo-gemini' || activeBackend === 'offline-triage' || activeBackend === 'local-llm'
            ? err instanceof Error && err.message
              ? err.message
              : 'Could not run that chat request.'
            : 'That chat is not connected right now. Try again, or pick another in Settings.',
      }));
    } finally {
      sendingRef.current.delete(targetSessionId);
      updateSession(targetSessionId, (s) => ({ ...s, busy: false, sendFailed: !!s.error && s.messages.at(-1)?.role === 'user' }));
    }
  };

  // Fire opening turn when Chat opens on an empty AI-leads session once IndexedDB settings are loaded.
  useEffect(() => {
    if (!open || !settingsLoaded || sheetChat) return;
    if (noKey || active.lead !== 'ai' || active.messages.length > 0 || active.busy || active.error) return;
    if (autoOpenedIdsRef.current.has(active.id)) return;
    autoOpenedIdsRef.current.add(active.id);
    void send(active.id, active.messages, { lead: 'ai', mode: active.mode, sub: active.sub });
  }, [open, settingsLoaded, sheetChat, active.id, active.lead, active.messages.length, active.busy, active.error]);

  if (!open) return null;
  if (!caps.journalChat && !settingsLoaded) return null;
  // CS-164: away from the Mac, an AI chat is the sheet itself talking, with the player's own key.
  if (sheetChat && !card) {
    return (
      <SheetChat
        seedText={seedText}
        seedEntry={seedEntry}
        onClose={onClose}
        onUseCommands={() => {
          wantAiChat(false);
          setBackend('offline-triage');
          setSheetChat(false);
        }}
      />
    );
  }

  const startNew = () => {
    const fresh = createSession();
    setSessions((prev) => [...prev, fresh]);
    setActiveSessionId(fresh.id);
    if (settingsLoaded && fresh.lead === 'ai') {
      autoOpenedIdsRef.current.add(fresh.id);
      setTimeout(() => {
        void send(fresh.id, [], { lead: 'ai', mode: fresh.mode, sub: fresh.sub });
      }, 0);
    }
  };

  /** Whether closing this chat would lose something: words not sent, or a chat that is not being saved. */
  const wouldLose = (s: ChatSession) => !!s.input.trim() || (!saving && s.messages.some((m) => m.role === 'user'));

  const clearActive = () => {
    if (wouldLose(active) && !window.confirm('Clear this chat? What is in it will be lost.')) return;
    const freshId = newSessionId();
    autoOpenedIdsRef.current.add(freshId);
    const oldId = active.id;
    setSessions((prev) =>
      prev.map((s) =>
        s.id === oldId
          ? {
              ...s,
              id: freshId,
              messages: [],
              shownLens: null,
              proposed: null,
              confirming: null,
              recorded: null,
              input: '',
              busy: false,
              error: '',
              sendFailed: false,
              handoff: null,
              handedOff: false,
            }
          : s,
      ),
    );
    setActiveSessionId(freshId);
  };

  const closeSession = (id: string) => {
    const cur = sessionsRef.current;
    if (cur.length <= 1) return;
    const idx = cur.findIndex((s) => s.id === id);
    if (cur[idx] && wouldLose(cur[idx]) && !window.confirm('Close this chat? What is in it will be lost.')) return;
    const next = cur.filter((s) => s.id !== id);
    setSessions(next);
    if (active.id === id) {
      const fallback = next[Math.max(0, idx - 1)] ?? next[0];
      setActiveSessionId(fallback.id);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = active.input.trim();
    if (!text || active.busy || sendingRef.current.has(active.id)) return;
    const next = [...active.messages, { id: `s-${Date.now()}`, role: 'user' as const, text }];
    updateSession(active.id, (s) => ({ ...s, messages: next, input: '' }));
    void send(active.id, next);
  };

  const pickMode = (m: JournalMode, s: AlignSubmode = active.sub) => {
    updateSession(active.id, (cur) => ({
      ...cur,
      mode: m,
      sub: s,
      ...(m !== 'auto' ? { shownLens: m } : {}),
    }));
    if (
      active.lead === 'ai' &&
      !active.busy &&
      (backend === 'personal-claude' || backend === 'codex' || backend === 'local-llm')
    ) {
      void send(active.id, active.messages, { mode: m, sub: s, lead: active.lead });
    }
  };

  const pickLead = (l: JournalLead) => {
    localStorage.setItem(LEAD_KEY, l);
    updateSession(active.id, (cur) => ({ ...cur, lead: l }));
    if (l === 'ai' && !active.busy) {
      autoOpenedIdsRef.current.add(active.id);
      void send(active.id, active.messages, { lead: 'ai', mode: active.mode, sub: active.sub });
    }
  };

  const recordAnswer = async (targetSessionId: string, targetCard: JournalCard, answer: { option: string; note?: string }) => {
    if (!caps.cards) return;
    updateSession(targetSessionId, (s) => ({ ...s, busy: true, error: '', sendFailed: false }));
    try {
      const r = await fetch('/__cards', {
        signal: AbortSignal.timeout(20_000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'answer', id: targetCard.id, option: answer.option, note: answer.note }),
      });
      const body = (await r.json()) as { ok?: boolean };
      if (!body.ok) {
        updateSession(targetSessionId, (s) => ({ ...s, error: 'The card answer did not save. Try again.' }));
        return;
      }
      updateSession(targetSessionId, (s) => ({
        ...s,
        recorded: answer.option,
        proposed: null,
        confirming: null,
      }));
    } catch {
      updateSession(targetSessionId, (s) => ({ ...s, error: 'The card answer did not save. Try again.' }));
    } finally {
      updateSession(targetSessionId, (s) => ({ ...s, busy: false }));
    }
  };

  /** Says "Copied" only once it is. */
  const handOff = async (targetSessionId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      updateSession(targetSessionId, (s) => ({ ...s, handedOff: false, error: 'This browser would not let me copy the chat. Try again.' }));
      return;
    }
    updateSession(targetSessionId, (s) => ({ ...s, handedOff: true, error: '' }));
    if (!caps.journalChat) return;
    void fetch('/__journal-chat/open-antigravity', {
      signal: AbortSignal.timeout(20_000),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }).catch(() => undefined);
  };

  const accountKey: JournalAccountId | null =
    backend === 'personal-claude' ? 'personal' : backend === 'codex' ? 'codex' : null;
  const activeAccountState = accountKey ? accounts?.find((a) => a.id === accountKey) : null;
  const lastMsgWithOrigin = [...active.messages].reverse().find((m) => m.account || m.backendLabel);
  const activeLens: ElementMode | null = active.mode === 'auto' ? active.shownLens : active.mode;

  const statusLine =
    active.lead === 'log'
      ? 'Log only: saves to your Drive journal for bulk processing (0 tokens)'
      : lastMsgWithOrigin?.account
        ? `Answered by ${ACCOUNT_LABELS[lastMsgWithOrigin.account]}`
        : lastMsgWithOrigin?.backendLabel
          ? `Answered by ${lastMsgWithOrigin.backendLabel}`
          : backend === 'byo-gemini'
            ? 'Gemini: your messages and a sheet summary go to Google'
            : backend === 'offline-triage'
              ? 'Offline Smart Triage: deterministic local sheet commands'
              : backend === 'local-llm'
                ? `Private, on Local LLM (${localLlm.model?.trim() || (localLlm.kind === 'openai-compat' ? 'local-model' : 'qwen2.5:7b')})`
                : activeAccountState
                  ? activeAccountState.ok
                    ? `Private, on ${ACCOUNT_LABELS[activeAccountState.id]}`
                    : `${ACCOUNT_LABELS[activeAccountState.id]}: ${activeAccountState.state}`
                  : `Private, on ${CHAT_BACKEND_LABELS[backend]}`;

  return (
    <div className="cs-backdrop is-center" role="dialog" aria-modal="true" aria-label="Chat" onClick={onClose}>
      <div
        className={`cs-modal cs-modal-wide cs-journal ${activeLens ? `is-${MODE_INFO[activeLens].element}` : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="cs-journal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <img className="cs-portrait-frame" src={EMBLEMS.scrollLogo} alt="" style={{ width: 32, height: 32 }} />
            <div>
              <h2 className="cs-journal-title">Chat</h2>
              <p className="cs-journal-account" aria-live="polite">
                {noKey ? NO_KEY.status : statusLine}
              </p>
            </div>
          </div>
          <div className="cs-journal-head-actions">
            {onOpenSettings && !noKey ? (
              <button
                type="button"
                className="cs-btn"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                title="Change Chat backend in Settings"
              >
                ⚙ Backend
              </button>
            ) : null}
            {noKey ? null : (
              <>
                <button type="button" className="cs-btn" onClick={clearActive} disabled={active.busy}>
                  Clear
                </button>
                <button type="button" className="cs-btn" onClick={startNew}>
                  New
                </button>
              </>
            )}
            <button type="button" className="cs-btn" onClick={onClose} aria-label="Close chat">
              ✕
            </button>
          </div>
        </header>

        {caps.journalChat ? null : (
          <>
            {noKey && lastSaid?.setUp ? null : (
              <button type="button" className="cs-btn cs-btn-gold" onClick={setUpChat}>
                {noKey ? NO_KEY.setUp : 'Talk with your sheet'}
              </button>
            )}
            {noKey ? (
              <EditorPopout label="More" title="More for this chat" open={more} onOpenChange={setMore}>
                <div className="cs-journal-more-row">
                  <button type="button" className="cs-btn" onClick={() => { setMore(false); startNew(); }}>New chat</button>
                  <button type="button" className="cs-btn" onClick={() => { setMore(false); clearActive(); }} disabled={active.busy}>Clear this chat</button>
                  {onOpenSettings ? (
                    <button type="button" className="cs-btn" onClick={() => { onClose(); onOpenSettings(); }}>Settings</button>
                  ) : null}
                </div>
                <SavedChats saving />
              </EditorPopout>
            ) : null}
            {noKey && saving ? null : noKey ? (
              <p role="alert">This chat is not being saved. Copy anything you want to keep, then free up some space on this device.</p>
            ) : <SavedChats saving={saving} />}
          </>
        )}
        {noKey && sessions.length < 2 ? null : <div className="cs-journal-tabs" role="tablist" aria-label="Ongoing chats">
          {sessions.map((s, idx) => {
            const isSelected = s.id === active.id;
            const title = sessionTabLabel(s, idx, sheet.name);
            return (
              <div key={s.id} className={`cs-journal-tab ${isSelected ? 'is-active' : ''}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className="cs-journal-tab-btn"
                  onClick={() => setActiveSessionId(s.id)}
                >
                  {s.busy ? <span className="cs-journal-tab-dot" aria-label="Thinking" /> : null}
                  <span>{title}</span>
                </button>
                {sessions.length > 1 ? (
                  <button
                    type="button"
                    className="cs-journal-tab-close"
                    aria-label={`Close ${title}`}
                    onClick={() => closeSession(s.id)}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>}

        {noKey ? null : <div className="cs-journal-modes" role="radiogroup" aria-label="Chat mode">
          {JOURNAL_MODES.map((m) => {
            const info = MODE_INFO[m];
            const isShown = active.mode === 'auto' && m === active.shownLens;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={active.mode === m}
                className={`cs-journal-mode ${info.element ? `is-${info.element}` : 'is-auto'} ${active.mode === m ? 'is-active' : ''} ${isShown ? 'is-shown' : ''}`}
                title={`${info.role ? `${info.role}: ` : ''}${info.blurb}`}
                onClick={() => pickMode(m)}
              >
                {info.label}
                {m === 'auto' && active.mode === 'auto' && active.shownLens ? (
                  <span className="cs-journal-shift"> → {MODE_INFO[active.shownLens].label}</span>
                ) : null}
              </button>
            );
          })}
          <span className="cs-journal-lead" role="radiogroup" aria-label="Who leads">
            {JOURNAL_LEADS.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={active.lead === l}
                className={`cs-journal-lead-btn ${active.lead === l ? 'is-active' : ''}`}
                onClick={() => pickLead(l)}
              >
                {LEAD_LABELS[l]}
              </button>
            ))}
          </span>
        </div>}

        {active.mode === 'align' && !noKey ? (
          <div className="cs-journal-subs" role="radiogroup" aria-label="Align focus">
            {ALIGN_SUBMODES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={active.sub === s}
                className={`cs-journal-sub ${active.sub === s ? 'is-active' : ''}`}
                title={SUBMODE_INFO[s].blurb}
                onClick={() => pickMode('align', s)}
              >
                {SUBMODE_INFO[s].label}
              </button>
            ))}
          </div>
        ) : null}

        {active.card ? (
          <section className="cs-journal-card" aria-label="Card being discussed">
            <h3>{active.card.title}</h3>
            {active.card.context ? <p>{active.card.context}</p> : null}
            {active.recorded ? (
              <p className="cs-journal-recorded">Recorded: {active.recorded}</p>
            ) : active.confirming ? (
              <div className="cs-journal-confirm">
                <span>
                  Record <strong>{active.confirming.option}</strong>
                  {active.confirming.note ? ` with “${active.confirming.note}”` : ''} on this card?
                </span>
                <button
                  type="button"
                  className="cs-btn cs-btn-gold"
                  disabled={active.busy}
                  onClick={() => void recordAnswer(active.id, active.card!, active.confirming!)}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="cs-btn"
                  onClick={() => updateSession(active.id, (s) => ({ ...s, confirming: null }))}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <>
                {active.proposed ? (
                  <div className="cs-journal-proposed">
                    <span>
                      Sounds like: <strong>{active.proposed.option}</strong>
                      {active.proposed.note ? `, “${active.proposed.note}”` : ''}
                    </span>
                    <button
                      type="button"
                      className="cs-btn cs-btn-gold"
                      onClick={() => updateSession(active.id, (s) => ({ ...s, confirming: s.proposed }))}
                    >
                      Record this
                    </button>
                  </div>
                ) : null}
                <div className="cs-journal-card-options">
                  {[...active.card.options.filter((o) => !/^discuss\b/i.test(o)), NOT_SURE].map((o) => (
                    <button
                      key={o}
                      type="button"
                      className="cs-card-option"
                      onClick={() =>
                        updateSession(active.id, (s) => ({
                          ...s,
                          confirming: { option: o, note: s.cardNote.trim() || undefined },
                        }))
                      }
                    >
                      {o}
                    </button>
                  ))}
                  <GrowingTextarea
                    className="cs-card-text"
                    value={active.cardNote}
                    placeholder="Note or your own answer"
                    aria-label="Card note"
                    onChange={(e) => {
                      const val = e.target.value;
                      updateSession(active.id, (s) => ({ ...s, cardNote: val }));
                    }}
                    onSubmitKey={() => {
                      if (active.cardNote.trim() && !active.busy) {
                        updateSession(active.id, (s) => ({
                          ...s,
                          confirming: { option: OTHER, note: s.cardNote.trim() },
                        }));
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="cs-btn"
                    disabled={!active.cardNote.trim()}
                    onClick={() =>
                      updateSession(active.id, (s) => ({
                        ...s,
                        confirming: { option: OTHER, note: s.cardNote.trim() },
                      }))
                    }
                  >
                    Own words
                  </button>
                </div>
              </>
            )}
          </section>
        ) : null}

        <div className="cs-journal-log" ref={listRef}>
          {active.messages.length === 0 && !active.busy ? (
            <p className="cs-journal-empty">
              {noKey ? NO_KEY.empty : active.lead === 'log'
                ? 'Log notes straight to Drive for bulk processing later (zero AI tokens).'
                : backend === 'offline-triage'
                  ? 'Type a sheet update like “add quest testing”, “skip wind down tonight”, or “rest 80, energy 65”.'
                  : backend === 'byo-gemini'
                    ? 'Gemini BYO is for non-journal sheet commands (add, edit, shift or log quests and measures).'
                    : (!import.meta.env.DEV || !caps.journalChat) && (backend === 'personal-claude' || backend === 'codex')
                      ? 'That chat is not available here. Pick another in Settings.'
                      : active.lead === 'ai'
                        ? 'AI leads: pick a mode or click AI leads to open with a question.'
                        : `Write freely, or ask to update your sheet. ${active.mode === 'auto' ? 'Auto follows what you need.' : MODE_INFO[active.mode].blurb}.`}
            </p>
          ) : null}
          {active.messages.map((m) => (
            <div
              key={m.id}
              className={`cs-journal-msg is-${m.role} ${m.mode ? `is-${MODE_INFO[m.mode].element}` : ''}`}
            >
              {m.role === 'ai' && m.mode ? (
                <span className="cs-journal-msg-lens">{MODE_INFO[m.mode].label}</span>
              ) : null}
              <p>{m.text}</p>
              {m.loggedOnly ? (
                <div className="cs-muted" style={{ fontSize: textSize('0.75rem'), marginTop: '0.25rem' }}>
                  Logged to Drive for bulk processing
                </div>
              ) : null}
              {m.proposedOps && m.proposedOps.length > 0 ? (
                <div className="cs-diff-preview" style={{ marginTop: '0.5rem' }}>
                  <div style={{ fontSize: textSize('0.8rem'), fontWeight: 700, color: 'var(--cs-quest-gold)' }}>
                    {noKey ? 'For your sheet' : `Proposed Sheet Changes (${m.proposedOps.length})`}
                  </div>
                  <ul className="cs-diff-list">
                    {m.proposedOps.map((op, idx) => (
                      <li key={idx}>{describeSheetOperation(op, sheet, todayIso)}</li>
                    ))}
                  </ul>
                  <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                    {m.applied ? (
                      <>
                        <button type="button" className="cs-btn cs-btn-emerald" disabled>
                          {noKey ? 'Done' : 'Applied'}
                        </button>
                        <button
                          type="button"
                          className="cs-btn"
                          disabled={!canUndo}
                          onClick={() => {
                            if (!canUndo) return;
                            undo();
                            updateSession(active.id, (s) => ({
                              ...s,
                              messages: s.messages.map((msg) => (msg.id === m.id ? { ...msg, applied: false } : msg)),
                            }));
                          }}
                        >
                          Undo
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="cs-btn cs-btn-gold"
                        onClick={() => applyProposedOps(active.id, m.id, m.proposedOps!, active.seedEntry)}
                      >
                        {noKey ? (m.proposedOps.every((op) => /^add|^upsert/.test(op.type)) ? 'Add' : 'Yes, do it') : 'Apply to Sheet'}
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
              {noKey && m.setUp && m.id === lastSaid?.id ? (
                <button type="button" className="cs-btn cs-btn-gold cs-journal-setup" onClick={setUpChat}>{NO_KEY.setUp}</button>
              ) : null}
            </div>
          ))}
          {active.busy ? <p className="cs-journal-typing">…</p> : null}
        </div>

        <ChatHelp said={lately(active)} playerName={sheet.name} />
        {backend === 'offline-triage' ? <RealPeople /> : null}
        {active.error ? <p className="cs-card-error" role="alert">{active.error}</p> : null}
        {active.sendFailed && active.error && !active.busy && !active.handoff ? (
          <div><button type="button" className="cs-btn cs-btn-gold" onClick={() => void send(active.id, active.messages)}>Try again</button></div>
        ) : null}
        {active.handoff ? (
          <div className="cs-journal-handoff">
            <button
              type="button"
              className="cs-btn cs-btn-gold"
              onClick={() => void handOff(active.id, active.handoff!)}
            >
              Continue in {caps.handoffApp ?? 'another AI app'}
            </button>
            {active.handedOff ? (
              <span>Copied. Paste it into a new chat in your local AI project.</span>
            ) : (
              <span>Copies the chat so far.</span>
            )}
          </div>
        ) : null}

        <form className="cs-journal-input" onSubmit={onSubmit}>
          <textarea
            value={active.input}
            rows={3}
            placeholder={
              noKey ? NO_KEY.hint : active.lead === 'log'
                ? 'Drop a note into the Drive log…'
                : 'Write freely or ask to update your sheet… (Enter to send, Shift+Enter for newline)'
            }
            aria-label="Chat message"
            onChange={(e) => {
              const val = e.target.value;
              updateSession(active.id, (s) => ({ ...s, input: val }));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onSubmit(e as unknown as FormEvent);
              }
            }}
          />
          <div className="cs-journal-input-row">
            {noKey ? <span /> : <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
              <label className="cs-journal-default">
                <input
                  type="checkbox"
                  checked={savedDefault === active.mode}
                  onChange={(e) => {
                    const v = e.target.checked ? active.mode : 'auto';
                    localStorage.setItem(DEFAULT_MODE_KEY, v);
                    setSavedDefault(v);
                  }}
                />
                Start in {MODE_INFO[active.mode].label} next time
              </label>
              <label className="cs-journal-default">
                <input
                  type="checkbox"
                  checked={autoApply}
                  onChange={(e) => {
                    const v = e.target.checked;
                    localStorage.setItem(AUTO_APPLY_KEY, String(v));
                    setAutoApply(v);
                  }}
                />
                Auto-apply
              </label>
            </div>}
            <button type="submit" className="cs-btn cs-btn-gold" disabled={active.busy || !active.input.trim()}>
              {active.lead === 'log' ? 'Log' : 'Send'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
