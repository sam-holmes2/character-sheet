import {
  OP_EGRESS,
  applyRecord,
  makeRecord,
  materialise,
  toCheckpoint,
  type Checkpoint,
  type OpRecord,
} from '../domain/opLog';
import { applySheetOperations, type ActionResult } from '../domain/actions';
import { toSyncPayload } from '../domain/egress';
import type { SheetOperation, SheetV2 } from '../domain/types';

/**
 * CS-12 op-log sync, I/O half. Drive layout (drive.file scope, app folder "Character Sheet"):
 *   ops/<deviceId>/<yyyy-mm>.jsonl   one enveloped OpRecord per line, written only by that device
 *   character-sheet-v2.json          enveloped Checkpoint (sync payload + per-device ops cursor)
 * Shards have one writer each, so pushes never conflict; the checkpoint is written only with
 * an etag precondition, so a lost race just skips compaction until the next sync.
 */

// ---------------------------------------------------------------- envelope

/** Every new Drive file is wrapped, so encryption can be switched on later without a migration. */
export interface Envelope<T> {
  v: 1;
  enc: 'none';
  payload: T;
}

export function wrap<T>(payload: T): Envelope<T> {
  return { v: 1, enc: 'none', payload };
}

/** Parses an envelope at the boundary; anything else is refused rather than guessed at. */
export function unwrap(text: string): unknown {
  const parsed = JSON.parse(text) as Partial<Envelope<unknown>>;
  if (parsed?.v !== 1 || parsed.enc !== 'none' || !('payload' in parsed)) {
    throw new Error('Unsupported Drive envelope');
  }
  return parsed.payload;
}

function parseRecord(raw: unknown): OpRecord | null {
  const r = raw as Partial<OpRecord> | null;
  if (
    !r ||
    typeof r.id !== 'string' ||
    typeof r.deviceId !== 'string' ||
    typeof r.seq !== 'number' ||
    !Number.isInteger(r.seq) ||
    r.seq < 1 ||
    typeof r.at !== 'string' ||
    typeof r.day !== 'string' ||
    !r.op ||
    typeof (r.op as { type?: unknown }).type !== 'string' ||
    OP_EGRESS[(r.op as SheetOperation).type] !== 'sync'
  ) {
    return null;
  }
  return r as OpRecord;
}

/** Shard text -> records; bad or local-only lines are dropped, never applied. */
export function parseShard(text: string): OpRecord[] {
  const out: OpRecord[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = parseRecord(unwrap(line));
      if (rec) out.push(rec);
    } catch {
      // skip a torn or foreign line
    }
  }
  return out;
}

export function shardName(rec: OpRecord): string {
  return `ops/${rec.deviceId}/${rec.at.slice(0, 7)}.jsonl`;
}

/** The last line of defence before a record leaves the device. */
export function serialiseForShard(rec: OpRecord): string {
  if (OP_EGRESS[rec.op.type] !== 'sync') throw new Error(`Refusing to push local-only op ${rec.op.type}`);
  return JSON.stringify(wrap(rec));
}

// ---------------------------------------------------------------- transport

export interface ShardInfo {
  name: string;
  /** Opaque, increasing per change (Drive: modifiedTime). */
  modified: string;
}

export interface DriveOpTransport {
  listShards(changedAfter: string | null): Promise<ShardInfo[]>;
  readShard(name: string): Promise<string | null>;
  appendShard(name: string, lines: string[]): Promise<void>;
  readCheckpoint(): Promise<{ text: string; etag: string } | null>;
  /** Writes only if the stored etag still matches (null = file must not exist yet). */
  writeCheckpoint(text: string, ifMatch: string | null): Promise<boolean>;
}

/** In-memory Drive for tests and offline dev. Never touches the network. */
export class MemoryDriveOpTransport implements DriveOpTransport {
  readonly files = new Map<string, { text: string; modified: string }>();
  private clock = 0;
  private checkpoint: { text: string; etag: string } | null = null;

  private tick(): string {
    this.clock += 1;
    return String(this.clock).padStart(12, '0');
  }

  async listShards(changedAfter: string | null): Promise<ShardInfo[]> {
    return [...this.files.entries()]
      .filter(([, f]) => changedAfter === null || f.modified > changedAfter)
      .map(([name, f]) => ({ name, modified: f.modified }));
  }

