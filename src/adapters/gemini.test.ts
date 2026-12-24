import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankSheet } from '../domain/blankSheet';
import { ByoGeminiAdapter } from './ai';
import { askGemini, buildGeminiBody, checkGeminiKey, describeProblem, nextDailyReset, rankModels, thinkingFor } from './gemini';

afterEach(() => vi.unstubAllGlobals());

describe('Gemini requests', () => {
  it('sends only the words it is given, asks for no logging and stores nothing on the key owner’s project', () => {
    const body = buildGeminiBody('steer', [{ from: 'ai', text: 'Hello' }, { from: 'me', text: 'Hi' }], {});
    expect(Object.keys(body).sort()).toEqual(['contents', 'generationConfig', 'store', 'systemInstruction']);
    expect(body.store).toBe(false);
    expect(body.contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
  });

  const listing = (...names: string[]) => Response.json({ models: names.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
  const answer = () => Response.json({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: '{"reply":"ok"}' }] } }] });
  /** A stand-in Google: lists models, then answers each model as told. */
  const google = (names: string[], reply: (model: string) => Response) => {
    const asked: string[] = [];
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      calls.push(url + String(init.body ?? ''));
      const model = /models\/([^:?]+):/.exec(url)?.[1];
      if (!model) return listing(...names);
      asked.push(model);
      return reply(model);
    });
    return { asked, calls };
  };
  const hi = [{ from: 'me' as const, text: 'Hi' }];

  it('uses a model the key is offered, never one it is not', async () => {
    const g = google(['gemini-2.5-flash-image', 'gemini-3.5-flash-lite', 'gemini-embedding'], answer);
    await expect(askGemini('key-a', 's', hi)).resolves.toEqual({ reply: 'ok' });
    expect(g.asked).toEqual(['gemini-3.5-flash-lite']);
    expect(g.calls.join()).not.toContain('key-a');
  });

  it('moves on when a model is retired, and does not ask for it again', async () => {
    const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], (m) => (m === 'gemini-3.6-flash' ? new Response('', { status: 404 }) : answer()));
    await askGemini('key-b', 's', hi);
    await askGemini('key-b', 's', hi);
    expect(g.asked).toEqual(['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
  });

  it('moves on when one model is used up, and blames the limit rather than the key when all are', async () => {
    const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], (m) => (m === 'gemini-3.6-flash' ? new Response('PerDay', { status: 429 }) : new Response('', { status: 404 })));
    await expect(askGemini('key-c', 's', hi)).rejects.toMatchObject({ problem: 'day' });
    expect(g.asked).toHaveLength(2);
  });

  it('never says it is done for today while another model only needs a minute, and tries past used-up ones', async () => {
    const day = () => new Response('PerDay', { status: 429 });
    google(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], (m) => (m === 'gemini-3.6-flash' ? day() : new Response('PerMinute', { status: 429 })));
    await expect(askGemini('key-m', 's', hi)).rejects.toMatchObject({ problem: 'minute' });
    const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'], (m) => (m === 'gemini-3.1-flash-lite' ? answer() : day()));
    await askGemini('key-n', 's', hi);
    expect(g.asked.at(-1)).toBe('gemini-3.1-flash-lite');
  });

  it('leaves a used-up model alone until the next day, and a busy one for a short while', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-22T20:00:00Z') });
    try {
      let bad: Record<string, () => Response> = { 'gemini-3.6-flash': () => new Response('PerDay', { status: 429 }), 'gemini-3.5-flash-lite': () => new Response('', { status: 503 }) };
      const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'], (m) => bad[m]?.() ?? answer());
      await askGemini('key-f', 's', hi);
      await askGemini('key-f', 's', hi);
      expect(g.asked).toEqual(['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.8-flash']);
      bad = {};
      g.asked.length = 0;
      vi.setSystemTime(new Date('2026-12-22T20:03:00Z'));
      await askGemini('key-f', 's', hi);
      vi.setSystemTime(new Date('2026-12-23T08:01:00Z'));
      await askGemini('key-f', 's', hi);
      expect(g.asked).toEqual(['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('remembers a used-up model over a restart, without the key, until the reset or a new key', async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) });
    vi.useFakeTimers({ now: new Date('2026-12-22T20:00:00Z') });
    try {
      const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], (m) => (m === 'gemini-3.6-flash' ? new Response('PerDay', { status: 429 }) : answer()));
      await askGemini('key-r', 's', hi);
      expect([...saved.values()].join()).not.toContain('key-r');
      const reopen = async () => {
        vi.resetModules();
        g.asked.length = 0;
        return import('./gemini');
      };
      await (await reopen()).askGemini('key-r', 's', hi);
      expect(g.asked).toEqual(['gemini-3.5-flash-lite']);
      vi.setSystemTime(new Date('2026-12-23T08:01:00Z'));
      await (await reopen()).askGemini('key-r', 's', hi);
      expect(g.asked[0]).toBe('gemini-3.6-flash');
      const fresh = await reopen();
      await fresh.checkGeminiKey('key-s');
      await fresh.askGemini('key-s', 's', hi);
      expect(g.asked[0]).toBe('gemini-3.6-flash');
    } finally {
      vi.useRealTimers();
      vi.stubGlobal('localStorage', undefined);
    }
  });

  it('moves on from a model that keeps the player waiting', async () => {
    const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], answer);
    const quick = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.includes('3.6-flash:') ? Promise.reject(new DOMException('slow', 'TimeoutError')) : quick(url, init)));
    await expect(askGemini('key-i', 's', hi)).resolves.toEqual({ reply: 'ok' });
    expect(g.asked).toEqual(['gemini-3.5-flash-lite']);
  });

  it('leaves a model that stays busy alone for longer each time, so nobody waits on it all day', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-23T09:00:00Z') });
    try {
      const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], (m) => (m === 'gemini-3.6-flash' ? new Response('{}', { status: 503 }) : answer()));
      const triedAt: number[] = [];
      for (let minute = 0; minute < 60; minute += 1) {
        g.asked.length = 0;
        await askGemini('key-t', 's', hi);
        if (g.asked.includes('gemini-3.6-flash')) triedAt.push(minute);
        vi.advanceTimersByTime(60_000);
      }
      expect(triedAt).toEqual([0, 2, 6, 14, 30]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up on a Google that never answers in about half a minute, and does not call it offline', async () => {
    const waits: number[] = [];
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      waits.push(ms);
      return AbortSignal.abort(new DOMException('slow', 'TimeoutError'));
    });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => (url.includes(':generateContent') ? Promise.reject(init.signal!.reason) : Promise.resolve(listing('gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-3.7-flash'))));
    try {
      await expect(askGemini('key-k', 's', hi)).rejects.toMatchObject({ problem: 'slow', message: expect.not.stringMatching(/reach|connection/) });
    } finally {
      timeout.mockRestore();
    }
    expect(waits.slice(1).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(36_000);
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(askGemini('key-l', 's', hi)).rejects.toMatchObject({ problem: 'offline' });
  });

  it('tries a Lite model first when asked to be quick', async () => {
    const g = google(['gemini-3.6-flash', 'gemini-3.5-flash-lite'], answer);
    await askGemini('key-j', 's', hi, undefined, true);
    expect(g.asked).toEqual(['gemini-3.5-flash-lite']);
    const none = google(['gemini-3.6-flash'], answer);
    await expect(askGemini('key-u', 's', hi, undefined, 'lite')).rejects.toMatchObject({ problem: 'model' });
    expect(none.asked).toEqual([]);
  });

  it('asks for quick answers, and drops that for a model that turns it down', async () => {
    const g = google(['gemini-3.6-flash'], () => answer());
    const withLevel = () => g.calls.filter((c) => c.includes('"thinkingLevel":"minimal"')).length;
    await askGemini('key-g', 's', hi);
    expect(withLevel()).toBe(1);
    const picky = google(['gemini-3.6-flash'], () => (picky.calls[picky.calls.length - 1].includes('thinkingLevel') ? new Response('Thinking level is not supported', { status: 400 }) : answer()));
    await expect(askGemini('key-h', 's', hi)).resolves.toEqual({ reply: 'ok' });
    await askGemini('key-h', 's', hi);
    expect(picky.asked).toHaveLength(3);
    expect(['gemini-3.8-flash', 'gemini-9.0-flash'].map(thinkingFor)).toEqual(['low', undefined]);
  });

  it('keeps the key and says so when no model fits, with no bare error code', async () => {
    google(['gemini-embedding'], answer);
    await expect(checkGeminiKey('key-d')).rejects.toThrow(/key is fine/);
    for (const status of [400, 401, 403, 404, 418, 429, 500, 503]) expect(describeProblem(status, '').message).not.toMatch(/\b\d{3}\b/);
  });

  it('prefers our order, then newer plain Flash models Google adds later', () => {
    const list = ['gemini-9.0-flash', 'gemini-10.0-flash', 'gemini-9.0-flash-image', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] }));
    expect(rankModels(list)).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-10.0-flash', 'gemini-9.0-flash']);
  });

  it('serves the older sheet-command chat through the same choice', async () => {
    const g = google(['gemini-3.5-flash-lite'], answer);
    await expect(new ByoGeminiAdapter({ apiKey: ' key-e ' }).proposeSheetOperations('hello', createBlankSheet())).resolves.toMatchObject({ reply: 'ok', operations: [] });
    expect(g.asked).toEqual(['gemini-3.5-flash-lite']);
  });

  it('says what went wrong in terms the player can act on', () => {
    expect(describeProblem(400, 'API_KEY_INVALID').problem).toBe('key');
    expect(describeProblem(400, 'User location is not supported').problem).toBe('billing');
    expect(describeProblem(429, 'PerDay').problem).toBe('day');
    expect(describeProblem(429, 'PerMinute').problem).toBe('minute');
  });

  it('resets at midnight Pacific in winter and summer', () => {
    expect(nextDailyReset(new Date('2026-12-22T20:00:30Z')).toISOString()).toBe('2026-12-23T08:00:00.000Z');
    expect(nextDailyReset(new Date('2026-07-01T06:30:00Z')).toISOString()).toBe('2026-07-01T07:00:00.000Z');
  });
});
