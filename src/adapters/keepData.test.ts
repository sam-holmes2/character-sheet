import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let saved: Record<string, string>;
beforeEach(() => {
  vi.resetModules();
  saved = {};
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved[k] ?? null,
    setItem: (k: string, v: string) => { saved[k] = v; },
  });
});
afterEach(() => vi.unstubAllGlobals());

function browser(kept: boolean, answer: boolean) {
  const persist = vi.fn(async () => answer);
  vi.stubGlobal('navigator', { storage: { persisted: async () => kept, persist } });
  return persist;
}
/** A new page load: the module starts afresh, the device's memory of asking stays. */
const visit = async (now: number) => {
  vi.resetModules();
  const m = await import('./keepData');
  await m.askToKeepOwnSheet(now);
  await m.askToKeepOwnSheet(now);
  return m;
};

test('asks once, then again only after a week while the browser keeps saying no', async () => {
  const persist = browser(false, false);
  const { ASK_AGAIN_MS } = await visit(1e12);
  expect(persist).toHaveBeenCalledTimes(1);
  await visit(1e12 + ASK_AGAIN_MS - 1);
  expect(persist).toHaveBeenCalledTimes(1);
  await visit(1e12 + ASK_AGAIN_MS);
  expect(persist).toHaveBeenCalledTimes(2);
});

test('never asks a browser that has already agreed', async () => {
  const persist = browser(true, true);
  const { keepDataStatus } = await visit(1e12);
  expect(persist).not.toHaveBeenCalled();
  expect(await keepDataStatus()).toBe('kept');
});

test('a browser that cannot answer, or throws, is unknown rather than kept', async () => {
  vi.stubGlobal('navigator', {});
  const m = await visit(1e12);
  expect([await m.keepDataStatus(), await m.askToKeepData()]).toEqual(['unknown', 'unknown']);
  vi.stubGlobal('navigator', { storage: { persisted: async () => { throw new Error('blocked'); }, persist: async () => { throw new Error('blocked'); } } });
  expect([await m.keepDataStatus(), await m.askToKeepData()]).toEqual(['unknown', 'unknown']);
});
