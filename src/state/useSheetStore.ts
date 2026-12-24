import { localDay, msToMidnight } from '../domain/localDay';
import { askToKeepOwnSheet } from '../adapters/keepData';
import { driveWords } from '../adapters/driveWords';
import { PlainError } from '../domain/plainError';
import { cleanSteveRoster } from '../domain/steveRoster';
import type { ModeEntry } from '../domain/modeInference';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { playLevelDing, playXpBubble } from '../adapters/audio';
import {
  IndexedDbStorageAdapter,
  type StorageAdapter,
  type StorageDurability,
} from '../adapters/storage';
import { markBackedUp } from '../adapters/backupMark';
import { BACKUP_KIND, buildBackup, parseBackup, readPrefs, sheetProblem, type SafetyCopy } from '../adapters/deviceBackup';
import { saveJsonFile } from '../adapters/saveFile';
import { OpeningSheet } from '../ui/OpeningSheet';
import { SheetRecovery } from '../ui/SheetRecovery';
import { applySheetOperations, type ActionResult } from '../domain/actions';
import { keepPrivate, sayPrivateTwice } from '../domain/keepPrivate';
import { LOCAL_ONLY_KEYS, mergePulledSheet } from '../domain/egress';
import { inverseOf } from '../domain/revert';
import { GoogleDriveSignIn, isDriveAuthError, loadGisScript, type DriveSignIn, type DriveSyncSettings } from '../adapters/drive';
import { NativeDriveSignIn } from '../adapters/nativeDriveSignIn';
import { syncBackgroundDriveState } from '../adapters/backgroundSync';
import { reconcileAppNotifications } from '../adapters/notify';
import { isNativeApp } from '../platform';
import { GoogleDriveOpTransport } from '../adapters/driveOpTransport';
import { IndexedDbOpSyncStore, OpSyncEngine } from '../adapters/opSync';
import { modeSegments, modeXpEarned } from '../domain/modeInference';
import { importV1ToV2, normalizeV2 } from '../domain/importV1';
import { createBlankSheet, isUntouchedBlankSheet } from '../domain/blankSheet';
import { createDemoSheet, refreshSteveExample } from '../domain/demoSheet';
import { getCapabilities, setExampleOnScreen } from '../ui/capabilities';
import { isExampleSheet, isSteve, OWN_SHEET_KEY, ownSheetChosen } from '../domain/exampleSheet';
import type {
  ActivityMenuWindow,
  AllyEntry,
  InboxEntry,
  InventoryItem,
  JournalEntry,
  MeasureId,
  NewQuestInput,
  OutlineNode,
  QuestOutcome,
  SheetOperation,
  SheetV2,
  TimelineEvent,
} from '../domain/types';

/** Today, kept right while the app stays open: at midnight, and on coming back to it after the device slept. */
function useToday(): string {
  const [today, setToday] = useState(() => localDay(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      clearTimeout(timer);
      setToday(localDay(new Date()));
      timer = setTimeout(look, msToMidnight(new Date()) + 500);
    };
    look();
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
    };
  }, []);
  return today;
}

/** `signed-out`: edits are saved here and wait for the next sign-in. */
export type DriveStatus = 'signed-out' | 'syncing' | 'synced' | 'saved-locally';

/** A phone must never publish its demo sheet as the shared one just because it signed in first. */
export class NoSharedSheetError extends PlainError {
  constructor() {
    super('This Google account has no shared sheet yet. Sync from your computer first, or start a new sheet here.');
  }
}

const isDemoSheet = (s: SheetV2): boolean => isSteve(s) || s.name === 'Adventurer';

