/**
 * The maker's private feedback page (CS-528): a small Cloudflare Worker with one table.
 * The app may only leave a note. Reading needs a key: one for the maker, who can also delete, and one for the maker's
 * assistant, which can only read, since a stranger's note may try to give it orders.
 * It keeps the words, the contact and picture if given, and the day. Never an internet address, device or time.
 */
interface Statement {
  bind(...values: unknown[]): Statement;
  run(): Promise<unknown>;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
}
export interface Env {
  DB: { prepare(sql: string): Statement };
  /** Cloudflare's own counter, by sender, forgotten after a minute. */
  LIMIT: { limit(by: { key: string }): Promise<{ success: boolean }> };
  MAKER_KEY: string;
  ASSISTANT_KEY: string;
}
interface Note { id: string; day: string; words: string; contact: string; picture: string | null }
/** In a list a picture is only mentioned, and fetched by itself. */
type Listed = Omit<Note, 'picture'> & { picture: number };

/** Run once when the page is first set up. The size comes before the picture, so adding sizes up reads no pictures. */
export const SCHEMA = `CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, day TEXT NOT NULL, words TEXT NOT NULL, contact TEXT NOT NULL, size INTEGER NOT NULL, picture TEXT);
CREATE INDEX IF NOT EXISTS notes_day ON notes (day);`;

/** The website, and the phone app's own address. */
const FROM = ['https://character-sheet.samuelsmanuals.com', 'https://localhost'];
export const MOST_A_DAY = 100;
/** Characters kept in all, well inside the free table's 500 MB. When it is full, the maker deletes some. */
export const MOST_KEPT = 300_000_000;
export const A_PAGE = 20;
export const MOST_WORDS = 4000;
export const MOST_CONTACT = 200;
export const MOST_PICTURE = 1_400_000;
const PICTURE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

const SAFE = {
  'cache-control': 'no-store', 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex',
  'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const say = (status: number, body: string, more: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...SAFE, ...more } });

async function same(a: string, b: string): Promise<boolean> {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]!), 0) === 0;
}

/** Whose key this is. A browser asks for a name and password: any name, with the key as the password. */
async function whose(request: Request, env: Env): Promise<'maker' | 'assistant' | null> {
  const basic = /^Basic ([A-Za-z0-9+/=]+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!basic) return null;
  let given = '';
  try { given = atob(basic).replace(/^[^:]*:/, ''); } catch { return null; }
  // An unset or short key opens nothing.
  const fits = async (key: unknown) => typeof key === 'string' && key.length >= 24 && same(key, given);
  const [maker, assistant] = await Promise.all([fits(env.MAKER_KEY), fits(env.ASSISTANT_KEY)]);
  return maker ? 'maker' : assistant ? 'assistant' : null;
}

function readNote(raw: unknown): Omit<Note, 'id' | 'day'> | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { words, contact = '', picture = null } = raw as Record<string, unknown>;
  if (typeof words !== 'string' || !words.trim() || words.length > MOST_WORDS) return null;
  if (typeof contact !== 'string' || contact.length > MOST_CONTACT) return null;
  if (picture !== null && (typeof picture !== 'string' || picture.length > MOST_PICTURE || !PICTURE.test(picture))) return null;
  return { words: words.trim(), contact: contact.trim(), picture };
}

