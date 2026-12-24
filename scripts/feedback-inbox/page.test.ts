import { expect, it } from 'vitest';
import { minuteLimit, MOST_A_MINUTE } from './page';

it('stops one busy sender for the rest of the minute, and nobody else', async () => {
  let now = 1_000_000;
  const { limit } = minuteLimit(() => now);
  const tries = async (key: string, n: number) => {
    const all: boolean[] = [];
    for (let i = 0; i < n; i += 1) all.push((await limit({ key })).success);
    return all;
  };
  expect(await tries('a', MOST_A_MINUTE + 1)).toEqual([...Array(MOST_A_MINUTE).fill(true), false]);
  expect(await tries('b', 1)).toEqual([true]);
  now += 60_000;
  expect(await tries('a', 1)).toEqual([true]);
});
