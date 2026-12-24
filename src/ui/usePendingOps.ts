import { useEffect, useRef } from 'react';
import { collectUnapplied, type PendingOp, type ReplayBatch } from '../domain/pendingOps';
import { isExampleSheet } from '../domain/exampleSheet';
import { useSheetStore } from '../state/useSheetStore';
import { useCapabilities } from './capabilities';

const POLL_MS = 30_000;
const APPLIED_KEY = 'cs-pending-ops-applied';
const REPLAYS_KEY = 'cs-replays-applied';

function appliedIds(key = APPLIED_KEY): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Applies chat backfills queued by the local plugin exactly once, as one Undo step. */
export function usePendingOps() {
  const { applyOperations, getLatestSheet, loading } = useSheetStore();
  const caps = useCapabilities();
  const apply = useRef(applyOperations);
  apply.current = applyOperations;
  useEffect(() => {
    if (!import.meta.env.DEV || loading || !caps.pendingOps) return; // before the op log opens, ops would not be logged for sync
    let cancelled = false;
    const poll = async () => {
      try {
        const { ops = [], replays = [] } = (await (await fetch('/__pending-ops', { cache: 'no-store', signal: AbortSignal.timeout(20_000) })).json()) as {
          ops?: PendingOp[];
          replays?: ReplayBatch[];
        };
        if (cancelled || isExampleSheet(getLatestSheet())) return; // the queue is the owner's, never Steve's
        const doneReplays = appliedIds(REPLAYS_KEY);
        const seen = appliedIds();
        const next = collectUnapplied(replays, ops, doneReplays, seen);
        if (!next.ops.length) return;
        apply.current(next.ops);
        next.replayIds.forEach((id) => doneReplays.add(id));
        localStorage.setItem(REPLAYS_KEY, JSON.stringify([...doneReplays]));
        next.opIds.forEach((id) => seen.add(id));
        localStorage.setItem(APPLIED_KEY, JSON.stringify([...seen].slice(-500)));
        // No ack: the queue is shared by every browser that opens CS (each keeps its own
        // sheet until CS-12 sync), so each applies each op once by id and the file stays.
      } catch {
        // queue unavailable; try again next poll
      }
    };
    void poll();
    const id = setInterval(() => void poll(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [caps.pendingOps, getLatestSheet, loading]);
}
