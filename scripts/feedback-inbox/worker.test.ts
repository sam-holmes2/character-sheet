import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { MOST_PICTURE as MOST_FROM_APP } from '../../src/adapters/cleanPicture';
import worker, { A_PAGE, MOST_A_DAY, MOST_KEPT, MOST_PICTURE, MOST_WORDS, SCHEMA, type Env } from './worker';

const HOME = 'https://feedback.example';
const APP = 'https://character-sheet.samuelsmanuals.com';
const MAKER = 'm'.repeat(32);
const ASSISTANT = 'a'.repeat(32);
let env: Env;
let seen: string[];
let db: DatabaseSync;

/** A real SQLite table behind the few calls the Worker makes. */
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  seen = [];
  const prepare = (sql: string) => {
    let values: never[] = [];
    const s = {
      bind: (...v: unknown[]) => { values = v as never[]; return s; },
      run: async () => db.prepare(sql).run(...values),
      all: async <T>() => ({ results: db.prepare(sql).all(...values) as T[] }),
      first: async <T>() => (db.prepare(sql).get(...values) ?? null) as T | null,
    };
    return s;
  };
  env = { DB: { prepare }, LIMIT: { limit: async ({ key }) => { seen.push(key); return { success: true }; } }, MAKER_KEY: MAKER, ASSISTANT_KEY: ASSISTANT };
});

const leave = (note: unknown, origin = APP) => worker.fetch(new Request(`${HOME}/note`, { method: 'POST', headers: { origin, 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(note) }), env);
const auth = (key: string) => ({ authorization: `Basic ${btoa(`me:${key}`)}` });
const open = (path = '/', key = MAKER) => worker.fetch(new Request(HOME + path, { headers: auth(key) }), env);

const notes = async (path = '/notes.json') => JSON.parse(await (await open(path)).text()).notes;
const PHOTO = 'data:image/jpeg;base64,/9j/AAAA';

describe('the private feedback page', () => {
  it('opens for the two keys and nobody else', async () => {
    await leave({ words: 'I like the Quests' });
    for (const key of [MAKER, ASSISTANT]) expect(await (await open('/', key)).text()).toContain('I like the Quests');
    for (const key of ['', 'x'.repeat(32), MAKER.slice(1)]) expect((await open('/', key)).status).toBe(401);
    expect((await worker.fetch(new Request(HOME), env)).status).toBe(401);
    env.MAKER_KEY = '';
    env.ASSISTANT_KEY = undefined as unknown as string;
    for (const key of ['', 'undefined']) expect((await open('/notes.json', key)).status).toBe(401);
  });

  it('keeps only what was sent and the day, never where it came from', async () => {
    await leave({ words: ' hello ', contact: 'robin@example.com', picture: PHOTO, device: 'secret phone' });
    const [note] = await notes();
    expect(note).toEqual({ id: expect.any(String), day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), words: 'hello', contact: 'robin@example.com', picture: 1 });
    const picture = await open(`/picture/${note.id}`, ASSISTANT);
    expect(picture.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await picture.arrayBuffer()).toString('base64')).toBe('/9j/AAAA');
    expect((await open(`/picture/${note.id}`, 'x'.repeat(32))).status).toBe(401);
    expect(seen).toEqual(['203.0.113.9']);
    expect(JSON.stringify(db.prepare('SELECT * FROM notes').all())).not.toMatch(/203\.0|secret phone/);
  });

  it('turns away anything that is not a note from the app', async () => {
    for (const bad of [null, {}, { words: '  ' }, { words: 'a'.repeat(MOST_WORDS + 1) }, { words: 'a', contact: 5 }, { words: 'a', picture: 'data:image/svg+xml;base64,AAAA' }, { words: 'a', picture: 'https://example.com/x.jpg' }]) {
      expect((await leave(bad)).status).toBe(400);
    }
    expect((await leave({ words: 'hi' }, 'https://example.com')).status).toBe(403);
    env.LIMIT.limit = async () => ({ success: false });
    expect((await leave({ words: 'hi' })).status).toBe(429);
    expect(await notes()).toEqual([]);
  });

  it('stops for the day when it is full', async () => {
    for (let i = 0; i < MOST_A_DAY; i++) expect((await leave({ words: `note ${i}` })).status).toBe(201);
    expect((await leave({ words: 'one more' })).status).toBe(429);
  });

  it('shows a page at a time, and mentions pictures without sending them all', async () => {
    const words = async (path?: string) => (await notes(path)).map((n: { words: string }) => n.words);
    for (let i = 0; i <= A_PAGE; i++) await leave({ words: `note ${i}`, picture: PHOTO });
    expect(await words()).toEqual(Array.from({ length: A_PAGE }, (_, i) => `note ${A_PAGE - i}`));
    expect(await words('/notes.json?page=2')).toEqual(['note 0']);
    expect(await (await open('/notes.json')).text()).not.toContain('/9j/');
    const html = await (await open()).text();
    expect(html).toContain(`Feedback (${A_PAGE + 1})`);
    expect(html).toContain('/?page=2');
    expect(html).not.toContain('/9j/');
    for (const odd of ['0', '-3', 'x', '1e99']) expect((await open(`/?page=${odd}`)).status).toBe(200);
  });

  it('stops when it is holding as much as it can, until some are deleted', async () => {
    await leave({ words: 'first' });
    db.prepare('UPDATE notes SET size = ?').run(MOST_KEPT);
    expect((await leave({ words: 'one more' })).status).toBe(507);
    db.exec('DELETE FROM notes');
    expect((await leave({ words: 'one more' })).status).toBe(201);
  });

  it('takes the largest picture the app will send', () => expect(MOST_FROM_APP).toBe(MOST_PICTURE));

  it('shows a nasty note as plain words', async () => {
    await leave({ words: '<script>alert(1)</script>', contact: '"><img src=x onerror=alert(1)>' });
    const res = await open();
    const html = await res.text();
    expect(html).not.toMatch(/<script|<img src=x/);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('deletes for good, only from its own page and with a key', async () => {
    await leave({ words: 'gone soon' });
    const [{ id }] = await notes();
    const press = (headers: Record<string, string>) => worker.fetch(new Request(`${HOME}/delete`, { method: 'POST', headers, body: new URLSearchParams({ id }) }), env);
    expect((await press({ origin: HOME })).status).toBe(401);
    expect((await press({ ...auth(ASSISTANT), origin: HOME })).status).toBe(403);
    expect(await (await open('/', ASSISTANT)).text()).not.toContain('Delete for good');
    expect((await press({ ...auth(MAKER), origin: 'https://example.com' })).status).toBe(403);
    expect(await notes()).toHaveLength(1);
    expect((await press({ ...auth(MAKER), origin: HOME })).status).toBe(303);
    expect(await notes()).toEqual([]);
  });
});
