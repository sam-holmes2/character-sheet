import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { DEFAULT_CAPABILITIES, type CsCapabilities } from '../domain/capabilities';
import { isNativeApp } from '../platform';

let cached: CsCapabilities | null = null;
let inflight: Promise<CsCapabilities> | null = null;

/** No answer is not the same as "nothing here", so it is asked again: after these waits, and when the connection returns. */
const RETRY_MS = [5_000, 15_000, 60_000];
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** While the fictional example is on screen, private add-on features are off, so its sheet never shows or stores the owner's data. */
let exampleOnScreen = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

function remember(next: CsCapabilities): CsCapabilities {
  cached = next;
  clearTimeout(retryTimer);
  if (typeof window !== 'undefined') window.removeEventListener('online', askAgain);
  listeners.forEach((fn) => fn());
  return next;
}

function askAgain(): void {
  void probeCapabilities();
}

function askLater(): CsCapabilities {
  clearTimeout(retryTimer);
  const wait = RETRY_MS[retries++];
  if (wait) retryTimer = setTimeout(askAgain, wait);
  if (typeof window !== 'undefined') window.addEventListener('online', askAgain);
  return DEFAULT_CAPABILITIES;
}

/** '0' once the server at this address has said it has nothing. About this device only, so not a name a backup carries (see readPrefs). */
const OWN_SERVER_KEY = 'own-server';

/** Never asked counts as yes, so nobody loses their private words by updating while offline. */
function mayOffer(): boolean {
  try {
    return localStorage.getItem(OWN_SERVER_KEY) !== '0';
  } catch {
    return true;
  }
}

function noteOffer(caps: CsCapabilities): void {
  const offers = Object.values(caps).some((v) => (typeof v === 'boolean' ? v : Boolean(v?.length)));
  try {
    localStorage.setItem(OWN_SERVER_KEY, offers ? '1' : '0');
  } catch {
    /* Storage is blocked: it is always asked. */
  }
}

/** A server on this computer answers with or without the internet. */
const cutOff = () => typeof navigator !== 'undefined' && navigator.onLine === false
  && !(typeof location !== 'undefined' && ['127.0.0.1', 'localhost'].includes(location.hostname) && mayOffer());

export function setExampleOnScreen(on: boolean): void {
  if (on === exampleOnScreen) return;
  exampleOnScreen = on;
  listeners.forEach((fn) => fn());
}

/** `localSheet` stays, since it is the way back to the owner's sheet; `sensitiveWords` only hides things. */
export function capabilitiesFor(caps: CsCapabilities, example: boolean): CsCapabilities {
  return example ? { ...DEFAULT_CAPABILITIES, localSheet: caps.localSheet, sensitiveWords: caps.sensitiveWords } : caps;
}

export async function getCapabilities(): Promise<CsCapabilities> {
  return capabilitiesFor(await probeCapabilities(), exampleOnScreen);
}

/** Probes `/__capabilities` until it gets one answer per page load; returns all-false on static web/Capacitor builds. */
async function probeCapabilities(): Promise<CsCapabilities> {
  if (cached) return cached;
  if (isNativeApp() || typeof fetch !== 'function') return remember(DEFAULT_CAPABILITIES);
  if (cutOff()) return askLater();
  if (!inflight) {
    inflight = (async () => {
      try {
        const res = await fetch('/__capabilities', { cache: 'no-store', signal: AbortSignal.timeout(5_000) });
        if (res.status >= 500) return askLater();
        const ct = res.headers.get('content-type') ?? '';
        if (!res.ok || !ct.includes('application/json')) {
          noteOffer(DEFAULT_CAPABILITIES);
          return remember(DEFAULT_CAPABILITIES);
        }
        const data = (await res.json()) as Partial<CsCapabilities>;
        const caps: CsCapabilities = {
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
        noteOffer(caps);
        return remember(caps);
      } catch {
        return askLater();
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
  retries = 0;
  clearTimeout(retryTimer);
  exampleOnScreen = false;
}

export function useCapabilities(): CsCapabilities {
  const caps = useSyncExternalStore(subscribe, () => cached ?? DEFAULT_CAPABILITIES);
  useEffect(() => void probeCapabilities(), []);
  const example = useSyncExternalStore(subscribe, () => exampleOnScreen);
  return useMemo(() => capabilitiesFor(caps, example), [caps, example]);
}
