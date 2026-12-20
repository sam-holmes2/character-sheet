import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { sanitizeReplays } from './pendingOps';
import { createStarterSheet } from './seedSheet';

describe('legacy allies and achievements replay', () => {
  const [batch] = sanitizeReplays([{ id: 'rp_2026-12-20-test-legacy', label: 'x', ops: [
    { type: 'upsertAlly', ally: { id: 'ally-legacy-alex', kind: 'ally', name: ' Alex ', artKey: 'WomanAdult', description: 'Friend', pinnedToHeader: true } },
    { type: 'upsertAlly', ally: { id: '../evil', kind: 'ally', name: 'X', artKey: 'Hound', description: '' } },
    { type: 'upsertAlly', ally: { id: 'ally-legacy-x', kind: 'boss', name: 'X', artKey: 'Hound', description: '' } },
    { type: 'upsertAchievement', achievement: { id: 'first-ten-k', title: 'First Ten K', date: '2026-04', importance: 40, featured: true } },
    { type: 'upsertAchievement', achievement: { id: 'bad date', title: 'X' } },
    { type: 'upsertAchievement', achievement: { id: 'odd-date', title: 'Odd', date: 'April 2026' } },
  ] }]);

  it('keeps clean upserts, drops bad ids, kinds and dates, and never carries a pin or feature', () => {
    expect(batch.ops).toEqual([
      { type: 'upsertAlly', ally: { id: 'ally-legacy-alex', kind: 'ally', name: 'Alex', artKey: 'WomanAdult', description: 'Friend' } },
      { type: 'upsertAchievement', achievement: { id: 'first-ten-k', title: 'First Ten K', date: '2026-04', importance: 40 } },
      { type: 'upsertAchievement', achievement: { id: 'odd-date', title: 'Odd' } },
    ]);
  });

  it('lands each item once however often it replays, and keeps the featured achievement', () => {
    const start = createStarterSheet('2026-12-20');
    const featured = { ...start, achievements: [{ id: 'first-ten-k', title: 'Old', featured: true }] };
    const once = applySheetOperations(featured, batch.ops, '2026-12-20').sheet;
    const twice = applySheetOperations(once, batch.ops, '2026-12-20').sheet;
    for (const s of [once, twice]) {
      expect(s.allies.filter((a) => a.id === 'ally-legacy-alex')).toHaveLength(1);
      expect(s.achievements.map((a) => a.id)).toEqual(['first-ten-k', 'odd-date']);
      expect(s.achievements[0]).toMatchObject({ title: 'First Ten K', featured: true });
    }
  });
});
