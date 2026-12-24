import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LocalDevWordCountAdapter,
  buildRecentDateRange,
  peekCachedDailyWordCounts,
} from './wordCount';

describe('LocalDevWordCountAdapter client cache and inflight dedup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
  });

  afterEach(() => {
    vi.advanceTimersByTime(31_000);
    // Trigger expiry cleanup of any cached entry from this test
    peekCachedDailyWordCounts(['2026-12-19']);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('deduplicates concurrent inflight fetches for the same day count', async () => {
    const range7 = buildRecentDateRange('2026-12-19', 7);
    let resolveFetch!: (value: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const adapterA = new LocalDevWordCountAdapter();
    const adapterB = new LocalDevWordCountAdapter();
    const p1 = adapterA.fetchDailyWordCounts(range7);
    const p2 = adapterB.fetchDailyWordCounts(range7);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/__local-word-counts.json?days=7', expect.objectContaining({ signal: expect.any(AbortSignal) }));

    resolveFetch(
      new Response(
        JSON.stringify({
          days: [{ date: '2026-12-19', total: 42, byHarness: { codex: 42 } }],
        }),
        { status: 200 },
      ),
    );

    const [res1, res2] = await Promise.all([p1, p2]);
    expect(res1[6]).toEqual({ date: '2026-12-19', total: 42, byHarness: { codex: 42 } });
    expect(res2[6]).toEqual({ date: '2026-12-19', total: 42, byHarness: { codex: 42 } });
  });

  it('serves cached and narrower ranges within TTL, then refetches after expiry', async () => {
    const range30 = buildRecentDateRange('2026-12-19', 30);
    const range7 = buildRecentDateRange('2026-12-19', 7);
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          days: [{ date: '2026-12-19', total: 100, byHarness: { claude: 100 } }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new LocalDevWordCountAdapter();
    expect(peekCachedDailyWordCounts(range30)).toBeNull();

    const first = await adapter.fetchDailyWordCounts(range30);
    expect(first[29]?.total).toBe(100);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Narrower range hits wider cache synchronously and via adapter without extra fetch
    const peeked7 = peekCachedDailyWordCounts(range7);
    expect(peeked7).toHaveLength(7);
    expect(peeked7?.[6]?.total).toBe(100);

    const cached7 = await adapter.fetchDailyWordCounts(range7);
    expect(cached7[6]?.total).toBe(100);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After 30s TTL expires, cache misses and adapter refetches
    vi.advanceTimersByTime(30_000);
    expect(peekCachedDailyWordCounts(range7)).toBeNull();
    await adapter.fetchDailyWordCounts(range7);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
