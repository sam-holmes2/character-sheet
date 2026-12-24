import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ByoClaudeAdapter, ByoGeminiAdapter } from '../adapters/ai';
import { askGemini } from '../adapters/gemini';
import { buildTurn, NEW_COMPANION } from './companion';
import { buildOutreachPrompt, NEW_OUTREACH } from './outreach';
import { LOCAL_ONLY_KEYS, SYNC_KEYS, mergePulledSheet, sensitiveIds, sheetForAI, sheetForEndpoint, toSyncPayload } from './egress';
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

describe('what an AI is sent', () => {
  afterEach(() => vi.unstubAllGlobals());

  const quest = { id: 'q-hidden', kind: 'daily', title: 'HIDDEN quest', nextStep: 'HIDDEN step', completedDates: [], sensitive: true } as unknown as SheetV2['quests'][number];
  /** One sensitive row of each kind beside a plain one, so an empty prompt cannot pass. */
  const sheet = (): SheetV2 => {
    const s = sheetWithLocalData();
    const [skill, enemy] = [s.skills[0], s.enemies[0]];
    return {
      ...s,
      quests: [{ ...quest, id: 'q-plain', title: 'PLAIN quest', nextStep: '', sensitive: false }, quest],
      skills: [skill, { ...skill, id: 's-hidden', name: 'HIDDEN skill', className: 'HIDDEN class', playerText: undefined, sensitive: true }],
      enemies: [{ ...enemy, minions: [{ id: 'm-hidden', name: 'HIDDEN minion', sensitive: true }] }, { ...enemy, id: 'e-hidden', name: 'HIDDEN enemy', playerText: undefined, sensitive: true }],
    };
  };
  type Messages = Parameters<typeof buildTurn>[3];
  // Added from a card in this chat, and marked sensitive afterwards.
  const chat = [
    { from: 'ai', text: 'Shall I add it?', at: '2026-12-23T08:00:00.000Z', offered: [{ type: 'addQuest', quest: { ...quest, sensitive: undefined } }] },
    { from: 'me', text: 'add an enemy too', at: '2026-12-23T08:01:00.000Z' },
  ] as unknown as Messages;

  const sentBy = async (send: () => Promise<unknown>) => {
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      sent.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }], candidates: [{ content: { parts: [{ text: '{}' }] } }], content: [{ type: 'text', text: '{}' }] }));
    });
    await send().catch(() => undefined);
    return sent.join('\n');
  };

  it.each([
    ['the chat', () => {
      const turn = buildTurn(sheet(), { ...NEW_COMPANION, interview: 'active' }, '2026-12-23', chat, '09:00');
      return sentBy(() => askGemini('k', turn.system, turn.messages, turn.schema));
    }],
    ['the messages it sends first', async () => buildOutreachPrompt(sheet(), NEW_COMPANION, { ...NEW_OUTREACH.prefs, about: { ...NEW_OUTREACH.prefs.about, quests: true } }, [{ atMs: 0 }], 0)],
    ['the older chat on Gemini', () => sentBy(() => new ByoGeminiAdapter({ apiKey: 'k' }).proposeSheetOperations('hi', sheet()))],
    ['the older chat on Claude', () => sentBy(() => new ByoClaudeAdapter({ apiKey: 'k' }).proposeSheetOperations('hi', sheet()))],
    ['an agent on another machine', async () => JSON.stringify(sheetForEndpoint(sheet(), 'https://agent.example.com'))],
  ])('%s hears nothing marked sensitive', async (_route, send) => {
    const sent = await send();
    expect(sent).toContain('PLAIN quest');
    expect(sent).not.toContain('HIDDEN');
  });

  it('has no route that is not tested above', () => {
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));
    const asks = files.filter((f) => /\baskGemini\(|api\.anthropic\.com|generativelanguage\.googleapis|api\.openai\.com/.test(readFileSync(`src/${f}`, 'utf8'))).sort();
    expect(asks, 'A new way of sending to an AI? Build its prompt from sheetForAI(sheet), test it above, then list it here.').toEqual(['adapters/ai.ts', 'adapters/answerChat.ts', 'adapters/gemini.ts', 'adapters/outreach.ts']);
  });
});

describe('what belongs to something marked sensitive', () => {
  const withSteps = () => {
    const s = createStarterSheet('2026-12-23');
    const quest = { kind: 'side', nextStep: '', completedDates: [], priority: 3 };
    return {
      ...s,
      quests: [{ ...quest, id: 'q-plain', title: 'Plain quest' }, { ...quest, id: 'q-secret', title: 'Moonlit errand', sensitive: true }, { ...quest, id: 'q-step', title: 'Buy a lantern', parentId: 'q-secret' }],
      enemies: [{ ...s.enemies[0], sensitive: true, minions: [{ id: 'm-inside', name: 'One more stall' }] }],
    } as unknown as SheetV2;
  };

  it('keeps the steps of a sensitive Quest from an AI', () => {
    const s = withSteps();
    expect(sheetForAI(s).quests.map((q) => q.id)).toEqual(['q-plain']);
    expect(sensitiveIds(s)).toEqual(expect.arrayContaining(['q-step', 'm-inside']));
    const sent = buildTurn(s, NEW_COMPANION, '2026-12-23', [{ from: 'me', text: 'hi', at: '2026-12-23T08:00:00.000Z' }], '09:00');
    expect(JSON.stringify(sent)).toContain('Plain quest');
    expect(JSON.stringify(sent)).not.toContain('Buy a lantern');
  });

  it('keeps a Main Quest from an AI once its row is marked', () => {
    const s = withSteps();
    const marked = { ...s, mainQuest: { ...s.mainQuest, title: 'Hidden aim' }, quests: [{ ...s.quests[0], id: 'main-quest', kind: 'main', title: 'Hidden aim', sensitive: true }] } as SheetV2;
    expect(JSON.stringify(sheetForAI(marked))).not.toContain('Hidden aim');
  });
});
