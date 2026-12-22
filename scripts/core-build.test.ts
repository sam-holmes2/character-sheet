import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkInputs, screenInputs, verifyAndroid } from './core-build';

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
