import { describe, expect, it } from 'vitest';
import { createBlankSheet } from '../../domain/blankSheet';
import { EMPTY_DRAFT, readDraft, starterSheet } from '../../domain/starter';
import { questSaid } from './QuestSaid';

const TODAY = '2026-12-24';

describe('a Quest whose words also say when', () => {
  it('repeats, or falls on its day, at its time', () => {
    expect(questSaid('eat lunch every day at 1pm', undefined, TODAY)).toMatchObject({ kind: 'regular', title: 'Eat lunch', dueTime: '13:00', nextDue: TODAY, recurrence: { freq: 'daily', interval: 1 } });
    expect(questSaid('call mum sunday 6pm', undefined, TODAY)).toMatchObject({ kind: 'side', title: 'Call mum', dueTime: '18:00', dueDate: '2026-12-27' });
  });

  it('leaves words that say nothing about when, and words they asked to keep', () => {
    for (const plain of ['', '  ', 'Repair the bike', 'read 20 minutes', 'read 1984', 'plan the 5 day trip']) expect(questSaid(plain, undefined, TODAY)).toBeNull();
    expect(questSaid('watch Friday Night Lights', 'watch Friday Night Lights', TODAY)).toBeNull();
    // Changing the words after that reads them afresh.
    expect(questSaid('watch Friday Night Lights at 8pm', 'watch Friday Night Lights', TODAY)).not.toBeNull();
  });

  it('never makes a plan with a time out of words about being in danger', () => {
    for (const said of ['kill myself tonight at 9pm', 'end it all tomorrow at 9pm']) expect(questSaid(said, undefined, TODAY), said).toBeNull();
    // Milder signs show help but are still an ordinary Quest.
    expect(questSaid('buy antihistamines tomorrow at 5pm', undefined, TODAY)).toMatchObject({ dueTime: '17:00' });
  });

  it('keeps the words as typed when a phone keyboard has put a space after them', () => {
    const typed = 'eat lunch every day at 1pm ';
    for (const [text, kept] of [[typed.trim(), typed], [typed, typed.trim()]]) expect(questSaid(text, kept, TODAY)).toBeNull();
  });

  it('loses none of the words that are not about when', () => {
    expect(questSaid('ring the bank tomorrow, note: ask about the fee', undefined, TODAY)).toMatchObject({ title: 'Ring the bank, note: ask about the fee', dueDate: '2026-12-25' });
    expect(questSaid('p1 ring the bank tomorrow', undefined, TODAY)?.title).toMatch(/p1/i);
  });

  it('sets nothing when the words hold two times, or a time that is not when to do it', () => {
    for (const said of ['take pills at 8am and 8pm', 'meds twice a day at 8am and 8pm', 'work 9am to 5pm tomorrow', 'work 9-5pm tomorrow', 'no phone after 9pm', 'home before 10pm friday', 'no snacks until 12:30', 'pills 08:00 and 20:00 every day', 'meds at 8 and 8pm', 'pills at 8am and at night', 'twice a day take meds at 8am', 'drops 3 times a day at 9am', 'meds 8am & 8pm']) {
      expect(questSaid(said, undefined, TODAY), said).toBeNull();
    }
    expect(questSaid('finish essay by 5pm friday', undefined, TODAY)).toMatchObject({ title: 'Finish essay', dueTime: '17:00', dueDate: '2026-12-25' });
  });

  it('goes on a first sheet, and the choice to keep the words survives a restart', () => {
    const quest = 'eat lunch every day at 1pm';
    const sheet = starterSheet(createBlankSheet(TODAY), { ...EMPTY_DRAFT, quest }, TODAY, new Date(2026, 11, 24, 9), questSaid(quest, undefined, TODAY));
    expect(sheet.quests).toMatchObject([{ title: 'Eat lunch', dueTime: '13:00', nextDue: TODAY }]);
    const draft = { ...EMPTY_DRAFT, quest, asTyped: quest };
    expect(readDraft(JSON.stringify(draft))).toEqual(draft);
  });
});