  async readShard(name: string): Promise<string | null> {
    return this.files.get(name)?.text ?? null;
  }

  async appendShard(name: string, lines: string[]): Promise<void> {
    const prev = this.files.get(name)?.text ?? '';
    this.files.set(name, { text: prev + lines.map((l) => `${l}\n`).join(''), modified: this.tick() });
  }

  async readCheckpoint(): Promise<{ text: string; etag: string } | null> {
    return this.checkpoint ? { ...this.checkpoint } : null;
  }

  async writeCheckpoint(text: string, ifMatch: string | null): Promise<boolean> {
    if ((this.checkpoint?.etag ?? null) !== ifMatch) return false;
    this.checkpoint = { text, etag: this.tick() };
    return true;
  }

  /** Everything this "Drive" holds, for egress assertions in tests. */
  dump(): string {
    return [...this.files.values()].map((f) => f.text).join('') + (this.checkpoint?.text ?? '');
  }
}

// ---------------------------------------------------------------- local store

export interface OpSyncState {
  deviceId: string;
  /** Last seq this device issued. */
  seq: number;
  /** Made here, not yet confirmed in Drive. */
  outbox: OpRecord[];
  /** Every record known here that the cached checkpoint does not yet include. */
  known: OpRecord[];
  checkpoint: Checkpoint;
  checkpointEtag: string | null;
  /** Shard listing cursor. */
  pulledAfter: string | null;
  /** Set by rebase (Import / Reset): the next sync overwrites Drive's checkpoint with ours. */
  forceCheckpoint?: boolean;
}

export interface OpSyncStore {
  load(): Promise<OpSyncState | null>;
  save(state: OpSyncState): Promise<void>;
}

export function newDeviceId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `d${rand.replace(/-/g, '').slice(0, 12)}`;
}

export function freshState(baseline: SheetV2, deviceId: string = newDeviceId()): OpSyncState {
  return {
    deviceId,
    seq: 0,
    outbox: [],
    known: [],
    checkpoint: { sheet: toSyncPayload(baseline), opsCursor: {} },
    checkpointEtag: null,
    pulledAfter: null,
  };
}

export class MemoryOpSyncStore implements OpSyncStore {
  private state: OpSyncState | null = null;
  async load(): Promise<OpSyncState | null> {
    return this.state ? structuredClone(this.state) : null;
  }
  async save(state: OpSyncState): Promise<void> {
    this.state = structuredClone(state);
  }
}

/** Browser/phone outbox: survives restarts and offline spells. */
export class IndexedDbOpSyncStore implements OpSyncStore {
  private static readonly DB = 'cs-op-sync';
  private static readonly STORE = 'state';

