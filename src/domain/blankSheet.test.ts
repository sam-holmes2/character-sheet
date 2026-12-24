import { BASE_LEVEL_XP } from './belts';
import { describe, expect, it } from 'vitest';
import { createBlankSheet, isUntouchedBlankSheet } from './blankSheet';
import { normalizeV2 } from './importV1';

describe('blank starter sheet (CS-121)', () => {
  it('creates an empty Adventurer sheet with neutral check-ins and zero personal data', () => {
    const sheet = createBlankSheet('2026-12-20');
    expect(sheet.version).toBe(2);
    expect(sheet.name).toBe('Adventurer');
    expect(sheet.title).toBe('');
    expect(sheet.level).toBe(1);
    expect(sheet.xpTotal).toBe(0);
    expect(sheet.xpToNext).toBe(BASE_LEVEL_XP);
    expect(sheet.mainQuest).toEqual({
      title: '',
      description: '',
      whyItMatters: '',
      doneWhen: '',
      nextStep: '',
      progress: 0,
      xpReward: 100,
    });
    expect(Object.values(sheet.checkIn)).toEqual([50, 50, 50, 50, 50, 50, 50, 50]);
    expect(sheet.checkInHistory).toEqual([]);
    expect(sheet.skills).toEqual([]);
    expect(sheet.enemies).toEqual([]);
    expect(sheet.quests).toEqual([]);
    expect(sheet.calendarEvents).toEqual([]);
    expect(sheet.inbox).toEqual([]);
    expect(sheet.rawLog).toEqual([]);
    expect(sheet.xpLog).toEqual([]);
    expect(sheet.achievements).toEqual([]);
    expect(sheet.titles).toEqual([]);
    expect(sheet.allies).toEqual([]);
    expect(sheet.inventory).toEqual([]);
    expect(sheet.story).toEqual({ journal: [], timelineEvents: [], lifePeriods: [] });
    expect(sheet.activityMenus).toEqual([]);

    const normalized = normalizeV2(sheet as unknown as Record<string, unknown>);
    expect(normalized.name).toBe('Adventurer');
    expect(normalized.xpTotal).toBe(0);
    expect(isUntouchedBlankSheet(normalized)).toBe(true);
  });

  it('is still untouched when the app itself has logged Sleep, as it does on a first visit at night', () => {
    const base = createBlankSheet('2026-12-20');
    const startedAt = '2026-12-20T03:30:00.000Z';
    expect(isUntouchedBlankSheet({ ...base, modeLog: [{ mode: 'Sleep', startedAt, source: 'auto' }] })).toBe(true);
    expect(isUntouchedBlankSheet({ ...base, modeLog: [{ mode: 'Rest', startedAt, source: 'manual' }] })).toBe(false);
  });

  it('recognizes any user edit so demo boot never overwrites an edited sheet', () => {
    const base = createBlankSheet('2026-12-20');
    expect(isUntouchedBlankSheet(base)).toBe(true);
    expect(isUntouchedBlankSheet({ ...base, name: 'Alex' })).toBe(false);
    expect(isUntouchedBlankSheet({ ...base, mainQuest: { ...base.mainQuest, title: 'Ship v2' } })).toBe(false);
    expect(isUntouchedBlankSheet({ ...base, checkIn: { ...base.checkIn, rest: 70 } })).toBe(false);
    expect(isUntouchedBlankSheet({ ...base, quests: [{ id: 'q1', kind: 'side', title: 'Test', priority: 2, progress: 0, xpReward: 20, completedDates: [] }] })).toBe(false);
  });
});
