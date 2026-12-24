import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { _forgetLookForTest, lastFound, markBackedUp, writeLook, writeMark } from './backupMark';

const held = { sheet: 40, rest: 3 };
let kept: Map<string, string>;
let full = false;

beforeEach(() => {
  kept = new Map();
  full = false;
  vi.stubGlobal('window', { dispatchEvent: () => true });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      kept.set(k, v);
    },
  });
});
afterEach(() => {
  _forgetLookForTest();
  vi.unstubAllGlobals();
});

it('is there on the next visit', () => {
  expect(lastFound()).toBeNull();
  writeMark({ sinceMs: 1, saved: false });
  writeLook({ held, inDrive: true });
  _forgetLookForTest();
  expect(lastFound()).toEqual({ held, inDrive: true, mark: { sinceMs: 1, saved: false } });
});

it('has nothing to say straight after a backup, until a new look says what it held', () => {
  writeLook({ held, inDrive: false });
  markBackedUp(5);
  _forgetLookForTest();
  expect(lastFound()).toBeNull();
  writeMark({ sinceMs: 5, saved: true, held });
  expect(lastFound()?.mark.held).toEqual(held);
});

it('still works until the page closes when there is no room to store it', () => {
  writeMark({ sinceMs: 1, saved: false });
  full = true;
  writeLook({ held, inDrive: false });
  expect(lastFound()?.held).toEqual(held);
});
