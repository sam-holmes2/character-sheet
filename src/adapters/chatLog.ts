/**
 * CS-164: every phone chat, word for word with its time, kept in the same on-device database as the
 * sheet so app updates keep both. Private: nothing here is added to the sheet, sent to an AI or
 * uploaded. On the Mac the journal vault already keeps transcripts, so callers skip this there.
 */
import type { BodyPart } from '../domain/exerciseLibrary';
import type { Emergency } from '../domain/emergency';
import { withoutChat, type Companion } from '../domain/companion';
import type { Mode } from '../domain/modes';
import type { SheetOperation } from '../domain/types';

export interface LoggedMessage {
  id: string;
  /** Who wrote it: the player, or the AI or offline helper that answered. */
  from: 'me' | 'ai';
  text: string;
  at: string;
  /** What answered, as the chat showed it. */
  via?: string;
  /** Sheet changes offered with this message, so an unanswered offer survives a restart. */
  offered?: SheetOperation[];
  /** They tapped its card, and did not undo it. Kept because the sheet cannot always show it, such as a hit on an enemy. */
  tapped?: boolean;
  /** What this reply changed at once, beyond the sheet, such as how it talks. */
  did?: string[];
  /** What the app itself said under it, which is always true, unlike the model's own words. */
  app?: string[];
  /** The model thinks someone may need urgent medical help, so the app shows its own. */
  emergency?: Emergency;
  /** The model heard grief, self-hatred or despair, so the gentle voice stays on. */
  gentle?: boolean;
  /** Show a button that opens this. */
  open?: 'workout';
  /** Who it was being: a mode, or missing for Sheety. A new voice may ask a question straight away. */
  mode?: Mode;
  /** Sore parts heard in the message before this one, for a workout plan. */
  sore?: BodyPart[];
}

export interface LoggedChat {
  id: string;
  /** `app`: typed in Chat. `pasted`: brought in from another AI app, kept exactly as pasted. */
  source: 'app' | 'pasted';
  startedAt: string;
  messages: LoggedMessage[];
}

/** Shared with adapters/storage.ts: same database, one key per chat. */
const DB_NAME = 'character_sheet_v2';
const STORE = 'kv';
export const CHAT_KEY_PREFIX = 'chat:';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Chat storage is unavailable'));
  });
}

export async function inStore(mode: IDBTransactionMode, run: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Chat could not be saved'));
      run(tx.objectStore(STORE));
    });
  } finally {
    db.close();
  }
}

export async function readKey<T>(key: string): Promise<T | undefined> {
  let saved: T | undefined;
  await inStore('readonly', (store) => {
    const req = store.get(key);
    req.onsuccess = () => {
      saved = req.result as T | undefined;
    };
  });
  return saved;
}

const range = () => IDBKeyRange.bound(CHAT_KEY_PREFIX, `${CHAT_KEY_PREFIX}\uffff`);

/** Adds new messages to what is saved. A message already saved keeps its first text and time, and only learns whether its card was tapped. */
export function mergeChat(saved: LoggedChat | undefined, next: LoggedChat): LoggedChat {
  if (!saved) return next;
  const known = new Set(saved.messages.map((m) => m.id));
  const tapped = new Map(next.messages.flatMap((m) => (m.tapped === undefined ? [] : [[m.id, m.tapped] as const])));
  return { ...saved, messages: [...saved.messages.map((m) => (tapped.has(m.id) ? { ...m, tapped: tapped.get(m.id) } : m)), ...next.messages.filter((m) => !known.has(m.id))] };
}

/** Read and write share one transaction, so two quick saves cannot drop a message. */
export function saveChat(chat: LoggedChat): Promise<void> {
  return inStore('readwrite', (store) => {
    const key = CHAT_KEY_PREFIX + chat.id;
    const req = store.get(key);
    req.onsuccess = () => store.put(mergeChat(req.result as LoggedChat | undefined, chat), key);
  });
}

export async function listChats(): Promise<LoggedChat[]> {
  let rows: LoggedChat[] = [];
  await inStore('readonly', (store) => {
    const req = store.getAll(range());
    req.onsuccess = () => {
      rows = req.result as LoggedChat[];
    };
  });
  return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function loadChat(id: string): Promise<LoggedChat | undefined> {
  let row: LoggedChat | undefined;
  await inStore('readonly', (store) => {
    const req = store.get(CHAT_KEY_PREFIX + id);
    req.onsuccess = () => {
      row = req.result as LoggedChat | undefined;
    };
  });
  return row;
}

/** Beside the chats: what the sheet knows, with a short summary of each chat. See companionStore.ts. */
export const COMPANION_KEY = 'companion';

/** The summary goes with its chat, so a deleted chat cannot come back in a later one. */
export function deleteChat(id: string): Promise<void> {
  return inStore('readwrite', (store) => {
    store.delete(CHAT_KEY_PREFIX + id);
    const req = store.get(COMPANION_KEY);
    req.onsuccess = () => {
      const saved = req.result as Companion | undefined;
      if (saved) store.put(withoutChat(saved, id), COMPANION_KEY);
    };
  });
}

export function savePastedChat(text: string, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  const id = `p_${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return saveChat({ id, source: 'pasted', startedAt: at, messages: [{ id: `${id}-1`, from: 'me', text, at }] });
}
