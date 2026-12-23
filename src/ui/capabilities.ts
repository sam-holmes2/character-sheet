import { useEffect, useState } from 'react';
import { DEFAULT_CAPABILITIES, type CsCapabilities } from '../domain/capabilities';
import { isNativeApp } from '../platform';

let cached: CsCapabilities | null = null;
let inflight: Promise<CsCapabilities> | null = null;

/** Probes `/__capabilities` once per page load; returns all-false on static web/Capacitor builds. */
export async function getCapabilities(): Promise<CsCapabilities> {
  if (cached) return cached;
  if (isNativeApp() || typeof fetch !== 'function' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    cached = DEFAULT_CAPABILITIES;
    return cached;
  }
  if (!inflight) {
    inflight = (async () => {
      try {
        const res = await fetch('/__capabilities', { cache: 'no-store' });
        const ct = res.headers.get('content-type') ?? '';
        if (!res.ok || !ct.includes('application/json')) {
          cached = DEFAULT_CAPABILITIES;
          return cached;
        }
        const data = (await res.json()) as Partial<CsCapabilities>;
        cached = {
          cards: data.cards === true,
          journalChat: data.journalChat === true,
          storySources: data.storySources === true,
          aiUsage: data.aiUsage === true,
          wordCounts: data.wordCounts === true,
          modeSignal: data.modeSignal === true,
          pendingOps: data.pendingOps === true,
          workoutLog: data.workoutLog === true,
          localSheet: data.localSheet === true,
          sensitiveWords: Array.isArray(data.sensitiveWords)
            ? data.sensitiveWords.filter((w): w is string => typeof w === 'string' && w.length > 0)
            : undefined,
          handoffApp: typeof data.handoffApp === 'string' && data.handoffApp ? data.handoffApp : undefined,
        };
        return cached;
      } catch {
        cached = DEFAULT_CAPABILITIES;
        return cached;
      } finally {
        inflight = null;
      }
    })();
  }
  return inflight;
}

export function peekCapabilities(): CsCapabilities | null {
  return cached;
}

/** Test-only cache reset. */
export function _resetCapabilitiesForTest(next: CsCapabilities | null = null): void {
  cached = next;
  inflight = null;
}

export function useCapabilities(): CsCapabilities {
  const [caps, setCaps] = useState<CsCapabilities>(() => cached ?? DEFAULT_CAPABILITIES);
  useEffect(() => {
    let live = true;
    void getCapabilities().then((next) => {
      if (live) setCaps(next);
    });
    return () => {
      live = false;
    };
  }, []);
  return caps;
}