  private open(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IndexedDbOpSyncStore.DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IndexedDbOpSyncStore.STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async load(): Promise<OpSyncState | null> {
    const db = await this.open();
    if (!db) return null;
    return new Promise((resolve, reject) => {
      const req = db.transaction(IndexedDbOpSyncStore.STORE).objectStore(IndexedDbOpSyncStore.STORE).get('v1');
      req.onsuccess = () => resolve((req.result as OpSyncState | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async save(state: OpSyncState): Promise<void> {
    const db = await this.open();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IndexedDbOpSyncStore.STORE, 'readwrite');
      tx.objectStore(IndexedDbOpSyncStore.STORE).put(state, 'v1');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

// ---------------------------------------------------------------- engine

export type SyncStatus = 'synced' | 'saved-locally';

export interface SyncResult {
  sheet: SheetV2;
  status: SyncStatus;
  pushed: number;
  pulled: number;
  compacted: boolean;
  /** Why Drive could not be reached, when status is saved-locally because of an error. */
  error?: string;
}

export class OpSyncEngine {
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private state: OpSyncState,
    private readonly store: OpSyncStore,
    private readonly drive: DriveOpTransport,
  ) {}

  /**
   * `baseline` is this device's sheet before its first logged op. It seeds the checkpoint
   * only if Drive has none yet; otherwise Drive's checkpoint wins on first sync and this
   * device's ops replay on top of it.
   */
  static async open(store: OpSyncStore, drive: DriveOpTransport, baseline: SheetV2): Promise<OpSyncEngine> {
    const existing = await store.load();
    const state = existing ?? freshState(baseline);
    if (!existing) await store.save(state);
    return new OpSyncEngine(state, store, drive);
  }

  get deviceId(): string {
    return this.state.deviceId;
  }

  get pendingPush(): number {
    return this.state.outbox.length;
  }

  /**
   * Applies an op to the device's sheet and, if it may sync, logs it. Synced ops run under
   * the record's deterministic context, so this device builds the same ids every other
   * device will build when it replays the record.
   */
  private applyOne(
    sheet: SheetV2,
    op: SheetOperation,
    seq: number,
    at: string,
    day: string,
  ): { result: ActionResult; rec: OpRecord | null } {
    if (OP_EGRESS[op.type] !== 'sync') {
      return { result: applySheetOperations(sheet, [op], day), rec: null };
    }
    const rec = makeRecord(this.state.deviceId, seq, op, sheet, at, day);
    return { result: applyRecord(sheet, rec), rec };
  }

  record(sheet: SheetV2, op: SheetOperation, at: string, day: string): ActionResult {
    const { result, rec } = this.applyOne(sheet, op, this.state.seq + 1, at, day);
    if (rec) {
      this.state = {
        ...this.state,
        seq: rec.seq,
        outbox: [...this.state.outbox, rec],
        known: [...this.state.known, rec],
      };
      this.persist();
    }
    return result;
  }

  /** Several ops as one user action: one result, aggregated like applySheetOperations, persisted once. */
  recordAll(sheet: SheetV2, ops: readonly SheetOperation[], at: string, day: string): ActionResult {
    let current = sheet;
    let xpGained = 0;
    let leveledUp = false;
    const notices: string[] = [];
    let seq = this.state.seq;
    const added: OpRecord[] = [];
    for (const op of ops) {
      const { result: step, rec } = this.applyOne(current, op, seq + 1, at, day);
      if (rec) {
        seq = rec.seq;
        added.push(rec);
      }
      current = step.sheet;
      xpGained += step.xpGained;
      leveledUp = leveledUp || step.leveledUp;
      if (!notices.includes(step.notice)) notices.push(step.notice);
    }
    if (added.length > 0) {
      this.state = {
        ...this.state,
        seq,
        outbox: [...this.state.outbox, ...added],
        known: [...this.state.known, ...added],
      };
      this.persist();
    }
    return {
      sheet: current,
      undoSnapshot: sheet,
      xpGained,
      leveledUp,
      notice: notices.length > 0 ? notices.join(' · ') : 'No changes',
    };
  }

  /**
   * Import / Reset: the given sheet becomes a fresh checkpoint for every device. Records
   * already known are folded into its cursor (their effects are replaced, not replayed), and
   * unpushed local records are dropped. The UI warns before calling this.
   */
  rebase(sheet: SheetV2): void {
    const opsCursor = { ...this.state.checkpoint.opsCursor };
    for (const rec of this.state.known) opsCursor[rec.deviceId] = Math.max(opsCursor[rec.deviceId] ?? 0, rec.seq);
    opsCursor[this.state.deviceId] = Math.max(opsCursor[this.state.deviceId] ?? 0, this.state.seq);
    this.state = {
      ...this.state,
      outbox: [],
      known: [],
      checkpoint: { sheet: toSyncPayload(sheet), opsCursor },
      forceCheckpoint: true,
    };
    this.persist();
  }

  /**
   * This device takes Drive's shared sheet and forgets its own history. A new device id, because
   * dropped records would leave a gap in the old id's sequence and block everything after it.
   */
  joinShared(): void {
    this.state = freshState(this.state.checkpoint.sheet as SheetV2);
    this.persist();
  }

  /** Serialised writes, so a slow save can never land after a newer one. */
  private persist(): Promise<void> {
    const snapshot = this.state;
    this.saving = this.saving.then(() => this.store.save(snapshot)).catch(() => undefined);
    return this.saving;
  }

  /** Resolves once every queued local save has landed. */
  flush(): Promise<void> {
    return this.saving;
  }

  /** Push the outbox, pull other devices' shards, rebuild the sheet, then try to compact. */
  async sync(local: SheetV2): Promise<SyncResult> {
    let pushed = 0;
    let pulled = 0;
    let online = true;
    let error: string | undefined;
    const fail = (err: unknown) => {
      online = false;
      error = err instanceof Error ? err.message : String(err);
    };

    // 1. Push: group by shard, append, clear only what was written.
    try {
      const groups = new Map<string, OpRecord[]>();
      for (const rec of this.state.outbox) {
        const name = shardName(rec);
        groups.set(name, [...(groups.get(name) ?? []), rec]);
      }
      for (const [name, recs] of groups) {
        await this.drive.appendShard(name, recs.map(serialiseForShard));
        const done = new Set(recs.map((r) => r.id));
        this.state = { ...this.state, outbox: this.state.outbox.filter((r) => !done.has(r.id)) };
        pushed += recs.length;
        await this.persist();
      }
    } catch (err) {
      fail(err);
    }

    // 2. Pull: newer checkpoint first, then shards changed since the last pull.
    if (online) {
      try {
        let remote = await this.drive.readCheckpoint();
        if (this.state.forceCheckpoint) {
          // Import / Reset: our checkpoint replaces Drive's, whatever it holds.
          const ok = await this.drive.writeCheckpoint(JSON.stringify(wrap(this.state.checkpoint)), remote?.etag ?? null);
          if (ok) {
            remote = await this.drive.readCheckpoint();
            this.state = { ...this.state, checkpointEtag: remote?.etag ?? null, forceCheckpoint: false };
          }
        }
        if (this.state.forceCheckpoint) {
          // lost the race this time; retry next sync
        } else if (!remote) {
          // First device ever: its pre-op baseline becomes the shared checkpoint.
          if (await this.drive.writeCheckpoint(JSON.stringify(wrap(this.state.checkpoint)), null)) {
            this.state = { ...this.state, checkpointEtag: (await this.drive.readCheckpoint())?.etag ?? null };
          }
        } else if (remote.etag !== this.state.checkpointEtag) {
          this.adoptCheckpoint(unwrap(remote.text) as Checkpoint, remote.etag);
        }
        const shards = await this.drive.listShards(this.state.pulledAfter);
        const seen = new Set(this.state.known.map((r) => r.id));
        const fresh: OpRecord[] = [];
        let newest = this.state.pulledAfter;
        for (const shard of shards) {
          const text = await this.drive.readShard(shard.name);
          for (const rec of parseShard(text ?? '')) {
            if (seen.has(rec.id) || rec.seq <= (this.state.checkpoint.opsCursor[rec.deviceId] ?? 0)) continue;
            seen.add(rec.id);
            fresh.push(rec);
          }
          if (newest === null || shard.modified > newest) newest = shard.modified;
        }
        pulled = fresh.length;
        this.state = { ...this.state, known: [...this.state.known, ...fresh], pulledAfter: newest };
        await this.persist();
      } catch (err) {
        fail(err);
      }
    }

    // 3. Rebuild from checkpoint + every known record (works offline too).
    const built = materialise(this.state.checkpoint, this.state.known, local);

    // 4. Compact: only records already in Drive may be folded into the checkpoint.
    let compacted = false;
    if (online && this.state.outbox.length === 0 && built.applied > 0) {
      const next = toCheckpoint(built);
      try {
        const ok = await this.drive.writeCheckpoint(JSON.stringify(wrap(next)), this.state.checkpointEtag);
        if (ok) {
          const remote = await this.drive.readCheckpoint();
          this.adoptCheckpoint(next, remote?.etag ?? null);
          await this.persist();
          compacted = true;
        }
      } catch {
        // keep the records; compaction retries next sync
      }
    }

    return {
      sheet: built.sheet,
      status: online && this.state.outbox.length === 0 ? 'synced' : 'saved-locally',
      pushed,
      pulled,
      compacted,
      ...(error ? { error } : {}),
    };
  }

  /** True until this device has adopted or created Drive's shared checkpoint. */
  get neverSynced(): boolean {
    return this.state.checkpointEtag === null;
  }

  /** The sheet as this device should show it now, including edits made while a sync was running. */
  rebuild(local: SheetV2): SheetV2 {
    return materialise(this.state.checkpoint, this.state.known, local).sheet;
  }

  private adoptCheckpoint(cp: Checkpoint, etag: string | null): void {
    const cursor = cp.opsCursor ?? {};
    this.state = {
      ...this.state,
      checkpoint: { sheet: cp.sheet ?? {}, opsCursor: cursor },
      checkpointEtag: etag,
      known: this.state.known.filter((r) => r.seq > (cursor[r.deviceId] ?? 0)),
    };
  }
}
