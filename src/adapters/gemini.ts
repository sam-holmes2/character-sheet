/**
 * CS-164: one Gemini turn with the player's own key. Each request is complete in itself: it carries only
 * what this device passes in, and asks Google not to log it (`store: false`). Never add stored
 * conversations, uploaded files or caches here: they live in the key owner's project, which may be shared.
 */

/**
 * Current Flash models, in the order a chat should try them: the best answers that come back in a few seconds,
 * with a quick Lite one second for when that is busy (measured 22 Dec 2026). Google retires these and offers new accounts fewer, so this is only an
 * order of preference: `modelsFor` keeps the ones a key can really use. Every Gemini call goes through here.
 */
export const PREFERRED_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-flash-latest'] as const;
export const GEMINI_KEY_PAGE = 'https://aistudio.google.com/apikey';
export const GEMINI_TERMS_PAGE = 'https://ai.google.dev/gemini-api/terms';
const API = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiMessage {
  from: 'me' | 'ai';
  text: string;
}

export type GeminiProblem = 'key' | 'model' | 'billing' | 'minute' | 'day' | 'busy' | 'slow' | 'offline' | 'blocked' | 'garbled' | 'other';

export class GeminiError extends Error {
  constructor(readonly problem: GeminiProblem, message: string) {
    super(message);
  }
}

/** Google resets free daily limits at midnight Pacific time. */
export function nextDailyReset(now: Date = new Date()): Date {
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  const minutesIn = (at: number) => {
    const parts = clock.formatToParts(at);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return part('hour') * 60 + part('minute');
  };
  const guess = Math.floor(now.getTime() / 60_000) * 60_000 + (24 * 60 - minutesIn(now.getTime())) * 60_000;
  // On a day the clocks change, that lands an hour before midnight or an hour after.
  const off = minutesIn(guess);
  return new Date(guess + (off > 12 * 60 ? 24 * 60 - off : -off) * 60_000);
}

export function describeProblem(status: number, body: string, now: Date = new Date()): GeminiError {
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(body) || status === 401 || status === 403) {
    return new GeminiError('key', 'Google did not accept that key. A new key can take a minute to start working. If it still fails, copy the whole key again.');
  }
  if (/billing|location is not supported/i.test(body) && status === 400) {
    return new GeminiError('billing', 'Google says this key needs billing turned on before it works where you are. A paid key will work here.');
  }
  if (status === 404) {
    return new GeminiError('model', 'Your key is fine, but Google is not offering it a chat model I can use. Try again later, or check for an app update.');
  }
  if (status === 429) {
    if (/PerDay/i.test(body)) {
      const at = nextDailyReset(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return new GeminiError('day', `That is all Google allows on this key for today. It should work again after about ${at}.`);
    }
    return new GeminiError('minute', 'Google needs a short break. Try again in a minute or two.');
  }
  if (status >= 500) return new GeminiError('busy', 'Google is busy right now. Try again in a minute.');
  return new GeminiError('other', 'Google could not answer that. Try again in a minute, or put it another way.');
}

/**
 * The least thinking each model accepts, because a chat should answer in seconds and Google's default can take
 * twenty. Undefined leaves a model we have not checked on its own setting.
 */
export function thinkingFor(model: string): 'minimal' | 'low' | undefined {
  if (/^gemini-3\.(6-flash|[15]-flash-lite)$/.test(model)) return 'minimal';
  return model === 'gemini-3.8-flash' ? 'low' : undefined;
}

/** Exactly what leaves the device, apart from the key, which goes in a header. */
export function buildGeminiBody(system: string, messages: readonly GeminiMessage[], schema: unknown, thinking?: string) {
  const contents = messages.map((m) => ({ role: m.from === 'me' ? 'user' : 'model', parts: [{ text: m.text }] }));
  if (contents[0]?.role !== 'user') contents.unshift({ role: 'user', parts: [{ text: '(I opened the chat.)' }] });
  return {
    store: false,
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { responseMimeType: 'application/json', ...(schema ? { responseJsonSchema: schema } : {}), ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}) },
  };
}

interface Answer {
  ok: boolean;
  status: number;
  body: string;
}

/** Reads the whole answer within the time given. Slow and unreachable are different problems, so they say so. */
async function call(url: string, init: RequestInit, patienceMs: number): Promise<Answer> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(patienceMs) });
    return { ok: res.ok, status: res.status, body: await res.text() };
  } catch (err) {
    if ((err as Error).name === 'TimeoutError') throw new GeminiError('slow', 'Google is taking too long to answer. Try again.');
    throw new GeminiError('offline', 'I could not reach Google. Check your connection and try again.');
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
  const res = await call(`${API}?pageSize=1000`, { headers: { 'x-goog-api-key': key } }, 20_000);
  if (!res.ok) throw describeProblem(res.status, res.body);
  const { models = [] } = JSON.parse(res.body) as { models?: ListedModel[] };
  const ranked = rankModels(models);
  if (!ranked.length) throw describeProblem(404, '');
  known.set(key, ranked);
  return ranked;
}

/** Throws in the player's words unless Google accepts the key and offers it a model to chat with. */
export async function checkGeminiKey(key: string): Promise<void> {
  known.delete(key);
  await modelsFor(key);
  // A different key has its own allowance.
  saveUsedUp({});
}

