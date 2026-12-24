import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { applySheetOperations } from './actions';
import type { Quest, SheetV2 } from './types';
import { awaySince, oldQuests } from './welcomeBack';

const sheet = (over: object) => ({ ...createBlankSheet(), ...over });
const did = (date: string) => ({ xpLog: [{ id: date, date, amount: 5, label: 'Walk', sourceType: 'quest', sourceId: 'w' }] });

describe('welcome back', () => {
  it('waits for two quiet weeks', () => {
    expect(awaySince(sheet(did('2026-12-10')), '2026-12-23')).toBeNull();
    expect(awaySince(sheet(did('2026-12-09')), '2026-12-23')).toBe('2026-12-09');
  });
  it('counts a Check-in as being here', () => {
    expect(awaySince(sheet({ ...did('2026-11-01'), lastCheckInAt: '2026-12-22T09:00:00.000Z' }), '2026-12-23')).toBeNull();
  });
  it('never greets someone who has not started', () => {
    expect(awaySince(sheet({ xpLog: [], checkInHistory: [], lastCheckInAt: undefined }), '2026-12-23')).toBeNull();
  });
  it('sets aside only one-off Quests whose day has passed', () => {
    const q = (id: string, over: Partial<Quest> = {}) => ({ id, title: id, kind: 'side', completedDates: [], dueDate: '2026-12-01', ...over }) as Quest;
    const quests = [
      q('old'),
      q('today', { dueDate: '2026-12-23' }),
      q('undated', { dueDate: undefined }),
      q('habit', { kind: 'regular', recurrence: { every: 1, unit: 'day' } as unknown as Quest['recurrence'], nextDue: '2026-12-01' }),
      q('main', { kind: 'main' }),
      q('done', { completedDates: ['2026-12-01'] }),
      q('trip'), q('trip-pack', { parentId: 'trip', dueDate: '2027-01-05' }),
      q('party'), q('party-cake', { parentId: 'party' }),
    ];
    expect(oldQuests(quests, '2026-12-23').map((x) => x.id)).toEqual(['old', 'party']);
  });
  it('puts every one back with a single Undo', () => {
    const before = sheet({ quests: ['a', 'b'].map((id) => ({ ...createBlankSheet().quests[0], id, title: id, kind: 'side', dueDate: '2026-12-01', completedDates: [] })) }) as SheetV2;
    const result = applySheetOperations(before, oldQuests(before.quests, '2026-12-23').map((x) => ({ type: 'removeQuest', questId: x.id })), '2026-12-23');
    expect(result.sheet.quests).toEqual([]);
    expect(result.sheet.questBin?.map((b) => b.id)).toEqual(['a', 'b']);
    expect(result.undoSnapshot).toEqual(before);
  });
});
