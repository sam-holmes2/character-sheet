/**
 * CS-164: one Gemini turn with the player's own key. Each request is complete in itself: it carries only
 * what this device passes in, and asks Google not to log it (`store: false`). Never add stored
 * conversations, uploaded files or caches here: they live in the key owner's project, which may be shared.
 */

/**
 * Current Flash models, best first. Google retires these and offers new accounts fewer, so this is only an
 * order of preference: `modelsFor` keeps the ones a key can really use. Every Gemini call goes through here.
 */
export const PREFERRED_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-latest'] as const;
export const GEMINI_KEY_PAGE = 'https://aistudio.google.com/apikey';
export const GEMINI_TERMS_PAGE = 'https://ai.google.dev/gemini-api/terms';
const API = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiMessage {
  from: 'me' | 'ai';
  text: string;
}

export type GeminiProblem = 'key' | 'model' | 'billing' | 'minute' | 'day' | 'busy' | 'offline' | 'blocked' | 'garbled' | 'other';

export class GeminiError extends Error {
  constructor(readonly problem: GeminiProblem, message: string) {
    super(message);
  }
}

/** Google resets free daily limits at midnight Pacific time. */
export function nextDailyReset(now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const minutesLeft = 24 * 60 - (part('hour') * 60 + part('minute'));
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000 + minutesLeft * 60_000);
}

export function describeProblem(status: number, body: string, now: Date = new Date()): GeminiError {
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(body) || status === 401 || status === 403) {
    return new GeminiError('key', 'Google did not accept that key. A new key can take a minute to start working. If it still fails, copy the whole key again.');
  }
  if (/billing|location is not supported/i.test(body) && status === 400) {
    return new GeminiError('billing', 'Google says this key needs billing turned on before it works where you are. A paid key will work here.');
  }
  if (status === 404) {
    return new GeminiError('model', 'Your key is fine and still saved, but Google is not offering it a chat model I can use. Try again later, or check for an app update.');
  }
  if (status === 429) {
    if (/PerDay/i.test(body)) {
      const at = nextDailyReset(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return new GeminiError('day', `That is all Google allows on this key for today. Your place is saved. It should work again after about ${at}.`);
    }
    return new GeminiError('minute', 'Google needs a short break. Your place is saved. Try again in a minute or two.');
  }
  if (status >= 500) return new GeminiError('busy', 'Google is busy right now. Your place is saved. Try again in a minute.');
  return new GeminiError('other', 'Google could not answer that. Your place and your key are saved. Try again in a minute, or put it another way.');
}

/** Exactly what leaves the device, apart from the key, which goes in a header. */
export function buildGeminiBody(system: string, messages: readonly GeminiMessage[], schema: unknown) {
  const contents = messages.map((m) => ({ role: m.from === 'me' ? 'user' : 'model', parts: [{ text: m.text }] }));
  if (contents[0]?.role !== 'user') contents.unshift({ role: 'user', parts: [{ text: '(I opened the chat.)' }] });
  return {
    store: false,
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { responseMimeType: 'application/json', ...(schema ? { responseJsonSchema: schema } : {}) },
  };
}

async function call(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new GeminiError('offline', 'I could not reach Google. Your place is saved. Check your connection and try again.');
  }
}

interface ListedModel {
  name?: string;
  supportedGenerationMethods?: string[];
}

/** The chat models a key can use: known ones in our order, then any newer Flash model Google lists. */
export function rankModels(listed: readonly ListedModel[]): string[] {
  const usable = listed
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => (m.name ?? '').replace(/^models\//, ''));
  const newer = usable
    .filter((n) => /^gemini-[\d.]+-flash(-lite)?$/.test(n) && !(PREFERRED_MODELS as readonly string[]).includes(n))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return [...PREFERRED_MODELS.filter((n) => usable.includes(n)), ...newer];
}

/** Kept until the app restarts, so a chat asks Google for the list once. Never stored with the key. */
const known = new Map<string, string[]>();

/** Asks Google what this key can use. That costs none of the chat allowance. */
async function modelsFor(key: string): Promise<string[]> {
  const cached = known.get(key);
  if (cached?.length) return cached;
  const res = await call(`${API}?pageSize=1000`, { headers: { 'x-goog-api-key': key } });
  if (!res.ok) throw describeProblem(res.status, await res.text());
  const { models = [] } = (await res.json()) as { models?: ListedModel[] };
  const ranked = rankModels(models);
  if (!ranked.length) throw describeProblem(404, '');
  known.set(key, ranked);
  return ranked;
}

/** Throws in the player's words unless Google accepts the key and offers it a model to chat with. */
export async function checkGeminiKey(key: string): Promise<void> {
  known.delete(key);
  await modelsFor(key);
}

export async function askGemini(key: string, system: string, messages: readonly GeminiMessage[], schema?: unknown): Promise<unknown> {
  const body = JSON.stringify(buildGeminiBody(system, messages, schema));
  let failure: GeminiError | undefined;
  for (const model of [...(await modelsFor(key))]) {
    const res = await call(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body,
    });
    if (!res.ok) {
      const next = describeProblem(res.status, await res.text());
      if (res.status === 404) known.set(key, (known.get(key) ?? []).filter((m) => m !== model));
      else if (res.status !== 429 && res.status < 500) throw next;
      // A limit or a busy spell tells the player more than a retired model does.
      if (!failure || failure.problem === 'model') failure = next;
      continue;
    }
    const payload = (await res.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
    const text = (payload.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
    if (!text) throw new GeminiError('blocked', 'Google did not give me an answer to that. Your message is saved. You could put it another way.');
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new GeminiError('garbled', 'Google’s answer came back broken. Your place is saved. Try again.');
    }
  }
  throw failure!;
}
