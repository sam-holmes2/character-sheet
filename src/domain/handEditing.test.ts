import { describe, expect, it } from 'vitest';
import steve from './demo/steve.json';
import { announcedWindowTitle, getRecommendedActivities } from './activityMenu';
import { applySheetOperations } from './actions';
import { importV1ToV2 } from './importV1';
import { dueTimeForDate } from './questSchedule';
import { applyRevert, inverseOf } from './revert';
import type { SheetOperation, SheetV2 } from './types';

const DAY = '2026-12-23';
const start: SheetV2 = importV1ToV2(steve.sheet);
/** Runs ops the way another device receives them: through JSON, where a missing value is dropped. */
const run = (sheet: SheetV2, ops: SheetOperation[]) => applySheetOperations(sheet, JSON.parse(JSON.stringify(ops)), DAY).sheet;

describe('editing by hand', () => {
  it('adds, changes and removes an own title, and Undo brings it back', () => {
    const title = { id: 't1', name: 'the Patient', why: 'Waited', source: 'Added by hand', earnedAt: DAY };
    const worn = run(start, [{ type: 'upsertTitle', title }, { type: 'wearTitle', titleId: 't1' }]);
    expect(worn.wornTitleId).toBe('t1');
    const changed = run(worn, [{ type: 'upsertTitle', title: { ...title, name: 'the Calm' } }]);
    expect(changed.earnedTitles?.filter((t) => t.id === 't1')).toEqual([{ ...title, name: 'the Calm' }]);
    const removed = run(changed, [{ type: 'removeRow', targetKind: 'title', id: 't1' }]);
    expect(removed.earnedTitles?.some((t) => t.id === 't1')).toBe(false);
    expect(applyRevert(removed, inverseOf(changed, removed)!).earnedTitles).toEqual(changed.earnedTitles);
  });

  it('a cleared quest box is cleared on other devices too', () => {
    const questId = start.quests[0].id;
    const full = run(start, [{ type: 'updateQuest', questId, patch: { notes: 'Long', nextStep: 'Go', dueTime: '09:00', links: [{ url: 'https://example.com/', label: 'Map' }] } }]);
    const quest = run(full, [{ type: 'updateQuest', questId, patch: { notes: '', nextStep: '', dueTime: '', links: [] } }]).quests[0];
    expect([quest.notes, quest.nextStep, quest.links]).toEqual(['', '', []]);
    expect(dueTimeForDate(quest)).toBeUndefined();
  });

  it('your own ideas are offered at any hour, after the ones for this hour, and are not announced', () => {
    const list = (id: string, startTime: string, endTime: string) =>
      ({ id, title: id, startTime, endTime, enabled: true, autoPopup: false, activities: [{ id: `${id}-1`, title: `${id} idea` }] });
    const menus = [list('own', '00:00', '00:00'), list('evening', '20:00', '23:00')];
    const at = (hour: number) => new Date(2026, 11, 23, hour);
    expect(getRecommendedActivities(menus, at(21)).map((r) => r.item.title)).toEqual(['evening idea', 'own idea']);
    expect(getRecommendedActivities(menus, at(9)).map((r) => r.item.title)).toEqual(['own idea']);
    expect([announcedWindowTitle(menus, at(21)), announcedWindowTitle(menus, at(9))]).toEqual(['evening', null]);
  });
});
