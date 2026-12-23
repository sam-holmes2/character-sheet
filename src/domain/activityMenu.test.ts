import { expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { DEFAULT_ACTIVITY_MENUS, ownWindDown, withoutRetiredMenu } from './activityMenu';
import { createBlankSheet } from './blankSheet';
import { sanitizeReplays } from './pendingOps';

it('shared ideas never open or notify by themselves', () => {
  expect(DEFAULT_ACTIVITY_MENUS.every((m) => !m.autoPopup)).toBe(true);
  expect(ownWindDown(createBlankSheet().activityMenus)).toBeUndefined();
});

it('keeps a menu the player made, even one with the shared id', () => {
  const mine = { ...DEFAULT_ACTIVITY_MENUS[0]!, title: 'My evening', autoPopup: true };
  expect(withoutRetiredMenu([mine])).toEqual([mine]);
  expect(ownWindDown([mine])).toBe(mine);
});

it('a replay can set a menu, but never one with a broken time or no activities', () => {
  const menu = { id: 'mine', title: 'Mine', startTime: '20:00', endTime: '21:00', enabled: true, autoPopup: false, activities: [{ id: 'a', title: 'Jigsaw' }] };
  const read = (m: unknown) => sanitizeReplays([{ id: 'rp_menu-1', label: 'Menu', ops: [{ type: 'upsertActivityMenu', menu: m }] }]);
  expect(read({ ...menu, stray: 'dropped' })[0]?.ops).toEqual([{ type: 'upsertActivityMenu', menu }]);
  expect(read({ ...menu, startTime: 'late' })).toEqual([]);
  expect(read({ ...menu, activities: [] })).toEqual([]);
});

it('a review that sends one cue keeps the others', () => {
  const sheet = { ...createBlankSheet(), workoutPlan: { cues: { 'pull:rows': 'Slow', 'push:squats': 'Chest up' } } };
  const next = applySheetOperations(sheet, [{ type: 'setWorkoutPlan', patch: { cues: { 'pull:rows': 'Pause at the top' } } }], '2026-12-23').sheet;
  expect(next.workoutPlan?.cues).toEqual({ 'pull:rows': 'Pause at the top', 'push:squats': 'Chest up' });
});