/** Until when to leave a model alone after it was used up or busy, so the next message does not wait for it to fail again. */
const resting = new Map<string, { until: number; problem: GeminiProblem }>();
/** Models that turned the thinking setting down, asked without it from then on. */
const plainOnly = new Set<string>();
const BUSY_REST_MS = 2 * 60_000;
const LONGEST_BUSY_MS = 32 * 60_000;
/** Google can be busy for hours. Each time in a row, a model is left alone twice as long, so people are not kept waiting on it. */
const busyFor = new Map<string, number>();
function busyRest(key: string, model: string): number {
  const id = `${key} ${model}`;
  const ms = Math.min((busyFor.get(id) ?? BUSY_REST_MS / 2) * 2, LONGEST_BUSY_MS);
  busyFor.set(id, ms);
  return ms;
}
/** Past this, a model counts as busy and the next one is asked. */
const PATIENCE_MS = 6_000;
/** A message tries a few models at most, and the last one gets longer, so the whole wait stays near half a minute. */
const TRIES = 3;
const LAST_PATIENCE_MS = 20_000;

/**
 * Models used up for today, kept over a restart so reopening the app does not try them again before Google's reset.
 * Free keys get as few as 20 replies a day from the better models. Names and times only, never the key.
 */
const USED_UP_KEY = 'cs-gemini-used-up-v1';
function usedUp(): Record<string, number> {
  try {
    return (JSON.parse(localStorage.getItem(USED_UP_KEY) ?? '{}') ?? {}) as Record<string, number>;
  } catch {
    return {};
  }
}
function saveUsedUp(next: Record<string, number>): void {
  try {
    localStorage.setItem(USED_UP_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: it is still remembered until the app closes */
  }
}
function rest(key: string, model: string, until: number, problem: GeminiProblem): void {
  resting.set(`${key} ${model}`, { until, problem });
  if (problem === 'day') saveUsedUp({ ...Object.fromEntries(Object.entries(usedUp()).filter(([, t]) => t > Date.now())), [model]: until });
}

function restUntil(problem: GeminiProblem, body: string, now: number, busyMs: () => number): number {
  if (problem === 'day') return nextDailyReset(new Date(now)).getTime();
  const wait = Number(/"retryDelay":\s*"(\d+)/.exec(body)?.[1] ?? 0) * 1000;
  return now + (wait || (problem === 'busy' ? busyMs() : 60_000));
}

/** What the player is told is what clears first: never "that is all for today" while another model only needs a minute. */
const soonness = (e: GeminiError) => (e.problem === 'model' ? 2 : e.problem === 'day' ? 1 : 0);

/** Rested models first. One that is only busy or short of breath is a last resort; one used up for today waits, unless all are. */
function inOrder(key: string, models: readonly string[], now: number): string[] {
  const saved = usedUp();
  const why = (m: string) => {
    const r = resting.get(`${key} ${m}`);
    if (r && r.until > now) return r.problem;
    return saved[m] > now ? 'day' : null;
  };
  const tries = [...models.filter((m) => !why(m)), ...models.filter((m) => why(m) && why(m) !== 'day')];
  return tries.length ? tries : [...models];
}

/**
 * `quick` tries the Lite models first: they answer soonest, and light talk does not need more. 'lite' asks nothing
 * else, for a side question that must not use up the few replies a day the better models give.
 */
export async function askGemini(key: string, system: string, messages: readonly GeminiMessage[], schema?: unknown, quick: boolean | 'lite' = false): Promise<unknown> {
  let failure: GeminiError | undefined;
  const all = await modelsFor(key);
  const lite = (m: string) => m.endsWith('-lite');
  const models = inOrder(key, quick === 'lite' ? all.filter(lite) : quick ? [...all.filter(lite), ...all.filter((m) => !lite(m))] : all, Date.now());
  let tried = 0;
  for (const model of models) {
    if (tried >= TRIES) break;
    tried += 1;
    const last = tried === TRIES || model === models[models.length - 1];
    const ask = (thinking?: string) => call(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(buildGeminiBody(system, messages, schema, thinking)),
    }, last ? LAST_PATIENCE_MS : PATIENCE_MS);
    const thinking = plainOnly.has(model) ? undefined : thinkingFor(model);
    let res: Answer;
    try {
      res = await ask(thinking);
      if (res.status === 400 && thinking && describeProblem(400, res.body).problem === 'other') {
        res = await ask();
        if (res.ok) plainOnly.add(model);
      }
    } catch (err) {
      if (!(err instanceof GeminiError) || err.problem !== 'slow') throw err;
      rest(key, model, Date.now() + busyRest(key, model), 'busy');
      if (!failure || soonness(err) < soonness(failure)) failure = err;
      continue;
    }
    if (!res.ok) {
      const next = describeProblem(res.status, res.body);
      if (res.status === 404) known.set(key, (known.get(key) ?? []).filter((m) => m !== model));
      else if (res.status !== 429 && res.status < 500) throw next;
      else rest(key, model, restUntil(next.problem, res.body, Date.now(), () => busyRest(key, model)), next.problem);
      // Google says a model is used up at once, so that costs no wait and does not count as a try.
      if (next.problem === 'day') tried -= 1;
      if (!failure || soonness(next) < soonness(failure)) failure = next;
      continue;
    }
    resting.delete(`${key} ${model}`);
    busyFor.delete(`${key} ${model}`);
    const payload = JSON.parse(res.body) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
    const text = (payload.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
    if (!text) throw new GeminiError('blocked', 'Google did not give me an answer to that. You could put it another way.');
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new GeminiError('garbled', 'Google’s answer came back broken. Try again.');
    }
  }
  throw failure ?? new GeminiError('model', 'Google has no quick model for this key.');
}
