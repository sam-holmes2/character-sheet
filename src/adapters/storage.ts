import type { SheetV2 } from '../domain/types';
import { KEY_SAFETY, muchEmptier, restoreRecord, withSafetyCopy, type SafetyCopy } from './deviceBackup';

/** CS-194: `device` survives closing the app; `memory-only` is lost when this tab closes. */
export type StorageDurability = 'device' | 'memory-only';

export interface StorageAdapter {
  /** Where the last sheet save landed. */
  readonly durability: StorageDurability;
  loadSheet(): Promise<SheetV2 | null>;
  /** Resolves to where this save landed, so callers never claim a save that did not happen. */
  saveSheet(sheet: SheetV2): Promise<StorageDurability>;
  getPendingEditsCount(): Promise<number>;
  incrementPendingEdits(): Promise<number>;
  clearPendingEdits(): Promise<void>;
  loadSettings<T = Record<string, unknown>>(): Promise<T | null>;
  /** Resolves to where they landed, as `saveSheet` does. */
  saveSettings<T = Record<string, unknown>>(settings: T): Promise<StorageDurability>;
  /** True when the last sheet read failed: a sheet may exist, so "none found" must not be believed. */
  readonly sheetUnreadable?: boolean;
  /** Keeps the sheet as found, before anything changes it. */
  keepSafetyCopy?(sheet: unknown, force?: boolean, from?: SafetyCopy['from']): Promise<void>;
  loadSafetyCopies?(): Promise<SafetyCopy[]>;
  /** Files a sheet this build cannot open under its own name, where nothing prunes it. */
  setSheetAside?(sheet: unknown): Promise<boolean>;
  /** Every record on this device, for a backup. */
  readRecords?(): Promise<Record<string, unknown>>;
  /** Adds a backup's records without replacing anything newer already here. */
  restoreRecords?(records: Record<string, unknown>): Promise<void>;
}

