/**
 * CS-52 unified Chat & private Journal: shared mode/backend model for UI and loopback bridge.
 * Four elemental modes plus Auto (default). Align carries the IFS sub-modes.
 * Three lead modes: Log only (0 tokens, saved to Drive for bulk processing), You lead, AI leads.
 * No steering text lives here: the bridge builds prompts server-side (journalChat.ts).
 */
import type { MeasureId, QuestKind, SheetOperation } from './types';

export const JOURNAL_MODES = ['auto', 'align', 'coach', 'support', 'ground'] as const;
export type JournalMode = (typeof JOURNAL_MODES)[number];
export type ElementMode = Exclude<JournalMode, 'auto'>;
export const ELEMENT_MODES: readonly ElementMode[] = ['align', 'coach', 'support', 'ground'];

export const ALIGN_SUBMODES = ['open', 'unblending', 'part-focus'] as const;
export type AlignSubmode = (typeof ALIGN_SUBMODES)[number];

export const JOURNAL_LEADS = ['log', 'you', 'ai'] as const;
export type JournalLead = (typeof JOURNAL_LEADS)[number];

export const CHAT_BACKENDS = ['personal-claude', 'codex', 'local-llm', 'offline-triage', 'byo-gemini'] as const;
export type ChatBackendId = (typeof CHAT_BACKENDS)[number];

export type LoopbackBackendId = 'personal-claude' | 'codex' | 'local-llm';

export type LocalLlmKind = 'ollama' | 'openai-compat';

export interface LocalLlmConfig {
  kind?: LocalLlmKind;
  baseUrl?: string;
  model?: string;
}

export const CHAT_BACKEND_LABELS: Record<ChatBackendId, string> = {
  'personal-claude': 'Personal Claude (Mac)',
  codex: 'Codex CLI (Mac)',
  'local-llm': 'Local LLM (Ollama / LM Studio)',
  'offline-triage': 'Offline Smart Triage',
  'byo-gemini': 'Gemini (BYO key, sheet only)',
};

export interface ModeInfo {
  label: string;
  element: 'air' | 'fire' | 'water' | 'earth' | null;
  role: string;
  blurb: string;
}

export const MODE_INFO: Record<JournalMode, ModeInfo> = {
  auto: { label: 'Auto', element: null, role: '', blurb: 'Follows what you need and shows when it shifts' },
  align: { label: 'Align', element: 'air', role: 'Air · Lead', blurb: 'Parts, the present felt sense, a direction they can share' },
  coach: { label: 'Coach', element: 'fire', role: 'Fire · DPS', blurb: 'Drive, accountability, the next small step' },
  support: { label: 'Support', element: 'water', role: 'Water · Support', blurb: 'A kind friend: what do you need right now?' },
  ground: { label: 'Ground', element: 'earth', role: 'Earth · Tank', blurb: 'Test beliefs and stories, find their roots' },
};

export const SUBMODE_INFO: Record<AlignSubmode, { label: string; blurb: string }> = {
  open: { label: 'Open', blurb: 'Follow whatever part is loudest' },
  unblending: { label: 'Unblending', blurb: 'Find a little distance from a part' },
  'part-focus': { label: 'Part focus', blurb: 'One part, 6 Fs as a loose guide' },
};

export interface JournalMessage {
  role: 'user' | 'ai';
  text: string;
  /** The elemental lens the AI used for this reply (Auto shows the shift). */
  mode?: ElementMode;
}

/** A card opened from Discuss: rendered as the chat header, its chatPrompt sent only as steering. */
export interface JournalCard {
  id: string;
  title: string;
  context?: string;
  options: string[];
  chatPrompt?: string;
  note?: string;
}

/** Read-only compact sheet summary sent to the local loopback bridge so AI can propose valid SheetOperations. */
export interface CompactSheetContext {
  todayIso: string;
  name: string;
  mainQuest?: { title: string; nextStep?: string };
  quests: {
    id: string;
    kind: QuestKind;
    title: string;
    dueTime?: string;
    daysOfWeek?: number[];
    priority?: number;
    doneToday?: boolean;
  }[];
  skills: { id: string; name: string; className: string; mastery: number }[];
  enemies: { id: string; name: string; rank: number; hp: number }[];
  checkIn?: Partial<Record<MeasureId, number>>;
}

export interface JournalRequest {
  sessionId: string;
  mode: JournalMode;
  sub: AlignSubmode;
  lead: JournalLead;
  backend?: LoopbackBackendId;
  localLlm?: LocalLlmConfig;
  messages: JournalMessage[];
  card?: JournalCard;
  sheetContext?: CompactSheetContext;
}

/** Loopback accounts on this Mac: Personal Claude (never work login) and Codex CLI (ChatGPT subscription). */
export type JournalAccountId = 'personal' | 'codex';

export const ACCOUNT_LABELS: Record<JournalAccountId, string> = {
  personal: 'Personal Claude',
  codex: 'Codex CLI',
};

export interface JournalReply {
  ok: true;
  reply: string;
  mode: ElementMode | null;
  account?: JournalAccountId;
  /** Whether the transcript was written to the local journal vault. */
  saved: boolean;
  /** True when lead === 'log': message was logged to Drive for bulk processing without an AI call. */
  loggedOnly?: boolean;
  /** A card answer the AI heard; recorded only after the user confirms it. */
  proposedAnswer?: { option: string; note?: string };
  /** Structured sheet updates the AI proposed; applied only when the user clicks Apply (with Undo). */
  proposedOps?: SheetOperation[];
}

export interface JournalFailure {
  ok: false;
  error: string;
  accounts?: { id: JournalAccountId; state: string }[];
  /** Personal Claude is at its plan limit: offer the manual Antigravity handoff. */
  limited?: boolean;
  /** Mode steering plus the conversation so far, to paste into a regular chat. */
  handoff?: string;
}
