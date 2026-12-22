import assert from 'node:assert/strict';
const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
import { join } from 'node:path';
import { browserPath } from './browser-path.ts';

const managed = join('cache', 'chromium-12', 'chrome', 'chrome');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shell = (rev: number, dir: string) =>
  join('cache', 'chromium_headless_shell-' + rev, dir, 'chrome-headless-shell');
function resolve(files: string[], override?: string, platform = 'darwin', arch = 'arm64') {
  return browserPath(override, managed, {
    platform, arch, executable: path => files.includes(path),
    entries: path => path === 'cache' ? ['chromium_headless_shell-9', 'chromium_headless_shell-12'] : [],
  });
}

test('explicit browser wins and a bad override never silently changes browser', () => {
  assert.equal(resolve([managed, 'custom', chrome], 'custom'), 'custom');
  assert.throws(() => resolve([chrome], 'missing'), /override/i);
});
test('managed full Chromium wins over the system browser', () => {
  assert.equal(resolve([managed, chrome]), managed);
});
test('shell-only installs use the correct architecture and numeric revision', () => {
  const arm = shell(9, 'chrome-headless-shell-mac-arm64');
  const intel = shell(12, 'chrome-headless-shell-mac-x64');
  assert.equal(resolve([arm, intel, chrome]), arm);
  assert.equal(resolve([arm, intel], '', 'darwin', 'x64'), intel);
  const newest = shell(12, 'chrome-headless-shell-mac-arm64');
  assert.equal(resolve([arm, newest]), newest);
});
test('empty Mac cache uses Chrome without touching any existing user profile', () => {
  assert.equal(resolve([chrome]), chrome);
});
test('Linux accepts managed shells and never falls through to Mac Chrome', () => {
  const linux = shell(12, 'chrome-headless-shell-linux64');
  assert.equal(resolve([linux], '', 'linux', 'x64'), linux);
  assert.throws(() => resolve([chrome], '', 'linux'), /Chromium/);
  assert.throws(() => resolve([]), /Chromium/);
});
