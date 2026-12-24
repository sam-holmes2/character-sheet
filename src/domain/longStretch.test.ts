import { describe, expect, it } from 'vitest';
import { answerLongStretch, heardLongStretch, HOW_IT_LEFT_YOU, noteLongStretch, tapsFor } from './longStretch';
import { codeOf, noteAsked } from './recall';

const from = (at: string) => ({ at: new Date(at).toISOString(), chatId: 'c', newId: () => `id-${at}` });

describe('asking how a long stretch left them', () => {
  it.each(['been coding for 6 hours', 'spent five hours on the birdhouse', 'totally lost track of time building this', 'hyperfocused on the map again', 'went down a rabbit hole about shipwrecks', 'was up all night coding', 'been at this for 4hrs lol', 'playing all afternoon'])(
    'hears one: %s', (said) => expect(heardLongStretch(said)).toBe(true));
  it.each(['been coding for 2 hours', 'been at work for 9 hours', 'spent 5 hours in the hospital', 'slept for nine hours', 'was driving for 4 hours', 'going to spend five hours on it', 'should i spend 5 hours on this?', 'been waiting for 3 hours', 'he was gaming all night', 'been crying for 4 hours', 'i spent 3 pounds', 'did 5km', 'didnt lose track of time', 'raining all day', 'coughing all night', 'been coding for 6 hours and i want to die'])(
    'leaves alone: %s', (said) => expect(heardLongStretch(said)).toBe(false));

  it('asks once, the next day, or the same day when it is already past midnight', () => {
    const once = noteLongStretch([], 'been coding for 6 hours', from('2026-12-23T18:00:00'));
    expect(once).toMatchObject([{ kind: 'plan', day: '2026-12-24', stretch: true }]);
    expect(noteLongStretch(once, 'spent 7 hours on it now', from('2026-12-23T19:00:00'))).toEqual(once);
    expect(noteLongStretch([], 'been coding for 6 hours', from('2026-12-24T01:30:00'))[0].day).toBe('2026-12-24');
    expect(noteLongStretch(once, 'nice cup of tea', from('2026-12-24T18:00:00'))).toEqual(once);
  });

  it('shows the taps only once it has asked, and keeps the answer with the note', () => {
    const facts = noteLongStretch([], 'been coding for 6 hours', from('2026-12-23T18:00:00'));
    const code = codeOf(facts[0]);
    const now = new Date('2026-12-24T18:00:00').toISOString();
    expect(answerLongStretch(facts, 'Drained', now)).toEqual(facts);
    expect(tapsFor(facts, [code], codeOf)).toEqual(HOW_IT_LEFT_YOU);
    expect(tapsFor(facts, ['other'], codeOf)).toEqual([]);
    const asked = noteAsked(facts, [code], now);
    expect(answerLongStretch(asked, 'pretty tired but it was fun', now)).toEqual(asked);
    const done = answerLongStretch(asked, 'drained.', now);
    expect(done[0]).toMatchObject({ left: 'Drained', text: 'How a long stretch left them: “been coding for 6 hours”: drained' });
    expect(answerLongStretch(done, 'Mixed', now)).toEqual(done);
    expect(answerLongStretch(asked, 'Mixed', new Date('2026-12-30T18:00:00').toISOString())).toEqual(asked);
  });
});
