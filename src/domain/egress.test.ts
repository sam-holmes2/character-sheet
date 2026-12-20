import { describe, expect, it } from 'vitest';
import { LOCAL_ONLY_KEYS, SYNC_KEYS, mergePulledSheet, toSyncPayload } from './egress';
import { createStarterSheet } from './seedSheet';
import type { SheetV2 } from './types';

function sheetWithLocalData(): SheetV2 {
  const sheet = createStarterSheet('2026-12-13');
  return {
    ...sheet,
    rawLog: [{ ...(sheet.inbox[0] ?? {}), id: 'raw-1', text: 'RAW-CANARY private capture' } as SheetV2['rawLog'][number]],
    modeLog: [{ mode: 'Work', startedAt: '2026-12-13T09:00:00Z', source: 'auto' } as NonNullable<SheetV2['modeLog']>[number]],
    calendarEvents: [{ id: 'cal-1', title: 'CAL-CANARY' } as SheetV2['calendarEvents'][number]],
  };
}

describe('egress allowlist', () => {
  it('classifies mode history, raw captures and calendar pulls as local-only', () => {
    expect(LOCAL_ONLY_KEYS).toEqual(expect.arrayContaining(['rawLog', 'modeLog', 'calendarEvents']));
    expect(SYNC_KEYS).not.toEqual(expect.arrayContaining(['rawLog']));
  });

  it('sync payload carries no local-only data and drops unknown keys', () => {
    const sheet = { ...sheetWithLocalData(), usageCounts: { words: 1 }, secretExtra: 'X' } as unknown as SheetV2;
    const payload = toSyncPayload(sheet);
    const json = JSON.stringify(payload);
    for (const k of LOCAL_ONLY_KEYS) expect(payload).not.toHaveProperty(k);
    expect(json).not.toContain('RAW-CANARY');
    expect(json).not.toContain('CAL-CANARY');
    expect(json).not.toContain('modeLog');
    expect(json).not.toContain('usageCounts');
    expect(json).not.toContain('secretExtra');
    expect(Object.keys(payload).every((k) => (SYNC_KEYS as string[]).includes(k))).toBe(true);
    expect(payload.xpTotal).toBe(sheet.xpTotal);
  });

  it('pull keeps local-only fields from the Mac and ignores them on the remote', () => {
    const local = sheetWithLocalData();
    const remote = {
      ...createStarterSheet('2026-12-13'),
      xpTotal: 999,
      modeLog: [{ mode: 'Rest', startedAt: 'x', source: 'manual' }],
      rawLog: [{ id: 'injected', text: 'REMOTE-RAW' }],
    } as unknown as SheetV2;
    const merged = mergePulledSheet(remote, local);
    expect(merged.xpTotal).toBe(999);
    expect(merged.modeLog).toEqual(local.modeLog);
    expect(merged.rawLog).toEqual(local.rawLog);
    expect(JSON.stringify(merged)).not.toContain('REMOTE-RAW');
  });

  it('pull with no local sheet starts local-only arrays empty', () => {
    const merged = mergePulledSheet(sheetWithLocalData(), null);
    expect(merged.rawLog).toEqual([]);
    expect(merged.calendarEvents).toEqual([]);
    expect(merged.modeLog).toBeUndefined();
  });
});

describe('other exits', () => {
  it('only loopback hosts count as on-Mac', async () => {
    const { isLoopbackUrl, sheetForEndpoint, toPushSchedule } = await import('./egress');
    expect(isLoopbackUrl('http://127.0.0.1:43110/cs-agent')).toBe(true);
    expect(isLoopbackUrl('http://localhost:1/x')).toBe(true);
    expect(isLoopbackUrl('https://127.0.0.1.evil.com/x')).toBe(false);
    expect(isLoopbackUrl('https://agent.example.com')).toBe(false);
    const sheet = sheetWithLocalData();
    expect(JSON.stringify(sheetForEndpoint(sheet, 'https://agent.example.com'))).not.toContain('RAW-CANARY');
    expect(JSON.stringify(sheetForEndpoint(sheet, 'http://127.0.0.1:43110/'))).toContain('RAW-CANARY');
    expect(toPushSchedule({ id: 'q1', title: 'Secret', dueTime: '08:00' } as never)).toEqual({ questId: 'q1', dueTime: '08:00', daysOfWeek: undefined });
  });
});
