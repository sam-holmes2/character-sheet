import type { SheetV2 } from '../domain/types';

export interface StorageAdapter {
  loadSheet(): Promise<SheetV2 | null>;
  saveSheet(sheet: SheetV2): Promise<void>;
  getPendingEditsCount(): Promise<number>;
  incrementPendingEdits(): Promise<number>;
  clearPendingEdits(): Promise<void>;
  loadSettings<T = Record<string, unknown>>(): Promise<T | null>;
  saveSettings<T = Record<string, unknown>>(settings: T): Promise<void>;
}

export class MemoryStorageAdapter implements StorageAdapter {
  private sheet: SheetV2 | null;
  private pendingEdits = 0;
  private settings: Record<string, unknown> | null = null;

  constructor(initialSheet: SheetV2 | null = null) {
    this.sheet = initialSheet ? structuredClone(initialSheet) : null;
  }

  async loadSheet(): Promise<SheetV2 | null> {
    return this.sheet ? structuredClone(this.sheet) : null;
  }

  async saveSheet(sheet: SheetV2): Promise<void> {
    this.sheet = structuredClone(sheet);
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

  async saveSettings<T = Record<string, unknown>>(settings: T): Promise<void> {
    this.settings = structuredClone(settings) as Record<string, unknown>;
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

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }

  private async getKey<T>(key: string): Promise<T | null> {
    const db = await this.openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  }

  private async putKey<T>(key: string, value: T): Promise<boolean> {
    const db = await this.openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  }

  async loadSheet(): Promise<SheetV2 | null> {
    const stored = await this.getKey<SheetV2>(KEY_SHEET);
    return stored ?? this.fallback.loadSheet();
  }

  async saveSheet(sheet: SheetV2): Promise<void> {
    const ok = await this.putKey(KEY_SHEET, sheet);
    if (!ok) await this.fallback.saveSheet(sheet);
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

  async saveSettings<T = Record<string, unknown>>(settings: T): Promise<void> {
    const ok = await this.putKey(KEY_SETTINGS, settings);
    if (!ok) await this.fallback.saveSettings(settings);
  }
}