async function leaveNote(request: Request, env: Env, origin: string): Promise<Response> {
  const cors = { 'access-control-allow-origin': origin, vary: 'Origin' };
  if (Number(request.headers.get('content-length') ?? 0) > MOST_PICTURE + 20_000) return say(413, 'Too big', cors);
  const { success } = await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  if (!success) return say(429, 'Too many', cors);
  const note = readNote(await request.json().catch(() => null));
  if (!note) return say(400, 'Not a note', cors);
  const day = new Date().toISOString().slice(0, 10);
  const today = await env.DB.prepare('SELECT count(*) AS n FROM notes WHERE day = ?').bind(day).first<{ n: number }>();
  if ((today?.n ?? 0) >= MOST_A_DAY) return say(429, 'Full for today', cors);
  const size = note.words.length + note.contact.length + (note.picture?.length ?? 0);
  const kept = await env.DB.prepare('SELECT coalesce(sum(size), 0) AS n FROM notes').bind().first<{ n: number }>();
  if ((kept?.n ?? 0) + size > MOST_KEPT) return say(507, 'Full', cors);
  await env.DB.prepare('INSERT INTO notes (id, day, words, contact, picture, size) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), day, note.words, note.contact, note.picture, size).run();
  return say(201, 'Saved', cors);
}

const plain = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (notes: readonly Listed[], total: number, at: number, mayDelete: boolean) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Feedback</title>
<style>body{font:1rem/1.5 system-ui;max-width:42rem;margin:auto;padding:1rem;color-scheme:light dark}article{border-top:1px solid;padding:1rem 0}p{white-space:pre-wrap;overflow-wrap:anywhere}img{max-width:100%}button{font:inherit;min-height:44px;padding:0 1rem}</style>
<h1>Feedback (${total})</h1>${notes.map((n) => `<article><strong>${plain(n.day)}</strong><p>${plain(n.words)}</p>${n.contact ? `<p>Reach them: ${plain(n.contact)}</p>` : ''}${n.picture ? `<img loading="lazy" alt="Their screenshot" src="/picture/${plain(n.id)}">` : ''}${mayDelete ? `<form method="post" action="/delete"><input type="hidden" name="id" value="${plain(n.id)}"><button>Delete for good</button></form>` : ''}</article>`).join('') || `<p>${total ? 'Nothing on this page.' : 'Nothing yet.'}</p>`}<p>${at > 1 ? `<a href="/?page=${at - 1}">Newer</a> ` : ''}${at * A_PAGE < total ? `<a href="/?page=${at + 1}">Older</a>` : ''}</p></html>`;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('origin') ?? '';
    if (url.pathname === '/note') {
      if (!FROM.includes(origin)) return say(403, 'Not from the app');
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', vary: 'Origin' } });
      return request.method === 'POST' ? leaveNote(request, env, origin) : say(405, 'No');
    }
    const reader = await whose(request, env);
    if (!reader) return say(401, 'Private', { 'www-authenticate': 'Basic realm="Feedback", charset="UTF-8"' });
    if (request.method === 'POST' && url.pathname === '/delete') {
      if (reader !== 'maker') return say(403, 'Only the maker can delete');
      // The browser sends the key by itself, so only a press on this very page counts.
      if (origin !== url.origin) return say(403, 'Not from this page');
      const id = (await request.formData()).get('id');
      if (typeof id !== 'string') return say(400, 'Which one?');
      await env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
      return say(303, 'Deleted', { location: '/' });
    }
    if (request.method !== 'GET') return say(404, 'Nothing here');
    if (url.pathname.startsWith('/picture/')) {
      const row = await env.DB.prepare('SELECT picture FROM notes WHERE id = ?').bind(url.pathname.slice('/picture/'.length)).first<{ picture: string | null }>();
      if (!row?.picture) return say(404, 'Nothing here');
      const bytes = Uint8Array.from(atob(row.picture.slice(row.picture.indexOf(',') + 1)), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { ...SAFE, 'content-type': 'image/jpeg' } });
    }
    if (!['/', '/notes.json'].includes(url.pathname)) return say(404, 'Nothing here');
    const at = Math.min(100_000, Math.max(1, Math.trunc(Number(url.searchParams.get('page'))) || 1));
    const total = (await env.DB.prepare('SELECT count(*) AS n FROM notes').bind().first<{ n: number }>())?.n ?? 0;
    const { results } = await env.DB.prepare('SELECT id, day, words, contact, picture IS NOT NULL AS picture FROM notes ORDER BY day DESC, rowid DESC LIMIT ? OFFSET ?')
      .bind(A_PAGE, (at - 1) * A_PAGE).all<Listed>();
    return url.pathname === '/'
      ? say(200, page(results, total, at, reader === 'maker'), { 'content-type': 'text/html; charset=utf-8' })
      : say(200, JSON.stringify({ total, page: at, notes: results }), { 'content-type': 'application/json' });
  },
};
