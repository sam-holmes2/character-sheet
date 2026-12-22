import { describe, expect, it } from 'vitest';
import { addQuest } from './actions';
import { createBlankSheet } from './blankSheet';
import { splitDoNowUpcoming } from './questSchedule';
import { quickQuest, type QuickQuestDraft } from './quickQuest';

const TODAY = '2026-03-04'; // a Wednesday
const AT_TEN = new Date(2026, 2, 4, 10, 0);
const lists = (draft: Partial<QuickQuestDraft>, at = '10:00') => {
  const input = quickQuest({ title: 'Water the plants', repeat: 'once', days: [], time: '', ...draft }, TODAY, AT_TEN);
  const { doNow, upcoming } = splitDoNowUpcoming(addQuest(createBlankSheet(TODAY), input).sheet.quests, `${TODAY}T${at}`);
  return { now: doNow.length, later: upcoming.map((i) => i.dateIso) };
};

describe('quickQuest', () => {
  it('shows a plain one-off under Now straight away', () => {
    expect(lists({})).toEqual({ now: 1, later: [] });
  });
  it('makes a one-off with a time still ahead due today, and a passed time due tomorrow', () => {
    expect(quickQuest({ title: 'Call', repeat: 'once', days: [], time: '18:00' }, TODAY, AT_TEN).dueDate).toBe(TODAY);
    expect(lists({ time: '08:00' })).toEqual({ now: 0, later: ['2026-03-05'] });
  });
  it('shows a repeating quest on its days only', () => {
    expect(lists({ repeat: 'daily' }).now).toBe(1);
    expect(lists({ repeat: 'days', days: [3] }).now).toBe(1);
    expect(lists({ repeat: 'days', days: [4] }).now).toBe(0);
  });
});
