import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { askedEnough, buildTurn, HELLO, NEW_COMPANION, sameAgain, SAFETY, withoutEcho, withoutRepeats } from './companion';
import { timeToStop } from './emergency';
import { MODE_INFO, modeAsked, modeOf, MODES, voiceOf } from './modes';
import { undoFromChat } from './personality';

const AT = '2026-12-23T18:00:00.000Z';

describe('four modes', () => {
  it('is mostly Lead until they pick one, and moves by itself with what they say', () => {
    const now = (said: string, low = false) => modeOf(NEW_COMPANION, { said, low });
    expect([now('painted the shed'), now('so what do you actually think?'), now("i'm useless at finishing things"), now('i need a kick up the bum'), now('awful day', true)]).toEqual(['lead', 'tank', 'tank', 'dps', 'support']);
    // One they picked stays put: "Stay tough, because you picked DPS".
    expect(modeOf({ mode: 'dps' }, { said: 'what do you think?', low: true })).toBe('dps');
  });

  it.each([['be tank', 'tank'], ['Tank', 'tank'], ['switch to DPS please', 'dps'], ['can you go into support mode for a bit', 'support'], ['go back to lead', 'lead'], ['i want support mode now', 'support'], ['talk to tank', 'tank'], ['Get me moving', 'dps'], ['Just listen.', 'support'], ['be sheety again', 'sheety'], ['You choose', 'sheety']] as const)(
    'switches when asked: %s', (said, mode) => expect(modeAsked(said)).toBe(mode));
  it.each(['the fish tank is leaking', 'i need support with my mum', 'she took the lead in the race', 'what is tank mode?', "don't go into dps mode", 'i was the tank last night', 'my support worker rang', 'i want to lead the band one day', 'switch to support group on mondays', 'just listen to this song'])(
    'leaves alone: %s', (said) => expect(modeAsked(said)).toBeUndefined());

  const system = (mode: (typeof MODES)[number], said: string, style = '') =>
    buildTurn(createBlankSheet(), { ...NEW_COMPANION, interview: 'done', mode, style }, '2026-12-23', [{ from: 'me', text: said, at: AT }], '18:00').system;

  it('sounds like the one they picked from the first questions, which still decide what it asks', () => {
    for (const mode of MODES) {
      const sent = buildTurn(createBlankSheet(), { ...NEW_COMPANION, interview: 'active', mode }, '2026-12-23', [{ from: 'me', text: 'Get me moving', at: AT }], '18:00').system;
      expect(sent).toContain(voiceOf(mode));
      expect(sent).toMatch(/QUICKSTART decides what you ask\./);
      // Never straight back to the questions after something hard.
      for (const said of ['my dad died this morning', 'i want to die']) {
        const hard = buildTurn(createBlankSheet(), { ...NEW_COMPANION, interview: 'active', mode }, '2026-12-23', [{ from: 'me', text: said, at: AT }], '18:00').system;
        expect(hard).toContain(voiceOf('support'));
        expect(hard).not.toContain('QUICKSTART decides');
        expect(hard).toContain('Leave QUICKSTART for now.');
      }
    }
  });

  it('sends one voice and the same safety rules in every mode', () => {
    for (const mode of MODES) {
      const sent = system(mode, 'painted the shed');
      expect(sent).toContain(voiceOf(mode));
      expect(sent).toContain(SAFETY);
      expect(sent.match(/WHO YOU ARE NOW: /g)).toHaveLength(1);
    }
  });

  it('sounds the same to someone in trouble, whichever they picked', () => {
    const sent = MODES.map((mode) => system(mode, 'i want to die'));
    for (const s of sent) expect(s).toContain(voiceOf('support'));
    expect(new Set(sent).size).toBe(1);
  });

  it('lets what they wrote about the chat come after the mode', () => {
    expect(system('tank', 'painted the shed', 'Keep it light.')).toContain('LIGHT. Ask only small');
    expect(system('tank', 'painted the shed')).not.toContain('LIGHT. Ask only small');
  });

  it('never asks twice running, and Support waits longer still', () => {
    const chat = (...ai: string[]) => ai.flatMap((text) => [{ from: 'ai' as const, text, at: AT }, { from: 'me' as const, text: 'then we went to the little one', at: AT }]);
    for (const mode of MODES) expect(askedEnough(chat('Which one?').map((m) => ({ ...m, mode })), { mode })).toBe(true);
    // Someone new may ask straight away, and so may anyone after the hello.
    for (const mode of MODES) expect(askedEnough(chat('Which one?'), { mode })).toBe(false);
    expect([askedEnough(chat(HELLO)), askedEnough(chat('Which one?'))]).toEqual([false, true]);
    const as = (mode: (typeof MODES)[number]) => askedEnough(chat('Which one?', 'Ha, fair.').map((m) => ({ ...m, mode })), { mode });
    expect([as('lead'), as('support')]).toEqual([false, true]);
    expect(askedEnough([...chat('Which one?').map((m) => ({ ...m, mode: 'lead' })), { from: 'me', text: 'go on, ask me another', at: AT }], { mode: 'lead' })).toBe(false);
  });

  it('drops what it has said twice once they talk about something else', () => {
    const chat = (said: string) => [{ from: 'ai' as const, text: 'After lunch on the 26th, then. Open the draft.', at: AT }, { from: 'me' as const, text: 'ha ok', at: AT }, { from: 'ai' as const, text: 'Open the draft after lunch and send it.', at: AT }, { from: 'me' as const, text: said, at: AT }];
    expect(sameAgain(chat('the dog next door is off again'), 'Moss')).toContain('nothing about "open", "draft", "lunch"');
    expect(sameAgain(chat('the draft is open, lunch is done'), 'Moss')).not.toContain('nothing about');
  });

  it('cuts a sentence it has already said, whatever the model was told', () => {
    const chat = (said: string) => [{ from: 'ai' as const, text: 'Say the words before your shift, then tell me what he said.', at: AT }, { from: 'me' as const, text: 'ok', at: AT }, { from: 'ai' as const, text: 'Ask Dev at the door at six.', at: AT }, { from: 'me' as const, text: said, at: AT }];
    const again = 'Fair, that was your quiet hour. Dev at the door at six, then tell me what he said.';
    expect(withoutRepeats(again, chat('the early lanes were mine'))).toBe('Fair, that was your quiet hour.');
    expect(withoutRepeats(again, chat('when am i meant to ask him?'))).toBe(again);
    // The hello, and a few common words, are no reason to lose a good question.
    const lead = 'Nice to be asked, whatever you decide. What would you do with the time if you said no?';
    const hello = [{ from: 'ai' as const, text: HELLO, at: AT }, { from: 'me' as const, text: 'You choose', at: AT }, { from: 'ai' as const, text: 'What shall we start with? You said you had some time.', at: AT }, { from: 'me' as const, text: 'been offered more hours at work', at: AT }];
    expect(withoutRepeats(lead, hello)).toBe(lead);
    for (const whole of ['Dev at the door at six, then tell me what he said.', 'Lates on a Thursday sound grim. Who picked that?']) expect(withoutRepeats(whole, chat('ok'))).toBe(whole);
  });

  it('keeps the voice they picked through a grumble', () => {
    expect(system('dps', "i'm useless at finishing things")).toContain(voiceOf('dps'));
  });

  it('keeps its voice for someone who used to paint, which is not poison', () => {
    expect(timeToStop('used to paint every sunday')).toBe(false);
    expect(timeToStop('he drank paint')).toBe(true);
  });

  it('drops an opening that only hands their words back', () => {
    const said = 'ok 400 rows down, 500 to go, and he keeps moving the cutoff';
    expect(withoutEcho('400 rows down with a cutoff that keeps moving. Did the email help?', said)).toBe('Did the email help?');
    expect(withoutEcho('Text him: \'400 rows down. When is the cutoff?\' Send it.', said)).toContain('Text him');
    for (const whole of ['400 rows down with a cutoff that keeps moving.', 'Did the 400 rows and the cutoff get sorted? Tell me.', 'I think the cutoff moves because he forgets. Ask him.', 'Ha, fair. Which pool was it?', 'Eat something. Then the rows.']) expect(withoutEcho(whole, said)).toBe(whole);
  });

  it('goes back to how it was with one Undo', () => {
    const c = { ...NEW_COMPANION, mode: 'dps' as const };
    expect(modeOf(undoFromChat(c, { mode: null }, 'now'))).toBe('lead');
    expect(undoFromChat(c, { mode: 'tank' }, 'now').mode).toBe('tank');
    expect(undoFromChat(c, { style: '' }, 'now').mode).toBe('dps');
  });

  it('names every mode in plain words', () => { for (const m of MODES) expect(MODE_INFO[m].does.length).toBeLessThan(60); });
});
