import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { cardTitles, checkInputs, pruneUnreferencedStock, screenInputs, verifyAndroid } from './core-build';

let root: string;
function write(name: string, text: string) {
  mkdirSync(join(root, name, '..'), { recursive: true });
  writeFileSync(join(root, name), text);
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'build-inputs-'));
  write('src/main.ts', 'export const ok = true');
  write('index.html', '<main></main>');
  write('public/sw.js', '');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it.each(['public/assets/private.json', 'src/local-data/record.ts', 'src/sheet.json', 'public/assets/personal/image.png'])('rejects %s', file => {
  write(file, 'private');
  expect(() => checkInputs(root)).toThrow(/build input/);
});

it('rejects a linked asset even when the extension is allowed', () => {
  symlinkSync(join(root, 'index.html'), join(root, 'public/sw-link.js'));
  expect(() => checkInputs(root)).toThrow(/regular files/);
});

it('blocks private text pasted into code and never prints the value', () => {
  const secret = 'synthetic local note 95802';
  write('private/note.json', JSON.stringify({ note: secret }));
  write('src/main.ts', JSON.stringify(secret));
  expect(() => screenInputs(root, ['src/main.ts'], join(root, 'private')))
    .toThrow(/^Private content detected in src\/main.ts$/);
  write('private/note.json', '{');
  expect(() => screenInputs(root, ['src/main.ts'], join(root, 'private'))).toThrow(/unreadable/);
});

it('refuses changed, extra and missing Android assets', () => {
  const check = () => verifyAndroid(join(root, 'web'), join(root, 'phone'));
  write('web/index.html', 'current');
  write('phone/index.html', 'stale');
  expect(check).toThrow(/differs/);
  write('phone/index.html', 'current');
  write('phone/cordova.js', '');
  expect(check).not.toThrow();
  write('web/new.js', 'current');
  expect(check).toThrow(/missing/);
  write('phone/cordova.js', 'unexpected');
  expect(check).toThrow(/Unexpected/);
});

it('the phone build drops only stock pictures no built file names', () => {
  const out = mkdtempSync(join(tmpdir(), 'cs-prune-'));
  const [used, viaJson, unused] = ['a', 'b', 'c'].map((c) => c.repeat(64));
  mkdirSync(join(out, 'assets', 'stock', 'allies'), { recursive: true });
  for (const h of [used, viaJson, unused]) writeFileSync(join(out, 'assets', 'stock', `${h}.webp`), 'img');
  writeFileSync(join(out, 'assets', 'stock', 'allies', 'named-by-hand.webp'), 'img');
  writeFileSync(join(out, 'assets', 'stock', 'dog-pale-golden.webp'), 'img');
  mkdirSync(join(out, 'assets', 'js'), { recursive: true });
  // Code may name a picture with another extension; the hash is what counts.
  writeFileSync(join(out, 'assets', 'js', 'app.js'), `const a = "/assets/stock/${used}.png";`);
  writeFileSync(join(out, 'paintings.json'), JSON.stringify({ x: `/assets/stock/${viaJson}.webp` }));
  writeFileSync(join(out, 'index.html'), '<html></html>');
  expect(pruneUnreferencedStock(out)).toEqual({ removed: 1, bytes: 3 });
  const left = (p: string) => existsSync(join(out, 'assets', 'stock', p));
  expect([left(`${used}.webp`), left(`${viaJson}.webp`), left(`${unused}.webp`)]).toEqual([true, true, false]);
  expect(left('allies/named-by-hand.webp') && left('dog-pale-golden.webp')).toBe(true);
  rmSync(out, { recursive: true, force: true });
});

const empty = { version: 2, name: 'Steve', inbox: [], rawLog: [], calendarEvents: [] };
it.each([
  ['a filled Inbox', { ...empty, inbox: [{ text: 'made-up note' }] }, /empty inbox/],
  ['a missing raw log', { ...empty, rawLog: undefined }, /empty rawLog/],
  ['a part nobody approved', { ...empty, liveContext: {} }, /liveContext/],
  ["somebody else's sheet", { ...empty, name: 'Robin' }, /must be Steve/],
])('refuses to build the example with %s, without printing it', (_, sheet, reason) => {
  write('src/domain/demo/steve.json', JSON.stringify({ anchor: '2026-01-02', sheet }));
  expect(() => checkInputs(root)).toThrow(reason);
  try { checkInputs(root); } catch (error) { expect(String(error)).not.toContain('made-up note'); }
});

it('builds the example when only approved parts are filled', () => {
  write('src/domain/demo/steve.json', JSON.stringify({ anchor: '2026-01-02', sheet: empty }));
  expect(checkInputs(root)).toContain('src/domain/demo/steve.json');
});

it('screens private card titles and leaves public ones alone', () => {
  write('cards.json', JSON.stringify({ cards: [
    { audience: 'personal', title: 'A made-up private question' }, { title: 'An unlabelled made-up question' },
    { audience: 'public', title: 'A made-up public question' }, { audience: 'personal', title: 'Short' },
  ] }));
  expect(cardTitles(join(root, 'cards.json'))).toEqual(['A made-up private question', 'An unlabelled made-up question']);
});
