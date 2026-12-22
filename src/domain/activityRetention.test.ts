import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createDemoSheet } from './demoSheet';
import { sheetForEndpoint } from './egress';
import { makeRecord } from './opLog';
import type { ModeEntry } from './modeInference';

// CS-404: Activity keeps recording when the local history is at its 2,000-row cap. Fictional data only.
const day = '2026-12-21';
const at = `${day}T10:00:00.000Z`;
const base = { ...createDemoSheet(day), modeLog: [] as ModeEntry[] };
const minsBefore = (n: number) => new Date(Date.parse(at) - n * 60_000).toISOString();
const fullLog = (n: number): ModeEntry[] =>
  Array.from({ length: n }, (_, i) => ({ mode: i % 2 ? 'Work' : 'Admin', startedAt: minsBefore(n - i), source: 'auto' as const }));
const log = (modeLog: ModeEntry[], entry: unknown) =>
  applySheetOperations({ ...base, modeLog }, [{ type: 'logMode', entry: entry as ModeEntry }], day).sheet;

describe('CS-404 Activity retention at the cap', () => {
  for (const n of [1999, 2000]) {
    const prior = fullLog(n);
    const cases: [string, ModeEntry][] = [
      ['auto', { mode: 'Create', startedAt: at, source: 'auto' }],
      ['manual', { mode: 'Create', startedAt: at, source: 'manual' }],
      ['gap', { mode: prior.at(-1)!.mode, startedAt: at, source: 'auto', gap: true }],
    ];
    for (const [name, entry] of cases) {
      it(`keeps a new ${name} row at ${n} rows and evicts only the oldest when full`, () => {
        const next = log(prior, entry).modeLog!;
        expect(next.at(-1)).toEqual(entry);
        expect(next).toHaveLength(Math.min(n + 1, 2000));
        expect(next.slice(0, -1)).toEqual(n === 2000 ? prior.slice(1) : prior);
      });
    }
  }

  it('keeps a valid backfill in time order and drops only the oldest', () => {
    const prior = fullLog(2000);
    const backfill: ModeEntry = { mode: 'Create', startedAt: new Date(Date.parse(minsBefore(10)) + 30_000).toISOString(), source: 'manual' };
    const next = log(prior, backfill).modeLog!;
    expect(next).toHaveLength(2000);
    expect(next[0]).toEqual(prior[1]);
    expect(next).toContainEqual(backfill);
    expect(next.map((e) => Date.parse(e.startedAt))).toEqual([...next.map((e) => Date.parse(e.startedAt))].sort((a, b) => a - b));
  });

  it('treats duplicate and invalid rows as no-ops on a full log', () => {
    const prior = fullLog(2000);
    const sheet = { ...base, modeLog: prior };
    const duplicate = { ...prior.at(-1)!, startedAt: new Date(Date.parse(prior.at(-1)!.startedAt) + 60_000).toISOString() };
    for (const entry of [duplicate, { mode: '', startedAt: at, source: 'auto' }, { mode: 'Create', startedAt: 'not a date', source: 'auto' }]) {
      expect(applySheetOperations(sheet, [{ type: 'logMode', entry: entry as ModeEntry }], day).sheet).toBe(sheet);
    }
  });

  it('keeps a valid replacement when a malformed legacy row drops out', () => {
    const entry: ModeEntry = { mode: 'Create', startedAt: at, source: 'manual' };
    expect(log([null as unknown as ModeEntry], entry).modeLog).toEqual([entry]);
  });

  it('keeps a custom label at the cap', () => {
    const next = log(fullLog(2000), { mode: 'Sample Lane', startedAt: at, source: 'manual' }).modeLog!;
    expect(next).toHaveLength(2000);
    expect(next.at(-1)).toEqual({ mode: 'Sample Lane', startedAt: at, source: 'manual' });
  });

  it('stays local-only and strips stray signal keys at the cap', () => {
    const entry = { mode: 'Create', startedAt: at, source: 'auto', title: 'Marker', path: '/sample' };
    const saved = log(fullLog(2000), entry);
    expect(saved.modeLog!.at(-1)).toEqual({ mode: 'Create', startedAt: at, source: 'auto' });
    expect(JSON.stringify(saved.modeLog)).not.toMatch(/Marker|\/sample/);
    expect('modeLog' in sheetForEndpoint(saved, 'https://example.invalid')).toBe(false);
    expect(() => makeRecord('demo', 1, { type: 'logMode', entry: entry as ModeEntry }, saved, at, day)).toThrow(/local-only/);
  });
});
