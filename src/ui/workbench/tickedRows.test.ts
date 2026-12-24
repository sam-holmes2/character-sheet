import { describe, expect, it } from 'vitest';
import type { Quest } from '../../domain/types';
import { withTicked } from './tickedRows';

const today = '2026-12-24';
const quest = (id: string, more: Partial<Quest> = {}): Quest => ({ id, kind: 'regular', title: id, priority: 1, progress: 0, xpReward: 10, completedDates: [], ...more });
const held = ['walk', 'read', 'cook'].map((id) => ({ id, dateIso: today }));
const ids = (open: Quest[], all: Quest[]) => withTicked(open.map((q) => ({ quest: q, dateIso: today })), held, all, today).map((r) => r.quest.id);

describe('CS-552: a ticked Quest keeps its place', () => {
  const [walk, read, cook, post] = ['walk', 'read', 'cook', 'post'].map((id) => quest(id)) as [Quest, Quest, Quest, Quest];
  it('stays between its neighbours once done, or changed to not done, with a new Quest after them', () => {
    const done = quest('read', { completedDates: [today] });
    expect(ids([walk, cook, post], [walk, done, cook, post])).toEqual(['walk', 'read', 'cook', 'post']);
    const missed = quest('read', { completionStatus: { [today]: 'missed' } });
    expect(ids([walk, cook], [walk, missed, cook])).toEqual(['walk', 'read', 'cook']);
  });
  it('stays when it is due just after midnight and ticked the evening before', () => {
    const pill = quest('pill', { completedDates: ['2026-12-25'] });
    expect(withTicked([], [{ id: 'pill', dateIso: '2026-12-25' }], [pill], today)).toHaveLength(1);
  });
  it('goes when it was moved to another day or deleted', () => {
    expect(ids([walk, cook], [walk, read, cook])).toEqual(['walk', 'cook']);
    expect(ids([walk, cook], [walk, cook])).toEqual(['walk', 'cook']);
  });
});
