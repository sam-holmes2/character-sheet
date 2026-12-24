import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTO_REFRESH_MS,
  inferMode,
  latestManualEntry,
  latestModeEntry,
  pickSessionMode,
  type ModeId,
} from '../domain/modeInference';
import { ownWindDown } from '../domain/activityMenu';
import { useSheetStore } from '../state/useSheetStore';
import { useCapabilities } from './capabilities';

const POLL_MS = 60_000;
const HEARTBEAT_KEY = 'cs:mode-heartbeat';
const HEARTBEAT_GAP_MS = 5 * 60_000;

function readHeartbeat(): number | null {
  try {
    const raw = localStorage.getItem(HEARTBEAT_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeHeartbeat(ms: number): void {
  try {
    localStorage.setItem(HEARTBEAT_KEY, String(ms));
  } catch {
    // ignore storage errors in private/test environments
  }
}

/**
 * CS-33: live current mode. The session signal comes from the localhost dev server only
 * (a label, never paths); hosted builds fall back to calendar and time of day.
 * Auto results are computed, not stored; only manual corrections are saved.
 *
 * Only one mounted caller may pass `record` (the header). Two recorders that briefly disagree would
 * each keep correcting the other's log entry, forever.
 */
export function useCurrentMode(now: Date, record = false): { mode: ModeId; source: 'auto' | 'manual' } | null {
  const { sheet, loading, recordAutoMode, syncModeXp } = useSheetStore();
  const caps = useCapabilities();
  const [sessionMode, setSessionMode] = useState<ModeId | null>(null);
  /** False until the first (or post-wake) signal arrives: never log stale or unknown state. */
  const [signalKnown, setSignalKnown] = useState(!(import.meta.env.DEV && caps.modeSignal));
  const lastPollAtRef = useRef<number>(0);

  const pollSignal = useCallback(async (cancelled?: () => boolean) => {
    try {
      const res = await fetch('/__local-mode-signal.json', { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      const body = (await res.json()) as {
        recentSessionMode?: ModeId | null;
        activeModes?: ModeId[];
        inputIdleSecs?: number | null;
      };
      if (!cancelled?.()) {
        setSessionMode(pickSessionMode(body.activeModes ?? [], typeof body.inputIdleSecs === 'number' ? body.inputIdleSecs : null));
        lastPollAtRef.current = Date.now();
      }
    } catch {
      if (!cancelled?.()) setSessionMode(null);
    } finally {
      if (!cancelled?.()) setSignalKnown(true);
    }
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV || !caps.modeSignal) {
      setSignalKnown(true);
      return;
    }
    setSignalKnown(false);
    let cancelled = false;
    const isCancelled = () => cancelled;
    void pollSignal(isCancelled);
    const id = setInterval(() => void pollSignal(isCancelled), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastPollAtRef.current > POLL_MS) {
        if (record) setSignalKnown(false);
        void pollSignal(isCancelled);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [caps.modeSignal, pollSignal, record]);

  const nowMs = now.getTime();
  // If the Mac slept while this tab stayed open, discard stale pre-sleep sessionMode and re-poll first.
  useEffect(() => {
    if (!record || !import.meta.env.DEV || !caps.modeSignal || !signalKnown) return;
    if (lastPollAtRef.current > 0 && Date.now() - lastPollAtRef.current > 2 * POLL_MS) {
      setSignalKnown(false);
      void pollSignal();
    }
  }, [record, signalKnown, nowMs, pollSignal]);

  const calendarNowTitles = sheet.calendarEvents
    .filter((ev) => Date.parse(ev.startIso) <= nowMs && nowMs < Date.parse(ev.endIso))
    .map((ev) => ev.title);
  const modeLog = sheet.modeLog ?? [];
  const lastManual = latestManualEntry(modeLog);

  const result = inferMode({
    now, recentSessionMode: sessionMode, calendarNowTitles, lastManual,
    windDownStart: ownWindDown(sheet.activityMenus)?.startTime,
  });
  const autoMode = result?.source === 'auto' ? result.mode : null;

  const lastLogged = latestModeEntry(modeLog);
  const nothing = result === null;
  const canRecord = record && signalKnown && !loading;

  useEffect(() => {
    if (!record || loading) return;
    const prevHeartbeat = readHeartbeat();
    // If CS was closed or the Mac slept, close any stale daytime auto stretch at the last seen heartbeat
    // rather than letting it run on for 3 hours (Sleep stays open until wake).
    if (prevHeartbeat !== null && nowMs - prevHeartbeat > HEARTBEAT_GAP_MS) {
      if (
        lastLogged &&
        !lastLogged.gap &&
        lastLogged.source === 'auto' &&
        lastLogged.mode !== 'Sleep' &&
        Date.parse(lastLogged.startedAt) <= prevHeartbeat
      ) {
        const closeMs = Math.min(nowMs - 1000, prevHeartbeat + 60_000);
        if (closeMs > Date.parse(lastLogged.startedAt)) {
          recordAutoMode({ mode: lastLogged.mode, startedAt: new Date(closeMs).toISOString(), source: 'auto', gap: true });
          writeHeartbeat(nowMs);
          return;
        }
      }
    }
    if (!canRecord) return;
    writeHeartbeat(nowMs);
    if (autoMode) {
      const needsRefresh =
        lastLogged &&
        !lastLogged.gap &&
        lastLogged.mode === autoMode &&
        lastLogged.source === 'auto' &&
        nowMs - Date.parse(lastLogged.startedAt) >= AUTO_REFRESH_MS;
      if (!lastLogged || lastLogged.gap || lastLogged.mode !== autoMode || lastLogged.source !== 'auto' || needsRefresh) {
        recordAutoMode({ mode: autoMode, startedAt: new Date(nowMs).toISOString(), source: 'auto' });
      }
    } else if (nothing && lastLogged && !lastLogged.gap) {
      recordAutoMode({ mode: lastLogged.mode, startedAt: new Date(nowMs).toISOString(), source: 'auto', gap: true });
    }
  }, [record, loading, canRecord, autoMode, nothing, lastLogged, nowMs, recordAutoMode]);

  // CS-36: top up today's time-in-mode XP once a minute (idempotent; never reduces).
  const minuteKey = Math.floor(nowMs / 60_000);
  const localTodayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  useEffect(() => {
    if (!canRecord) return;
    const dayStartMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    syncModeXp(localTodayIso, dayStartMs, nowMs);
  }, [canRecord, minuteKey, localTodayIso, now, nowMs, syncModeXp]);

  return result;
}
