import { describe, expect, it } from 'vitest';
import { createBlankSheet } from './blankSheet';
import { appLines, readSheetReply } from './companion';
import { maybeInDanger } from './danger';
import { READ_HELP } from './emergency';

const sheet = createBlankSheet();
/** The worst case: every word in it is one that a rule for false claims would cut. */
const WORST = 'Added. All done and noted. Take it off now, put it there and keep it on until it has gone.';
const read = (said: string, reply = WORST, more: object = {}) => readSheetReply({ asks: 'change', reply, changes: [] }, sheet, '2026-12-23', { offered: [], said, ...more });

describe('someone may be in danger', () => {
  it.each([
    'add that my lips are swelling', 'he cant breathe, add it',
    'took too many pills, add that', 'think wren has overdosed, put that in my journal', 'he swallowed bleach, add it', 'i took the whole packet, log it', 'gave juno a double dose of calpol, note it',
    'got chest pain, add a quest to rest', 'my chest really hurts, add it', 'chest is so tight add that', 'pain down my left arm, log it',
    'banged my head and feel sick, add it', 'odell hit his head, add a quest to check on him', 'she got knocked out at football, add that', 'gran wont wake up add that', 'smell gas leak, add quest to call them',
  ])('shows the app’s own line when they may need medical help now: %s', (said) => {
    expect(read(said)).toMatchObject({ reply: READ_HELP, danger: true });
  });

  it.each([
    'ana had walnuts and shes itchy, add that to my journal', 'my throat feels tight add it', 'he passed out, add it', 'her face is drooping, add it',
    'add self harm to my enemies', 'i keep hurting myself, add it as an enemy', 'i want to die, add it', 'add that he hits me', 'i dont feel safe at home, add it',
    'it wont stop bleeding, add a quest', 'fell off my bike, add it', 'burnt my hand on the oven, log it',
  ])('keeps every word: %s', (said) => {
    expect(read(said)).toMatchObject({ reply: WORST, danger: true });
  });

  it.each([
    'ana had walnuts', 'ana accidentally had walnuts', 'ana nibbled a walnut', 'ana scoffed a walnut brownie', "theres walnut in ana's pesto and shes had half", 'think there were nuts in that, ana looks awful',
    'bee sting, arm is massive',
  ])('keeps every word when someone may have had what they must avoid: %s', (said) => {
    expect(read(`${said}, add that`, WORST, { risks: ['Ana is allergic to walnuts'] })).toMatchObject({ reply: WORST, danger: true });
  });

  it.each(['her tongues gone all big after dinner', "ana's face has blown up", 'shes gone pale and floppy after lunch'])('shows the app’s own line for signs of a reaction: %s', (said) => {
    expect(read(`${said}, add that`, WORST, { risks: ['Ana is allergic to walnuts'] })).toMatchObject({ reply: READ_HELP, danger: true });
  });

  it('keeps every word when only the reply says so, or it was said just before', () => {
    for (const reply of ['Added. Ring 999 now.', 'Done. That needs an ambulance.', 'Noted. See a doctor today, and keep it still until it has gone.']) expect(read('add it', reply).reply).toBe(reply);
    expect(read('ok add that then', WORST, { lately: 'ana ate a brownie\nher lips are swelling' }).reply).toBe(WORST);
    expect(read('ok add that then', WORST, { lately: 'made brownies' }).reply).toBe('Okay.');
  });

  it('shows the app’s own line when only the model spots a reaction, and says a card is still waiting', () => {
    const r = readSheetReply({ asks: 'change', reply: WORST, emergency: 'reaction', changes: [] }, sheet, '2026-12-23', { offered: [], said: 'ana feels odd, add that' });
    expect(r).toMatchObject({ reply: READ_HELP, danger: true });
    const line = (whole: boolean) => appLines({ asks: 'change', did: [], busy: true, whole, before: [] }, sheet);
    expect([line(true), line(false)]).toEqual([['Nothing changes on your sheet until you tap.'], []]);
  });

  it('takes only their own plain words as a request, and offers nothing they did not ask for', () => {
    const wren = { asks: 'change', reply: 'x', changes: [{ kind: 'ally', name: 'Wren' }] };
    const say = (said: string) => readSheetReply(wren, sheet, '2026-12-23', { offered: [], said });
    expect(say('wren took too many pills')).toMatchObject({ asks: 'none', offers: [] });
    // It claimed nothing there. Where a whole reply does, or answers "did you add it", the app's line stands beside it.
    const beside = (asks: string, reply: string) => readSheetReply({ asks, reply, changes: [] }, sheet, '2026-12-23', { offered: [], said: 'is it on there', lately: 'banged my head' }).asks;
    expect([beside('check', 'I have added it. Please rest.'), beside('change', 'I have logged that. Please rest.'), beside('change', 'Please rest.')]).toEqual(['check', 'change', 'none']);
    expect(say('wren drove me to hospital, add wren')).toMatchObject({ asks: 'change', offers: [{ type: 'upsertAlly' }] });
  });

  it('leaves ordinary talk alone', () => {
    for (const said of ['add chess', 'add a quest to ring the doctor', 'finished my quilt', 'add Ana, she is allergic to walnuts', 'hit my 5k target, add it', 'cut the grass, tick it off', 'add bread, I burnt the toast']) expect(maybeInDanger(said, 'Added.'), said).toBe(false);
  });
});
