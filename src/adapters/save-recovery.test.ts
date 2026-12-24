import { afterEach, describe, expect, it } from 'vitest';
import { createBlankSheet } from '../domain/blankSheet';
import type { SheetV2 } from '../domain/types';
import { buildBackup } from './deviceBackup';
import type { DriveOpTransport } from './opSync';
import { IndexedDbOpSyncStore, OpSyncEngine } from './opSync';
import { IndexedDbStorageAdapter } from './storage';
import { storageStatusNotice } from '../state/useSheetStore';

const TODAY = '2026-12-20';

/**
 * A minimal in-memory IndexedDB: one database that outlives adapters, with switchable failures.
 * Like the browser, opening and auto-commit wait for a later task; `commit()` hands the write
 * to storage at once. `unload()` is an immediate reload: work still waiting for a task is lost.
 */
class FakeIndexedDb {
  readonly data = new Map<string, unknown>();
  failWrites = false;
  failOpen: 'error' | 'throw' | null = null;
  /** Abort only this readwrite transaction (1-based), counting every write. */
  failWriteNumber = 0;
  private writes = 0;
  private page = 0;

  unload(): void {
    this.page += 1;
  }

  /** Runs `fn` in a later task unless the page that asked has gone. */
  private later(fn: () => void): void {
    const page = this.page;
    setTimeout(() => { if (page === this.page) fn(); }, 0);
  }

  open(): unknown {
    if (this.failOpen === 'throw') throw new DOMException('The operation is insecure.', 'SecurityError');
    const req: Record<string, unknown> = {};
    this.later(() => {
      if (this.failOpen === 'error') {
        (req.onerror as (() => void) | undefined)?.();
        return;
      }
      req.result = this.db();
      (req.onsuccess as (() => void) | undefined)?.();
    });
    return req;
  }

  private db() {
    return {
      objectStoreNames: { contains: () => true },
      close: () => {},
      transaction: (_store: string, mode: string) => {
        const tx: Record<string, unknown> = {};
        const staged = new Map<string, unknown>();
        const fails = mode === 'readwrite' && (this.failWrites || ++this.writes === this.failWriteNumber);
        let settled = false;
        const settle = () => {
          if (settled) return;
          settled = true;
          // Quota and private-mode failures abort the transaction; they do not fire onerror.
          if (!fails) for (const [k, v] of staged) this.data.set(k, v);
          queueMicrotask(() => ((fails ? tx.onabort : tx.oncomplete) as (() => void) | undefined)?.());
        };
        tx.objectStore = () => ({
          get: (key: string) => {
            const req: Record<string, unknown> = {};
            queueMicrotask(() => {
              req.result = structuredClone(this.data.get(key));
              (req.onsuccess as (() => void) | undefined)?.();
            });
            return req;
          },
          put: (value: unknown, key: string) => staged.set(key, structuredClone(value)),
        });
        tx.commit = settle;
        this.later(settle);
        return tx;
      },
    };
  }
}

