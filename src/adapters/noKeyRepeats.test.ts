import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { applySheetOperations } from '../domain/actions';
import { createBlankSheet } from '../domain/blankSheet';
import { plainAdds, plainRequest } from '../domain/noKeyChat';
import { occursOn } from '../domain/recurrence';
import type { Quest, SheetV2 } from '../domain/types';

/**
 * A Quest that repeats comes back on the days they said.
 * Says it as someone with no AI key would, takes whatever Chat offers, and looks at the sheet afterwards.
 * The builder must not edit this file.
 */
const TODAY = '2026-12-23'; // a Wednesday
const blank = (): SheetV2 => ({ ...createBlankSheet(), quests: [] });
const ahead = (days: number) => Array.from({ length: days }, (_, i) => new Date(Date.UTC(2026, 11, 23 + i)).toISOString().slice(0, 10));

async function offered(said: string, sheet: SheetV2) {
  const adds = plainAdds(said, sheet, TODAY);
  return adds.length ? adds : (await new LocalDeterministicTriageAdapter(() => TODAY).proposeSheetOperations(plainRequest(said), sheet)).operations;
}
const after = async (said: string, sheet: SheetV2) => applySheetOperations(sheet, await offered(said, sheet), TODAY).sheet;

/** Its name, and every day it falls on over the next `days`. */
async function plan(said: string, days: number) {
  const { quests } = await after(said, blank());
  expect(quests).toHaveLength(1);
  const [q] = quests as [Quest];
  return { title: q.title, days: ahead(days).filter((d) => (q.recurrence ? occursOn(q.recurrence, d) : q.daysOfWeek?.length ? q.daysOfWeek.includes(new Date(`${d}T12:00:00Z`).getUTCDay()) : q.dueDate === d)), first: q.recurrence ? q.nextDue : undefined };
}

it.each(['add quest bins every other tuesday', 'add quest bins every second tuesday'])('"%s" comes round every fortnight', async (said) => {
  const { title, days, first } = await plan(said, 28);
  expect(title).toBe('Bins');
  expect([['2026-12-29', '2027-01-12'], ['2027-01-05', '2027-01-19']]).toContainEqual(days);
  expect(first).toBe(days[0]);
});

it.each(['add quest gym mon wed fri', 'add quest gym on mon, wed and fri', 'add quest gym every mon, wed & fri'])('"%s" keeps all three days', async (said) => {
  expect(await plan(said, 8)).toMatchObject({ title: 'Gym', days: ['2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30'] });
});

it.each(['add quest pay rent on the 1st of every month', 'add quest pay rent every month on the 1st', 'add quest pay rent on the 1st of each month'])('"%s" falls on the 1st', async (said) => {
  expect(await plan(said, 45)).toEqual({ title: 'Pay rent', days: ['2027-01-01', '2027-02-01'], first: '2027-01-01' });
});

it('still reads the ways that worked before', async () => {
  expect(await plan('add quest bins every tuesday', 15)).toMatchObject({ title: 'Bins', days: ['2026-12-29', '2027-01-05'] });
  expect(await plan('add quest water plants weekly', 15)).toMatchObject({ title: 'Water plants', days: ['2026-12-23', '2026-12-30', '2027-01-06'] });
});

it('one day named once is one Quest, once', async () => {
  expect(await plan('add quest call mum on friday', 15)).toMatchObject({ title: 'Call mum', days: ['2026-12-25'] });
});
