import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
const store = () => {
  const held = new Map<string, string>();
  return { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v), removeItem: (k: string) => void held.delete(k), size: () => held.size };
};
/** A reload runs the app's code afresh, and only what the tab keeps is still there. */
const reload = async () => { vi.resetModules(); return import('./useKeptDraft'); };

it('unsaved words come back after a reload, until they are saved or thrown away', async () => {
  const tab = store();
  vi.stubGlobal('sessionStorage', tab);
  (await reload()).keepDraft('journal:new', { text: 'half a thought' });
  const after = await reload();
  expect(after.readDraft('journal:new')).toEqual({ text: 'half a thought' });
  expect(after.hasDraft('journal:new')).toBe(true);
  after.dropDraft('journal:new');
  expect(tab.size()).toBe(0);
  expect((await reload()).hasDraft('journal:new')).toBe(false);
});

it('with no room, or storage blocked, they still last while the app is open', async () => {
  const no = () => { throw new Error('blocked'); };
  vi.stubGlobal('sessionStorage', { getItem: no, setItem: no, removeItem: no });
  const { keepDraft, readDraft, dropDraft } = await reload();
  keepDraft('a', 'words');
  expect(readDraft('a')).toBe('words');
  dropDraft('a');
  expect(readDraft('a')).toBeUndefined();
});