/** Lets the current task finish its promise work without starting another task. */
async function endOfTask(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

function install(fake: FakeIndexedDb | undefined) {
  (globalThis as { indexedDB?: unknown }).indexedDB = fake;
}

function edited(name: string): SheetV2 {
  return { ...createBlankSheet(TODAY), name };
}

afterEach(() => install(undefined));

describe('CS-194 no false saved confirmation', () => {
  it('reports memory-only when this browser has no storage, and keeps edits exportable', async () => {
    install(undefined);
    const adapter = new IndexedDbStorageAdapter();
    await adapter.loadSheet();
    expect(await adapter.saveSheet(edited('Wren'))).toBe('memory-only');
    expect(adapter.durability).toBe('memory-only');
    const kept = await adapter.loadSheet();
    expect(kept?.name).toBe('Wren');
    const out = buildBackup(kept!, {}, {});
    expect(JSON.parse(out.json).sheet.name).toBe('Wren');
    expect(out.filename).toMatch(/^character-sheet-backup-wren-.*\.json$/);
  });

  it('falls back when the browser denies even reading indexedDB', async () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() { throw new DOMException('Blocked', 'SecurityError'); },
    });
    try {
      const adapter = new IndexedDbStorageAdapter();
      await adapter.loadSheet();
      expect(await adapter.saveSheet(edited('Robin'))).toBe('memory-only');
      expect((await adapter.loadSheet())?.name).toBe('Robin');
    } finally {
      if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
      else Reflect.deleteProperty(globalThis, 'indexedDB');
    }
  });

  it('never saves over a stored sheet it has not read yet, however slow the read is', async () => {
    const fake = new FakeIndexedDb();
    install(fake);
    fake.data.set('sheet', edited('Months of work'));
    const adapter = new IndexedDbStorageAdapter();
    const before = adapter.saveSheet(edited('Empty, tapped too early'));
    const load = adapter.loadSheet();
    const during = adapter.saveSheet(edited('Empty, tapped too early'));
    expect(await Promise.all([before, during])).toEqual(['memory-only', 'memory-only']);
    expect((await load)?.name).toBe('Months of work');
    expect((await adapter.loadSheet())?.name).toBe('Months of work');
    expect((await new IndexedDbStorageAdapter().loadSheet())?.name).toBe('Months of work');
    expect(await adapter.saveSheet(edited('More work'))).toBe('device');
  });

  it('keeps a copy of a fuller sheet before a much emptier one replaces it, whatever the reason', async () => {
    const fake = new FakeIndexedDb();
    install(fake);
    const quests = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, title: `Quest ${i}` })) as unknown as SheetV2['quests'];
    const full = { ...edited('Months of work'), quests };
    fake.data.set('sheet', full);
    const adapter = new IndexedDbStorageAdapter();
    await adapter.loadSheet();
    // Tidying up a little is ordinary, and keeps no extra copy.
    const tidied = { ...full, quests: quests.slice(2) };
    expect(await adapter.saveSheet(tidied)).toBe('device');
    const settled = () => new Promise((ok) => setTimeout(ok, 5));
    await settled();
    expect(await adapter.loadSafetyCopies()).toEqual([]);
    expect(await adapter.saveSheet(edited('Adventurer'))).toBe('device');
    await settled();
    expect((await adapter.loadSafetyCopies()).map((c) => c.sheet)).toEqual([tidied]);
    expect((await adapter.loadSheet())?.name).toBe('Adventurer');
  });

  it('reports memory-only when opening storage throws or errors', async () => {
    for (const mode of ['throw', 'error'] as const) {
      const fake = new FakeIndexedDb();
      fake.data.set('sheet', edited('Months of work'));
      fake.failOpen = mode;
      install(fake);
      const adapter = new IndexedDbStorageAdapter();
      await adapter.loadSheet();
      expect(await adapter.saveSheet(edited(`Open ${mode}`))).toBe('memory-only');
      expect((await adapter.loadSheet())?.name).toBe(`Open ${mode}`);
      // Storage that comes back mid-visit may hold a sheet nobody has read, so it is left alone until the next start.
      fake.failOpen = null;
      expect(await adapter.saveSheet(edited(`Reopened ${mode}`))).toBe('memory-only');
      expect((await new IndexedDbStorageAdapter().loadSheet())?.name).toBe('Months of work');
    }
  });

  it('a failed write never claims saved, keeps the latest edit, and a retry survives a fresh adapter', async () => {
    const fake = new FakeIndexedDb();
    install(fake);
    const adapter = new IndexedDbStorageAdapter();
    await adapter.loadSheet();
    expect(await adapter.saveSheet(edited('First'))).toBe('device');
    expect(adapter.durability).toBe('device');

    fake.failWrites = true;
    expect(await adapter.saveSheet(edited('Second'))).toBe('memory-only');
    expect(adapter.durability).toBe('memory-only');
    // The stored copy is stale; the session must still show and export the latest edit.
    expect((await adapter.loadSheet())?.name).toBe('Second');
    expect(JSON.parse(buildBackup((await adapter.loadSheet())!, {}, {}).json).sheet.name).toBe('Second');

    fake.failWrites = false;
    expect(await adapter.saveSheet(edited('Third'))).toBe('device');
    expect(adapter.durability).toBe('device');
    const fresh = new IndexedDbStorageAdapter();
    expect((await fresh.loadSheet())?.name).toBe('Third');
  });

  it('keeps the latest edit when a later write fails during an earlier save', async () => {
    const fake = new FakeIndexedDb();
    fake.failWriteNumber = 2;
    install(fake);
    const adapter = new IndexedDbStorageAdapter();
    await adapter.loadSheet();
    const first = adapter.saveSheet(edited('Older'));
    const second = adapter.saveSheet(edited('Newer'));
    expect(await Promise.all([first, second])).toEqual(['device', 'memory-only']);
    expect(adapter.durability).toBe('memory-only');
    const latest = (await adapter.loadSheet())!;
    expect(JSON.parse(buildBackup(latest, {}, {}).json).sheet.name).toBe('Newer');
    expect(await adapter.saveSheet(latest)).toBe('device');
    expect((await new IndexedDbStorageAdapter().loadSheet())?.name).toBe('Newer');
  });

  it('settles saves in edit order when an earlier write fails after a later one starts', async () => {
    const fake = new FakeIndexedDb();
    fake.failWriteNumber = 1;
    install(fake);
    const adapter = new IndexedDbStorageAdapter();
    await adapter.loadSheet();
    const first = adapter.saveSheet(edited('Older'));
    const second = adapter.saveSheet(edited('Newer'));
    expect(await Promise.all([first, second])).toEqual(['memory-only', 'device']);
    expect(adapter.durability).toBe('device');
    expect((await adapter.loadSheet())?.name).toBe('Newer');
    expect((await new IndexedDbStorageAdapter().loadSheet())?.name).toBe('Newer');
  });

  it('the store speaks up when saving drops to memory-only and again when it recovers', () => {
    const down = storageStatusNotice('device', 'memory-only');
    expect(down).toMatch(/not saved/i);
    expect(down).toMatch(/save a backup/i);
    expect(storageStatusNotice('memory-only', 'device')).toMatch(/saved on this device/i);
    expect(storageStatusNotice('device', 'device')).toBeNull();
    expect(storageStatusNotice('memory-only', 'memory-only')).toBeNull();
  });
});