function setOwnSheetChosen(on: boolean): void {
  try {
    if (on) localStorage.setItem(OWN_SHEET_KEY, '1');
    else localStorage.removeItem(OWN_SHEET_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this visit only */
  }
}

/** True when Vite env or `?demo=steve` requests zero-drift Steve demo boot. */
export function isSteveDemoBoot(
  defaultSheet: string | undefined = import.meta.env.VITE_DEFAULT_SHEET,
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): boolean {
  if (defaultSheet === 'steve') return !ownSheetChosen();
  if (!search) return false;
  return new URLSearchParams(search).get('demo') === 'steve';
}

/** Something of the person's own is on the sheet now, so ask the browser not to clear it when space runs low. */
function protectOwnSheet(next: SheetV2): void {
  if (!isSteve(next) && !isUntouchedBlankSheet(next)) void askToKeepOwnSheet();
}

const SYNC_AFTER_EDIT_MS = 5_000;
const SYNC_EVERY_MS = 60_000;

/** CS-194: what to tell the user when sheet saves change where they land; null when unchanged. */
export function storageStatusNotice(prev: StorageDurability, next: StorageDurability): string | null {
  if (prev === next) return null;
  return next === 'memory-only'
    ? 'Not saved on this device. Save a backup from Settings before closing.'
    : 'Your sheet is saved on this device again.';
}

export interface SheetStoreValue {
  sheet: SheetV2;
  todayIso: string;
  loading: boolean;
  canUndo: boolean;
  pendingEdits: number;
  /** CS-194: `memory-only` means the latest edits are lost on close unless exported. */
  storageDurability: StorageDurability;
  /** Everything on this device in one file the player keeps (never uploaded, no keys or sign-ins). */
  saveBackup: () => Promise<void>;
  /** Everything stored on this device, by key. */
  readDeviceRecords: () => Promise<Record<string, unknown>>;
  loadSafetyCopies: () => Promise<SafetyCopy[]>;
  lastNotice: string | null;
  noticeStays: boolean;
  /** Goes up with each change that Undo can take back, so a notice knows whether to offer it. */
  undoableChanges: number;
  recordCheckIn: (patch: Partial<Record<MeasureId, number>>, note?: string, dateIso?: string) => void;
  toggleQuestDoneToday: (questId: string, dateIso?: string) => void;
  setQuestOutcome: (questId: string, outcome: QuestOutcome | 'clear', dateIso?: string) => void;
  addQuest: (input: NewQuestInput) => void;
  shiftQuestOccurrence: (questId: string, fromDateIso: string, toDateIso: string | 'skip') => void;
  adjustSkillMastery: (skillId: string, nextMastery: number) => void;
  hitEnemy: (enemyId: string, deltaHp: number) => void;
  appendInboxEntry: (text: string, parentId?: string) => void;
  removeInboxEntry: (entryId: string) => void;
  submitInboxOutline: (nodes: readonly OutlineNode[], atIso?: string) => InboxEntry[];
  upsertAlly: (ally: Omit<AllyEntry, 'id'> & { id?: string }) => void;
  removeAlly: (allyId: string) => void;
  togglePinAlly: (allyId: string) => void;
  equipHeaderScene: (allyId: string | null) => void;
  upsertInventoryItem: (item: Omit<InventoryItem, 'id'> & { id?: string }) => void;
  removeInventoryItem: (itemId: string) => void;
  reorderInventoryItem: (itemId: string, direction: 'up' | 'down') => void;
  addJournalEntry: (entry: Omit<JournalEntry, 'id'> & { id?: string }) => void;
  addTimelineEvent: (event: Omit<TimelineEvent, 'id'> & { id?: string }) => void;
  upsertActivityMenu: (menu: ActivityMenuWindow) => void;
  removeActivityMenu: (menuId: string) => void;
  logActivityChoice: (windowId: string, activityTitle: string, dateIso?: string) => void;
  applyOperations: (ops: readonly SheetOperation[], dateIso?: string) => ActionResult;
  recordAutoMode: (entry: ModeEntry) => void;
  /** Silent, idempotent top-up of today's time-in-mode XP (not an edit, so no Undo entry). */
  syncModeXp: (dateIso: string, fromMs: number, toMs: number) => void;
  undo: () => boolean;
  /** Restores a backup or a plain sheet file. Throws, changing nothing, if the sheet in it is not whole. */
  importJson: (raw: unknown) => void;
  driveStatus: DriveStatus;
  driveError: string | null;
  driveJoined: boolean;
  /** Signs in (needs a click) and syncs. Resolves false if the user declines joining an existing shared sheet. */
  connectDrive: (clientId: string, options?: { startNew?: boolean }) => Promise<boolean>;
  syncNow: () => Promise<void>;
  getLatestSheet: () => SheetV2;
  /** `stays` is for something not saved or not done: on a computer it is there until they close it. */
  notify: (message: string, stays?: boolean) => void;
  reloadLocalDevSheet: () => Promise<boolean>;
  resetToStarter: () => void;
  /** Leaves the example and starts a blank sheet of the visitor's own, on this device. */
  startOwnSheet: () => void;
  dismissNotice: () => void;
}

async function fetchLocalDevSheet(): Promise<SheetV2 | null> {
  if (!import.meta.env.DEV || typeof fetch === 'undefined') return null;
  try {
    const caps = await getCapabilities();
    if (!caps.localSheet) return null;
    const res = await fetch('/__local-sheet.json', { signal: AbortSignal.timeout(15_000) });
    if (!res.ok || res.status !== 200) return null;
    const raw: unknown = await res.json();
    return importV1ToV2(raw);
  } catch {
    return null;
  }
}

const SheetStoreContext = createContext<SheetStoreValue | null>(null);

export interface SheetProviderProps {
  children: ReactNode;
  storage?: StorageAdapter;
  todayIso?: string;
}

const MAX_UNDO_HISTORY = 25;

/**
 * One undoable step. `op` steps undo by a reversing op (only what that step changed, so other
 * devices' edits survive); `replace` steps (Import, Reset, Drive pull) undo by rebasing back.
 */
interface UndoEntry {
  before: SheetV2;
  after: SheetV2;
  kind: 'op' | 'replace';
}

/** What to say once the app has restarted after restoring a backup. */
const RESTORED = 'cs-restored';

export function SheetProvider({
  children,
  storage: providedStorage,
  todayIso: providedTodayIso,
}: SheetProviderProps) {
  const storageRef = useRef<StorageAdapter>(providedStorage ?? new IndexedDbStorageAdapter());
  const today = useToday();
  const todayIso = providedTodayIso ?? today;

  const [sheet, setSheet] = useState<SheetV2>(() =>
    isSteveDemoBoot() ? createDemoSheet(todayIso) : createBlankSheet(todayIso),
  );
  const sheetRef = useRef<SheetV2>(sheet);
  // Before any panel can fetch: the private add-on is off while Steve is on screen.
  useLayoutEffect(() => setExampleOnScreen(isExampleSheet(sheet)), [sheet]);
  const [loading, setLoading] = useState(true);
  /** Set when the stored sheet could not be opened. Nothing is written until the player chooses. */
  const [recovery, setRecovery] = useState<{ stored: unknown; copies: SafetyCopy[] } | null>(null);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const undoStackRef = useRef<UndoEntry[]>(undoStack);
  /** CS-12: every sheet change is recorded here as an op, then synced while signed in. */
  const engineRef = useRef<OpSyncEngine | null>(null);
  const [signIn] = useState<DriveSignIn>(() => (isNativeApp() ? new NativeDriveSignIn() : new GoogleDriveSignIn()));
  const replacedRef = useRef<SheetV2 | null>(null);
  const signInRef = useRef(signIn);
  const driveRef = useRef(
    new GoogleDriveOpTransport({ getToken: signIn.getToken, rejectToken: () => signIn.rejectToken() }),
  );
  const syncingRef = useRef<Promise<void> | null>(null);
  const [driveStatus, setDriveStatus] = useState<DriveStatus>('signed-out');
  const [driveReady, setDriveReady] = useState(false);
  const [driveJoined, setDriveJoined] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [pendingEdits, setPendingEdits] = useState(0);
  const [lastNotice, showNotice] = useState<string | null>(null);
  const [noticeStays, setNoticeStays] = useState(false);
  const setLastNotice = useCallback((text: string | null, stays = false) => {
    showNotice(text);
    setNoticeStays(stays);
  }, []);
  const [undoableChanges, setUndoableChanges] = useState(0);
  const [storageDurability, setStorageDurability] = useState<StorageDurability>('device');
  const saveRevision = useRef(0);
  /** The day whose missed quests have been rolled forward. */
  const rolledDay = useRef<string | null>(null);
  const durabilityRef = useRef<StorageDurability>('device');

  /** Every sheet save goes through here so the UI never shows a save that did not land. */
  const saveSheet = useCallback(async (next: SheetV2): Promise<StorageDurability> => {
    const revision = ++saveRevision.current;
    const landed = await storageRef.current.saveSheet(next);
    if (revision !== saveRevision.current) return landed;
    const notice = storageStatusNotice(durabilityRef.current, landed);
    durabilityRef.current = landed;
    setStorageDurability(landed);
    if (notice) setLastNotice(notice, landed !== 'device');
    return landed;
  }, []);

  /**
   * The one funnel: every sheet change is an op, applied through the sync engine (which logs
   * synced ops to its outbox) or, before the engine has loaded, applied directly.
   */
  const runOps = useCallback(
    (current: SheetV2, asked: readonly SheetOperation[], dateIso: string): ActionResult => {
      const ops = sayPrivateTwice(keepPrivate(asked, current));
      const engine = engineRef.current;
      return engine
        ? engine.recordAll(current, ops, new Date().toISOString(), dateIso)
        : applySheetOperations(current, ops, dateIso);
    },
    [],
  );

  /** CS-28: missed recurring quests log Didn't do and roll forward. */
  const rollForward = useCallback(async (day: string) => {
    rolledDay.current = day;
    const rolled = runOps(sheetRef.current, [{ type: 'rollForwardQuests', todayIso: day }], day).sheet;
    if (rolled === sheetRef.current) return;
    sheetRef.current = rolled;
    setSheet(rolled);
    await saveSheet(rolled);
  }, [runOps, saveSheet]);

  // Read once. Reading again at midnight could put back a sheet from before the latest change.
  const firstDay = useRef(todayIso).current;
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [stored, pending] = await Promise.all([
          storageRef.current.loadSheet(),
          storageRef.current.getPendingEditsCount(),
        ]);
        if (!active) return;
        const store = storageRef.current;
        if (store.sheetUnreadable || (stored && sheetProblem(stored))) {
          const copies = store.sheetUnreadable ? [] : ((await store.loadSafetyCopies?.()) ?? []);
          if (active) setRecovery({ stored, copies });
          return;
        }
        if (stored) await store.keepSafetyCopy?.(stored);
        if (!active) return;
        // A visitor who chose their own sheet never gets Steve back, even if the blank sheet's save
        // had not finished before they reloaded.
        const saved = stored && ownSheetChosen() && isSteve(stored) ? null : stored;
        const steveBoot = isSteveDemoBoot();
        const canOverrideWithLocalDev = import.meta.env.DEV && (!saved || isDemoSheet(saved));
        const shouldLoadSteve = steveBoot && (!saved || isUntouchedBlankSheet(saved));
        if (saved && !canOverrideWithLocalDev && !shouldLoadSteve) {
          const loaded = normalizeV2(saved as unknown as Record<string, unknown>);
          const example = steveBoot && !ownSheetChosen();
          const cleaned = example ? cleanSteveRoster(loaded) : loaded;
          const normalized = example ? refreshSteveExample(cleaned) : cleaned;
          if (cleaned !== loaded) await saveSheet(normalized);
          sheetRef.current = normalized;
          setSheet(normalized);
        } else {
          const localDev = canOverrideWithLocalDev ? await fetchLocalDevSheet() : null;
          if (!active) return;
          const fallback = shouldLoadSteve
            ? createDemoSheet(firstDay)
            : saved
              ? normalizeV2(saved as unknown as Record<string, unknown>)
              : createBlankSheet(firstDay);
          const initial = localDev ?? fallback;
          sheetRef.current = initial;
          setSheet(initial);
          await saveSheet(initial);
          if (localDev) {
            setLastNotice(`Loaded local dev sheet (${localDev.name})`);
          }
        }
        setPendingEdits(pending);
        try {
          const engine = await OpSyncEngine.open(new IndexedDbOpSyncStore(), driveRef.current, sheetRef.current);
          if (active) {
            engineRef.current = engine;
            // The shared sheet never holds the raw log, calendar or mode history, so they come from the sheet here before the restore.
            engine.onReplacing = async (sheet) =>
              storageRef.current.keepSafetyCopy?.(mergePulledSheet(normalizeV2({ ...sheet }), replacedRef.current ?? sheetRef.current), true, 'devices');
            let kept = true;
            engine.onSaved = (ok) => {
              // Only someone whose devices share a sheet loses anything by it.
              if (!ok && kept && !engine.neverSynced) setLastNotice('Your last change is not saved for your other devices yet. Keep the app open until it has synced.', true);
              kept = ok;
            };
            if (!engine.neverSynced) setDriveJoined(true);
          }
        } catch {
          // no IndexedDB: changes still apply, they just are not logged for sync
        }
        if (!active) return;
        await rollForward(firstDay);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [firstDay, rollForward, saveSheet]);

  // The app was left open into a new day.
  useEffect(() => {
    if (loading || recovery || rolledDay.current === todayIso) return;
    void storageRef.current.keepSafetyCopy?.(sheetRef.current);
    void rollForward(todayIso);
  }, [loading, recovery, todayIso, rollForward]);

  const persistNext = useCallback((nextSheet: SheetV2) => {
    void saveSheet(nextSheet);
    void storageRef.current.incrementPendingEdits().then((count) => {
      setPendingEdits(count);
    });
  }, [saveSheet]);

  const pushUndo = useCallback((entry: UndoEntry) => {
    const next = [...undoStackRef.current.slice(-(MAX_UNDO_HISTORY - 1)), entry];
    undoStackRef.current = next;
    setUndoStack(next);
    setUndoableChanges((n) => n + 1);
  }, []);

  const commitTransition = useCallback(
    (run: (current: SheetV2) => ActionResult): ActionResult => {
      const current = sheetRef.current;
      const result = run(current);
      if (result.sheet !== current) {
        sheetRef.current = result.sheet;
        setSheet(result.sheet);
        pushUndo({ before: result.undoSnapshot, after: result.sheet, kind: 'op' });
        persistNext(result.sheet);
        protectOwnSheet(result.sheet);
      }

      if (result.notice) setLastNotice(result.notice);
      if (result.leveledUp) {
        playLevelDing();
      } else if (result.xpGained > 0) {
        playXpBubble();
      }
      return result;
    },
    [persistNext, pushUndo],
  );

  const dispatch = useCallback(
    (ops: readonly SheetOperation[], dateIso: string = todayIso): ActionResult =>
      commitTransition((cur) => runOps(cur, ops, dateIso)),
    [commitTransition, runOps, todayIso],
  );

  /** CS-33/36: auto-detected mode transitions are history, not user edits, so they skip Undo. */
  const recordAutoMode = useCallback(
    (entry: ModeEntry) => {
      const current = sheetRef.current;
      const next = runOps(current, [{ type: 'logMode', entry }], todayIso).sheet;
      if (next === current) return;
      sheetRef.current = next;
      setSheet(next);
      persistNext(next);
    },
    [persistNext, runOps, todayIso],
  );

  // Restarting after a full restore clears Undo, so say where the sheet from before went.
  useEffect(() => {
    const words = sessionStorage.getItem(RESTORED);
    if (loading || !words) return;
    sessionStorage.removeItem(RESTORED);
    setLastNotice(words);
  }, [loading]);

  /** Whole-sheet replacement (Import, Reset, Drive pull): a fresh checkpoint for every device. */
  const replaceSheet = useCallback(
    (next: SheetV2, persist: boolean) => {
      const before = sheetRef.current;
      replacedRef.current = before;
      if (!isUntouchedBlankSheet(before)) void storageRef.current.keepSafetyCopy?.(before, true);
      engineRef.current?.rebase(next);
      pushUndo({ before, after: next, kind: 'replace' });
      sheetRef.current = next;
      setSheet(next);
      if (persist) persistNext(next);
      protectOwnSheet(next);
    },
    [persistNext, pushUndo],
  );

  const syncModeXp = useCallback(
    (dateIso: string, fromMs: number, toMs: number) => {
      const current = sheetRef.current;
      const total = modeXpEarned(modeSegments(current.modeLog ?? [], fromMs, toMs)).total;
      const already = current.xpLog
        .filter((e) => e.sourceType === 'mode' && e.sourceId === `mode-${dateIso}`)
        .reduce((sum, e) => sum + e.amount, 0);
      if (total <= already) return;
      const next = runOps(current, [{ type: 'setModeXp', dateIso, total }], dateIso).sheet;
      sheetRef.current = next;
      setSheet(next);
      persistNext(next);
    },
    [persistNext, runOps],
  );

  const undo = useCallback((): boolean => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return false;
    const entry = stack[stack.length - 1];
    const nextStack = stack.slice(0, -1);
    undoStackRef.current = nextStack;
    setUndoStack(nextStack);
    const current = sheetRef.current;
    let restored: SheetV2;
    if (entry.kind === 'replace' || !engineRef.current) {
      engineRef.current?.rebase(entry.before);
      restored = entry.before;
    } else {
      const patches = inverseOf(entry.before, entry.after);
      restored = patches ? runOps(current, [{ type: 'revert', patches }], todayIso).sheet : current;
      // Local-only fields never travel in ops; put back exactly what this step changed.
      const out = { ...(restored as unknown as Record<string, unknown>) };
      const b = entry.before as unknown as Record<string, unknown>;
      const a = entry.after as unknown as Record<string, unknown>;
      for (const key of LOCAL_ONLY_KEYS as string[]) {
        if (b[key] !== a[key]) out[key] = b[key];
      }
      restored = out as unknown as SheetV2;
    }
    sheetRef.current = restored;
    setSheet(restored);
    persistNext(restored);
    setLastNotice('Undid last change');
    return true;
  }, [persistNext, runOps, todayIso]);

  const importJson = useCallback(
    (raw: unknown) => {
      const { sheet: imported, records, prefs } = parseBackup(raw);
      const kept = !isUntouchedBlankSheet(sheetRef.current);
      replaceSheet(imported, true);
      if ((raw as { kind?: unknown } | null)?.kind === BACKUP_KIND) markBackedUp();
      for (const [key, value] of Object.entries(prefs)) {
        try {
          if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
        } catch {
          break; // storage blocked: the sheet still restores
        }
      }
      setLastNotice(`Imported sheet for ${imported.name}`);
      if (Object.keys(records).length === 0) return;
      void (async () => {
        try {
          await storageRef.current.restoreRecords?.(records);
          if ((await saveSheet(sheetRef.current)) !== 'device') return;
          await engineRef.current?.flush();
          // An open chat still holds what it knew before, and would save that over the restored record.
          sessionStorage.setItem(RESTORED, `${imported.name} is restored.${kept ? ' Your sheet from before is kept in Settings, Restore.' : ''}`);
          window.location.reload();
        } catch {
          setLastNotice('Your sheet is back, but some chats or settings are not. Keep the backup, free up some space on this device and restore it again.', true);
        }
      })();
    },
    [replaceSheet, saveSheet],
  );

  const resetToStarter = useCallback(() => {
    const starter = createDemoSheet(todayIso);
    setOwnSheetChosen(false);
    replaceSheet(starter, true);
    setLastNotice('Loaded the Steve example');
  }, [todayIso, replaceSheet]);

  const startOwnSheet = useCallback(() => {
    setOwnSheetChosen(true);
    const blank = createBlankSheet(todayIso);
    replaceSheet(blank, false);
    void storageRef.current.incrementPendingEdits().then(setPendingEdits);
    void saveSheet(blank).then((landed) => {
      if (sheetRef.current !== blank) return;
      // The first steps say it is saved here, so only a failure needs a message.
      setLastNotice(landed === 'device' ? null : storageStatusNotice('device', 'memory-only'), true);
    });
  }, [todayIso, replaceSheet, saveSheet]);

  const saveBackup = useCallback(async () => {
    try {
      const records = (await storageRef.current.readRecords?.()) ?? {};
      const { filename, json } = buildBackup(sheetRef.current, records, readPrefs(localStorage));
      if (await saveJsonFile(filename, json)) {
        markBackedUp();
        setLastNotice('Backup saved. Keep the file somewhere safe.');
      }
    } catch {
      setLastNotice('The backup was not saved. Your sheet has not changed. Try again.', true);
    }
  }, []);

  const readDeviceRecords = useCallback(async () => (await storageRef.current.readRecords?.()) ?? {}, []);

  const loadSafetyCopies = useCallback(async () => (await storageRef.current.loadSafetyCopies?.()) ?? [], []);

  const reloadLocalDevSheet = useCallback(async (): Promise<boolean> => {
    const localDev = await fetchLocalDevSheet();
    if (!localDev) {
      setLastNotice('No local-data/my-sheet.json found');
      return false;
    }
    replaceSheet(localDev, true);
    setLastNotice(`Reloaded local dev sheet (${localDev.name})`);
    return true;
  }, [replaceSheet]);

  const syncNow = useCallback((): Promise<void> => {
    if (syncingRef.current) return syncingRef.current;
    const engine = engineRef.current;
    if (!engine || !signInRef.current.signedIn) {
      setDriveStatus('signed-out');
      setDriveReady(false);
      return Promise.resolve();
    }
    setDriveStatus('syncing');
    const run = (async () => {
      try {
        const result = await engine.sync(sheetRef.current);
        // Edits made while that ran are in the engine's log, so rebuild rather than use its copy.
        const next = engine.rebuild(sheetRef.current);
        if (JSON.stringify(next) !== JSON.stringify(sheetRef.current)) {
          sheetRef.current = next;
          setSheet(next);
          await saveSheet(next);
        }
        setPendingEdits(engine.pendingPush);
        if (engine.pendingPush === 0) await storageRef.current.clearPendingEdits();
        if (!engine.neverSynced) setDriveJoined(true);
        const signedOut = !signInRef.current.signedIn || isDriveAuthError(result.error);
        if (signedOut) {
          setDriveStatus('signed-out');
          setDriveReady(false);
          setDriveError(driveWords(result.error ?? 'Sign in to Google Drive to sync', durabilityRef.current === 'device'));
          if (isNativeApp()) void syncBackgroundDriveState({ enabled: false });
        } else {
          setDriveStatus(result.status);
          setDriveError(result.error ? driveWords(result.error, durabilityRef.current === 'device') : null);
          if (isNativeApp() && !engine.neverSynced) void syncBackgroundDriveState({ enabled: true });
        }
        if (isNativeApp()) void reconcileAppNotifications(sheetRef.current);
      } catch (err) {
        const signedOut = !signInRef.current.signedIn || isDriveAuthError(err);
        if (signedOut) {
          setDriveStatus('signed-out');
          setDriveReady(false);
          if (isNativeApp()) void syncBackgroundDriveState({ enabled: false });
        } else {
          setDriveStatus('saved-locally');
        }
        setDriveError(driveWords(err, durabilityRef.current === 'device'));
      } finally {
        syncingRef.current = null;
      }
    })();
    syncingRef.current = run;
    return run;
  }, [saveSheet]);

  const connectDrive = useCallback(
    async (clientId: string, options: { startNew?: boolean } = {}): Promise<boolean> => {
      await signInRef.current.connect(clientId);
      const engine = engineRef.current;
      if (!engine) throw new PlainError('This browser cannot keep changes to sync. Save a backup, then use another browser or the app.');
      if (engine.neverSynced) {
        if (await driveRef.current.readCheckpoint()) {
          const mine = sheetRef.current;
          // "Adventurer" is also the name of a real sheet nobody has named yet: ask before replacing that.
          const replaceable = isNativeApp() && (isUntouchedBlankSheet(mine) || (isDemoSheet(mine) && mine.name !== 'Adventurer'));
          const join = replaceable || window.confirm(
            'Drive already holds your shared sheet. Use it here? It replaces the sheet in this browser, so Save a backup of this one first if you want to keep it.',
          );
          if (!join) return false;
          await storageRef.current.keepSafetyCopy?.(mine, true);
          engine.joinShared();
        } else if (isNativeApp() && !options.startNew) {
          throw new NoSharedSheetError();
        } else {
          engine.rebase(sheetRef.current); // the first device shares exactly what it shows
        }
      }
      setDriveJoined(true);
      setDriveReady(true);
      if (isNativeApp()) void syncBackgroundDriveState({ enabled: true });
      await syncNow();
      return true;
    },
    [syncNow],
  );

  // Browsers: Google's sign-in lasts about an hour and its popup needs a click. Once this browser
  // has joined the shared sheet, the first click or key press after sign-in lapses resumes sync.
  useEffect(() => {
    const engine = engineRef.current;
    if (loading || isNativeApp() || driveStatus !== 'signed-out' || !engine || !driveJoined) return;
    let active = true;
    let busy = false;
    let clientId = '';
    void storageRef.current.loadSettings<DriveSyncSettings>().then((s) => {
      if (active) clientId = s?.googleClientId?.trim() ?? '';
    });
    void loadGisScript().catch(() => undefined);
    const resume = (e: Event) => {
      if (e.type === 'keydown' && e.target instanceof HTMLElement) {
        const tag = e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) return;
      }
      // The Settings sync button and header pill sign in by themselves.
      if (!clientId || busy || (e.target instanceof Element && e.target.closest('[data-drive-status]'))) return;
      busy = true;
      void connectDrive(clientId)
        .then((ok) => {
          if (ok && active) stop();
        })
        .catch((err: unknown) => {
          if (active) setDriveError(driveWords(err, durabilityRef.current === 'device'));
        })
        .finally(() => {
          busy = false;
        });
    };
    const stop = () => {
      window.removeEventListener('pointerdown', resume, true);
      window.removeEventListener('keydown', resume, true);
    };
    window.addEventListener('pointerdown', resume, true);
    window.addEventListener('keydown', resume, true);
    return () => {
      active = false;
      stop();
    };
  }, [loading, driveStatus, driveJoined, connectDrive]);

  // Web (sessionStorage) and Android (Play services): resume earlier sign-in on launch once joined.
  useEffect(() => {
    if (loading || !engineRef.current || engineRef.current.neverSynced) return;
    let active = true;
    void signInRef.current.resume().then((ok) => {
      if (!active || !ok) return;
      setDriveJoined(true);
      setDriveReady(true);
      if (isNativeApp()) void syncBackgroundDriveState({ enabled: true });
      void syncNow();
    });
    return () => {
      active = false;
    };
  }, [loading, syncNow]);

  // Sync soon after an edit, every minute, and on coming back to the tab; only once joined.
  useEffect(() => {
    if (!driveReady) return;
    const timer = setTimeout(() => void syncNow(), SYNC_AFTER_EDIT_MS);
    return () => clearTimeout(timer);
  }, [driveReady, pendingEdits, syncNow]);
  useEffect(() => {
    if (!driveReady) return;
    const tick = () => void syncNow();
    const id = setInterval(tick, SYNC_EVERY_MS);
    const onShow = () => document.visibilityState === 'visible' && tick();
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [driveReady, syncNow]);

  const getLatestSheet = useCallback(() => sheetRef.current, []);
  const notify = setLastNotice;

  const value = useMemo<SheetStoreValue>(
    () => ({
      sheet,
      todayIso,
      loading,
      canUndo: undoStack.length > 0,
      pendingEdits,
      storageDurability,
      saveBackup,
      readDeviceRecords,
      loadSafetyCopies,
      lastNotice,
      noticeStays,
      undoableChanges,
      recordCheckIn: (patch, note, dateIso) => {
        dispatch([{ type: 'checkIn', patch, note, dateIso: dateIso ?? todayIso, only: true }]);
      },
      toggleQuestDoneToday: (questId, dateIso) => {
        const targetDate = dateIso ?? todayIso;
        dispatch([{ type: 'toggleQuestDone', questId, dateIso: targetDate }], targetDate);
      },
      setQuestOutcome: (questId, outcome, dateIso) => {
        const targetDate = dateIso ?? todayIso;
        // The change names its own day, and still happens today: clearing an old day must not ask for it again.
        dispatch([{ type: 'setQuestOutcome', questId, outcome, dateIso: targetDate }]);
      },
      addQuest: (quest) => {
        dispatch([{ type: 'addQuest', quest }]);
      },
      shiftQuestOccurrence: (questId, fromDateIso, toDateIso) => {
        dispatch([{ type: 'shiftQuestOccurrence', questId, fromDateIso, toDateIso }]);
      },
      adjustSkillMastery: (skillId, mastery) => {
        dispatch([{ type: 'adjustSkillMastery', skillId, mastery }]);
      },
      hitEnemy: (enemyId, deltaHp) => {
        dispatch([{ type: 'hitEnemy', enemyId, deltaHp }]);
      },
      appendInboxEntry: (text, parentId) => {
        dispatch([{ type: 'appendInboxEntry', text, parentId }]);
      },
      removeInboxEntry: (entryId) => {
        dispatch([{ type: 'removeInboxEntry', entryId }]);
      },
      submitInboxOutline: (nodes, atIso) => {
        const before = new Set(sheetRef.current.inbox.map((e) => e.id));
        const result = dispatch([{ type: 'submitInboxOutline', nodes: [...nodes], atIso }]);
        return result.sheet.inbox.filter((e) => !before.has(e.id));
      },
      upsertAlly: (ally) => {
        dispatch([{ type: 'upsertAlly', ally }]);
      },
      removeAlly: (allyId) => {
        dispatch([{ type: 'removeAlly', allyId }]);
      },
      togglePinAlly: (allyId) => {
        dispatch([{ type: 'togglePinAlly', allyId }]);
      },
      equipHeaderScene: (allyId) => {
        dispatch([{ type: 'equipHeaderScene', allyId }]);
      },
      upsertInventoryItem: (item) => {
        dispatch([{ type: 'upsertInventoryItem', item }]);
      },
      removeInventoryItem: (itemId) => {
        dispatch([{ type: 'removeInventoryItem', itemId }]);
      },
      reorderInventoryItem: (itemId, direction) => {
        dispatch([{ type: 'reorderInventoryItem', itemId, direction }]);
      },
      addJournalEntry: (entry) => {
        dispatch([{ type: 'addJournalEntry', entry }]);
      },
      addTimelineEvent: (event) => {
        dispatch([{ type: 'addTimelineEvent', event }]);
      },
      upsertActivityMenu: (menu) => {
        dispatch([{ type: 'upsertActivityMenu', menu }]);
      },
      removeActivityMenu: (menuId) => {
        dispatch([{ type: 'removeActivityMenu', menuId }]);
      },
      logActivityChoice: (windowId, activityTitle, dateIso) => {
        dispatch([{ type: 'logActivityChoice', windowId, activityTitle, dateIso: dateIso ?? todayIso }]);
      },
      recordAutoMode,
      syncModeXp,
      applyOperations: (ops, dateIso) => dispatch(ops, dateIso ?? todayIso),
      undo,
      importJson,
      driveStatus,
      driveError,
      driveJoined,
      connectDrive,
      syncNow,
      getLatestSheet,
      notify,
      reloadLocalDevSheet,
      resetToStarter,
      startOwnSheet,
      dismissNotice: () => setLastNotice(null),
    }),
    [
      sheet,
      todayIso,
      loading,
      undoStack.length,
      pendingEdits,
      storageDurability,
      saveBackup,
      readDeviceRecords,
      loadSafetyCopies,
      lastNotice,
      noticeStays,
      undoableChanges,
      dispatch,
      undo,
      importJson,
      driveStatus,
      driveError,
      driveJoined,
      connectDrive,
      syncNow,
      getLatestSheet,
      notify,
      reloadLocalDevSheet,
      resetToStarter,
      startOwnSheet,
      recordAutoMode,
      syncModeXp,
    ],
  );

  // Dev-only (localhost Vite): lets a local agent apply qualified operations through the same Undo boundary.
  useEffect(() => {
    // Not until the saved sheet is in: a change made before that would be replaced by it.
    if (!import.meta.env.DEV || loading) return;
    (window as unknown as { __csApplyOperations?: SheetStoreValue['applyOperations'] }).__csApplyOperations =
      value.applyOperations;
  }, [value.applyOperations, loading]);

  if (recovery) {
    const store = storageRef.current;
    const setAside = async () => {
      if (!(await store.setSheetAside?.(recovery.stored))) throw new PlainError('This device has no room to keep the old sheet. It has not changed. Save a backup, free up some space and try again.');
    };
    const open = async (next: SheetV2) => {
      if ((await store.saveSheet(next)) !== 'device') throw new PlainError('That sheet could not be saved on this device. Your old one has not changed. Free up some space and try again.');
      window.location.reload();
    };
    return createElement(SheetRecovery, {
      ...recovery,
      onSaveBackup: async () => {
        const { filename, json } = buildBackup(recovery.stored, (await store.readRecords?.()) ?? {}, readPrefs(localStorage));
        return saveJsonFile(filename, json);
      },
      onUseCopy: async (copy: SafetyCopy) => {
        const sheetCopy = importV1ToV2(copy.sheet);
        await setAside();
        await open(sheetCopy);
      },
      onStartNew: async () => {
        await setAside();
        await open(createBlankSheet(todayIso));
      },
      onContinueUnsaved: () => {
        setRecovery(null);
        void saveSheet(sheetRef.current); // storage refuses the write, which raises the "not saved" warning
      },
    });
  }

  // Until the saved sheet is in, there is only an empty one, and a change to that would be lost or replace it.
  if (loading) return createElement(OpeningSheet);

  return createElement(SheetStoreContext.Provider, { value }, children);
}

export function useSheetStore(): SheetStoreValue {
  const ctx = useContext(SheetStoreContext);
  if (!ctx) {
    throw new Error('useSheetStore must be used inside a SheetProvider');
  }
  return ctx;
}
