import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankSheet } from '../domain/blankSheet';
import { createDemoSheet } from '../domain/demoSheet';
import { isExampleSheet } from '../domain/exampleSheet';
import type { CsCapabilities } from '../domain/capabilities';
import { _resetCapabilitiesForTest, getCapabilities, peekCapabilities, setExampleOnScreen } from './capabilities';

const allOn: CsCapabilities = {
  cards: true, journalChat: true, storySources: true, aiUsage: true, wordCounts: true,
  modeSignal: true, pendingOps: true, workoutLog: true, localSheet: true, sensitiveWords: ['made-up'],
};

afterEach(() => {
  _resetCapabilitiesForTest();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('private add-on on the example sheet', () => {
  it('switches every private feature off while Steve is on screen, and back on after', async () => {
    _resetCapabilitiesForTest(allOn);
    setExampleOnScreen(true);
    const { localSheet, sensitiveWords, ...rest } = await getCapabilities();
    // A new capability is private until someone decides otherwise.
    expect(Object.entries(rest).filter(([, on]) => on)).toEqual([]);
    expect(localSheet).toBe(true);
    expect(sensitiveWords).toEqual(['made-up']);
    setExampleOnScreen(false);
    expect(await getCapabilities()).toEqual(allOn);
  });

  it('knows Steve from everyone else', () => {
    expect(isExampleSheet(createDemoSheet('2026-12-23'))).toBe(true);
    expect(isExampleSheet(createBlankSheet())).toBe(false);
    expect(isExampleSheet({ ...createBlankSheet(), name: 'Steve' })).toBe(false);
  });
});

describe('a local server that does not answer at first', () => {
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

  it('is asked again, so one bad moment does not switch its features off until a reload', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValue(answer({ cards: true }));
    vi.stubGlobal('fetch', fetch);
    expect((await getCapabilities()).cards).toBe(false);
    expect(peekCapabilities()).toBeNull();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(peekCapabilities()).toBeNull();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(peekCapabilities()?.cards).toBe(true);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up after a few tries', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetch);
    await getCapabilities();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  describe('with no internet', () => {
    const nothing = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
    const visit = async (online: boolean, hostname: string, reply: () => Response) => {
      _resetCapabilitiesForTest();
      const fetch = vi.fn().mockImplementation(async () => reply());
      vi.stubGlobal('fetch', fetch);
      vi.stubGlobal('navigator', { onLine: online });
      vi.stubGlobal('location', { hostname });
      return { caps: await getCapabilities(), asked: fetch.mock.calls.length };
    };

    it('is asked on this computer unless it last said it had nothing, and never elsewhere', async () => {
      const kept = new Map<string, string>();
      vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
      expect(await visit(false, 'sheet.example', () => answer({ cards: true }))).toMatchObject({ caps: { cards: false }, asked: 0 });
      // Never asked before, as after an update.
      expect((await visit(false, '127.0.0.1', () => answer({ sensitiveWords: ['made-up'] }))).caps.sensitiveWords).toEqual(['made-up']);
      // Words alone are an offer.
      expect((await visit(false, '127.0.0.1', () => answer({ sensitiveWords: ['made-up'] }))).caps.sensitiveWords).toEqual(['made-up']);
      for (const reply of [nothing, () => answer({ sensitiveWords: [] })]) {
        await visit(true, '127.0.0.1', reply);
        expect((await visit(false, '127.0.0.1', reply)).asked).toBe(0);
        await visit(true, '127.0.0.1', () => answer({ cards: true }));
        expect((await visit(false, '127.0.0.1', () => answer({ cards: true }))).caps.cards).toBe(true);
      }
    });
  });

  it('is asked once when it says there is nothing here', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    vi.stubGlobal('fetch', fetch);
    await getCapabilities();
    await getCapabilities();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