describe('CS-314 last header pin survives immediate reload', () => {
  it('keeps the last pick when the page reloads as soon as it is chosen', async () => {
    const fake = new FakeIndexedDb();
    install(fake);
    const adapter = new IndexedDbStorageAdapter();
    expect(await adapter.loadSheet()).toBeNull(); // the page has loaded and read storage
    for (const pick of ['Skill', 'Enemy', 'Gear']) {
      expect(await adapter.saveSheet(edited(pick))).toBe('device');
    }
    void adapter.saveSheet(edited('Ally'));
    void adapter.incrementPendingEdits();
    await endOfTask();
    fake.unload();
    expect((await new IndexedDbStorageAdapter().loadSheet())?.name).toBe('Ally');
  });

  it('keeps every pick in order when all four land in one burst before reload', async () => {
    const fake = new FakeIndexedDb();
    install(fake);
    const adapter = new IndexedDbStorageAdapter();
    await adapter.loadSheet();
    for (const pick of ['Skill', 'Enemy', 'Gear', 'Ally']) void adapter.saveSheet(edited(pick));
    await endOfTask();
    fake.unload();
    expect((await new IndexedDbStorageAdapter().loadSheet())?.name).toBe('Ally');
  });
});

describe('saves other than the sheet do not fail in silence', () => {
  const drive = {} as DriveOpTransport;
  const open = () => OpSyncEngine.open(new IndexedDbOpSyncStore(), drive, edited('Wren'));
  const edit = (engine: OpSyncEngine, title: string) =>
    engine.recordAll(edited('Wren'), [{ type: 'addQuest', quest: { kind: 'side', title } }], `${TODAY}T12:00:00.000Z`, TODAY);

  it('a change that could not be kept for other devices is reported, and the next save brings it too', async () => {
    const fake = new FakeIndexedDb();
    install(fake);
    const engine = await open();
    const heard: boolean[] = [];
    engine.onSaved = (ok) => heard.push(ok);
    fake.failWrites = true;
    edit(engine, 'Post parcel');
    await engine.flush();
    expect(heard).toEqual([false]);
    fake.failWrites = false;
    edit(engine, 'Ring Odell');
    await engine.flush();
    expect(heard).toEqual([false, true]);
    expect((await open()).pendingPush).toBe(2);
  }, 2000);

  it('settings say where they landed', async () => {
    const fake = new FakeIndexedDb();
    install(fake);
    const adapter = new IndexedDbStorageAdapter();
    expect(await adapter.saveSettings({ a: 1 })).toBe('device');
    fake.failWrites = true;
    expect(await adapter.saveSettings({ a: 2 })).toBe('memory-only');
  });
});