/** Vite names each build's script after its contents, so this changes with every app update. */
const BUILD = import.meta.url.split(/[?#]/)[0].split('/').pop() ?? '';

export class MemoryStorageAdapter implements StorageAdapter {
  readonly durability: StorageDurability = 'memory-only';
  private sheet: SheetV2 | null;
  private pendingEdits = 0;
  private settings: Record<string, unknown> | null = null;

  constructor(initialSheet: SheetV2 | null = null) {
    this.sheet = initialSheet ? structuredClone(initialSheet) : null;
  }

  async loadSheet(): Promise<SheetV2 | null> {
    return this.sheet ? structuredClone(this.sheet) : null;
  }

  async saveSheet(sheet: SheetV2): Promise<StorageDurability> {
    this.sheet = structuredClone(sheet);
    return 'memory-only';
  }

  async getPendingEditsCount(): Promise<number> {
    return this.pendingEdits;
  }

  async incrementPendingEdits(): Promise<number> {
    this.pendingEdits += 1;
    return this.pendingEdits;
  }

  async clearPendingEdits(): Promise<void> {
    this.pendingEdits = 0;
  }

  async loadSettings<T = Record<string, unknown>>(): Promise<T | null> {
    return this.settings ? (structuredClone(this.settings) as T) : null;
  }

  async saveSettings<T = Record<string, unknown>>(settings: T): Promise<StorageDurability> {
    this.settings = structuredClone(settings) as Record<string, unknown>;
    return 'memory-only';
  }
}

const DB_NAME = 'character_sheet_v2';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const KEY_SHEET = 'sheet';
const KEY_PENDING = 'pendingEdits';
const KEY_SETTINGS = 'settings';

export class IndexedDbStorageAdapter implements StorageAdapter {
  private fallback = new MemoryStorageAdapter();
  /** True while the newest sheet lives only in `fallback` because the last device write failed. */
  private sheetInMemoryOnly = false;
  durability: StorageDurability = 'device';
  sheetUnreadable = false;
  /** Set when the stored sheet could not be read, so nothing this launch may write over it. */
  private sheetUnknown = false;
  /** Until the stored sheet has been read, a save could only replace it with something that never saw it. */
  private sheetRead = false;
  /** The sheet as this visit last read or saved it. */
  private lastSheet: SheetV2 | null = null;
  private openError = false;

  /**
   * CS-314: one shared connection. Opening per write left the newest edit waiting on a
   * browser round trip, so a reload straight after the last pick dropped it.
   */
  private db: Promise<IDBDatabase | null> | null = null;

  private openDb(): Promise<IDBDatabase | null> {
    this.db ??= this.connect().then((db) => {
      if (!db) this.db = null; // a failed open is retried by the next call
      return db;
    });
    return this.db;
  }

  private connect(): Promise<IDBDatabase | null> {
    return new Promise((resolve) => {
      let req: IDBOpenDBRequest;
      try {
        if (typeof indexedDB === 'undefined') return resolve(null);
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        resolve(null); // private modes can throw instead of erroring
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      req.onsuccess = () => {
        this.openError = false;
        const db = req.result;
        // Let another tab upgrade, and reopen after the browser closes the connection.
        db.onversionchange = () => {
          db.close();
          this.db = null;
        };
        db.onclose = () => {
          this.db = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        this.openError = true;
        resolve(null);
      };
    });
  }

  private async getKey<T>(key: string): Promise<T | null> {
    const db = await this.openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_KV, 'readonly');
        const req = tx.objectStore(STORE_KV).get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async putKey<T>(key: string, value: T): Promise<boolean> {
    const db = await this.openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_KV, 'readwrite');
        tx.objectStore(STORE_KV).put(value, key);
        // Ask to commit now rather than when this task ends, so an immediate reload keeps it.
        tx.commit?.();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        // Quota and private-mode failures abort the transaction without firing onerror.
        tx.onabort = () => resolve(false);
      } catch {
        this.db = null; // a closed connection throws here; reopen on the next write
        resolve(false);
      }
    });
  }

  async loadSheet(): Promise<SheetV2 | null> {
    // After a failed write the device copy is stale, so this session's edits win.
    if (this.sheetInMemoryOnly) return this.fallback.loadSheet();
    const db = await this.openDb();
    const read = db && (await this.readSheet(db));
    // A failed read is not an empty device. A browser with no storage at all has nothing to protect
    // on screen, but still must not write if storage comes back later in this visit.
    this.sheetUnknown = !read;
    this.sheetUnreadable = !read && (Boolean(db) || this.openError);
    this.sheetRead = true;
    this.lastSheet = (read && read.sheet) ?? (await this.fallback.loadSheet());
    return this.lastSheet;
  }

  private readSheet(db: IDBDatabase): Promise<{ sheet: SheetV2 | null } | null> {
    return new Promise((resolve) => {
      try {
        const req = db.transaction(STORE_KV, 'readonly').objectStore(STORE_KV).get(KEY_SHEET);
        req.onsuccess = () => resolve({ sheet: (req.result as SheetV2 | undefined) ?? null });
        req.onerror = () => resolve(null);
      } catch {
        this.db = null;
        resolve(null);
      }
    });
  }

  // A later write can fail before an earlier one finishes. Settle results in edit order
  // so a stale success cannot hide a newer failed save.
  private lastSave: Promise<StorageDurability> = Promise.resolve('device');

  saveSheet(sheet: SheetV2): Promise<StorageDurability> {
    if (!this.sheetRead) return Promise.resolve('memory-only');
    // Queued ahead of the save, so whatever empties a sheet (a sync, a reset, a fault) can be undone from Earlier copies.
    if (!this.sheetUnknown && this.lastSheet && muchEmptier(this.lastSheet, sheet)) void this.keepSafetyCopy(this.lastSheet, true);
    this.lastSheet = sheet;
    // CS-314: start the write now; IndexedDB applies readwrite transactions in creation order.
    const written = this.sheetUnknown ? Promise.resolve(false) : this.putKey(KEY_SHEET, sheet);
    const settle = () => written.then((ok) => this.settleSheet(sheet, ok));
    this.lastSave = this.lastSave.then(settle, settle);
    return this.lastSave;
  }

  private async settleSheet(sheet: SheetV2, ok: boolean): Promise<StorageDurability> {
    this.sheetInMemoryOnly = !ok;
    if (!ok) await this.fallback.saveSheet(sheet);
    this.durability = ok ? 'device' : 'memory-only';
    return this.durability;
  }

  async getPendingEditsCount(): Promise<number> {
    const count = await this.getKey<number>(KEY_PENDING);
    return typeof count === 'number' ? count : this.fallback.getPendingEditsCount();
  }

  async incrementPendingEdits(): Promise<number> {
    const next = (await this.getPendingEditsCount()) + 1;
    const ok = await this.putKey(KEY_PENDING, next);
    if (!ok) return this.fallback.incrementPendingEdits();
    return next;
  }

  async clearPendingEdits(): Promise<void> {
    const ok = await this.putKey(KEY_PENDING, 0);
    if (!ok) await this.fallback.clearPendingEdits();
  }

  async loadSettings<T = Record<string, unknown>>(): Promise<T | null> {
    const stored = await this.getKey<T>(KEY_SETTINGS);
    return stored ?? this.fallback.loadSettings<T>();
  }

  async saveSettings<T = Record<string, unknown>>(settings: T): Promise<StorageDurability> {
    const ok = await this.putKey(KEY_SETTINGS, settings);
    return ok ? 'device' : this.fallback.saveSettings(settings);
  }

  async keepSafetyCopy(sheet: unknown, force = false, from?: SafetyCopy['from']): Promise<void> {
    await this.update(KEY_SAFETY, (old) => withSafetyCopy(Array.isArray(old) ? old : [], sheet, BUILD, new Date(), force, from));
  }

  async loadSafetyCopies(): Promise<SafetyCopy[]> {
    const stored = await this.getKey<SafetyCopy[]>(KEY_SAFETY);
    return Array.isArray(stored) ? stored : [];
  }

  setSheetAside(sheet: unknown): Promise<boolean> {
    return this.putKey(`sheetSetAside:${new Date().toISOString()}`, sheet);
  }

  async readRecords(): Promise<Record<string, unknown>> {
    const db = await this.openDb();
    if (!db) return {};
    return new Promise((resolve, reject) => {
      const store = db.transaction(STORE_KV, 'readonly').objectStore(STORE_KV);
      const keys = store.getAllKeys();
      const values = store.getAll();
      values.onsuccess = () =>
        resolve(Object.fromEntries(keys.result.map((k, i) => [String(k), values.result[i] as unknown])));
      keys.onerror = values.onerror = () => reject(new Error('This device could not read everything it holds'));
    });
  }

  async restoreRecords(records: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(records)) {
      if (!(await this.update(key, (old) => restoreRecord(key, old, value)))) throw new Error('Some chats or settings could not be restored');
    }
  }

  /** Read and write in one transaction, so nothing saved in between is lost. */
  private async update(key: string, change: (old: unknown) => unknown): Promise<boolean> {
    const db = await this.openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_KV, 'readwrite');
        const store = tx.objectStore(STORE_KV);
        const req = store.get(key);
        req.onsuccess = () => {
          try {
            store.put(change(req.result), key);
          } catch {
            tx.abort();
          }
        };
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }
}
