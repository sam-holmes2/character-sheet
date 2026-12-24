import { afterEach, expect, it, vi } from 'vitest';
import { fetchStorySummary } from './StoryPeriods';

afterEach(() => vi.unstubAllGlobals());

it('asks for the Story drafts again after a failure, and keeps them once they load', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockImplementation(async () => Response.json({ ok: true, periods: [] }));
  vi.stubGlobal('fetch', fetch);
  expect(await fetchStorySummary()).toBeNull();
  expect(await fetchStorySummary()).toMatchObject({ ok: true });
  await fetchStorySummary();
  expect(fetch).toHaveBeenCalledTimes(2);
});
