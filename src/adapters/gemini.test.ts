import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankSheet } from '../domain/blankSheet';
import { ByoGeminiAdapter } from './ai';
import { askGemini, buildGeminiBody, checkGeminiKey, describeProblem, nextDailyReset, rankModels } from './gemini';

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
    const g = google(['gemini-3.8-flash', 'gemini-3.5-flash-lite'], (m) => (m === 'gemini-3.8-flash' ? new Response('', { status: 404 }) : answer()));
    await askGemini('key-b', 's', hi);
    await askGemini('key-b', 's', hi);
    expect(g.asked).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
  });

  it('moves on when one model is used up, and blames the limit rather than the key when all are', async () => {
    const g = google(['gemini-3.8-flash', 'gemini-3.5-flash-lite'], (m) => (m === 'gemini-3.8-flash' ? new Response('PerDay', { status: 429 }) : new Response('', { status: 404 })));
    await expect(askGemini('key-c', 's', hi)).rejects.toMatchObject({ problem: 'day' });
    expect(g.asked).toHaveLength(2);
  });

  it('keeps the key and says so when no model fits, with no bare error code', async () => {
    google(['gemini-embedding'], answer);
    await expect(checkGeminiKey('key-d')).rejects.toThrow(/key is fine and still saved/);
    for (const status of [400, 401, 403, 404, 418, 429, 500, 503]) expect(describeProblem(status, '').message).not.toMatch(/\b\d{3}\b/);
  });

  it('prefers our order, then newer plain Flash models Google adds later', () => {
    const list = ['gemini-9.0-flash', 'gemini-10.0-flash', 'gemini-9.0-flash-image', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] }));
    expect(rankModels(list)).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-10.0-flash', 'gemini-9.0-flash']);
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
