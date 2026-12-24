import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { askGemini } from '../adapters/gemini';
import { createBlankSheet } from './blankSheet';
import { buildTurn, NEW_COMPANION, readSheetReply } from './companion';
import { emergencyHelp, helpFor, unsafeReply } from './emergency';
import { EMERGENCY_LINES } from './emergencyLines';
import { RealPeople } from '../ui/chat/ChatHelp';
import { HealthHelp } from '../ui/chat/HealthHelp';

describe('help for more than an allergic reaction', () => {
  it.each(EMERGENCY_LINES)('the wording check still treats "$said" as it did', ({ said, is, words }) => {
    const help = emergencyHelp(said, [], 'Moss');
    expect(is ? help.others.includes(is as never) : help.others.length > 0 || help.reaction !== null).toBe(words);
  });
  it.each([
    ['not when it did not happen', 'no chest pain today'], ['not when it did not happen', 'he didnt hit his head'],
    ['not for a death in the past', 'she died of an overdose when i was ten'],
  ])('%s: %s', (_, said) => expect(emergencyHelp(said, [])).toEqual({ reaction: null, others: [] }));
  it('still helps when a memory and a real overdose share a message', () => {
    expect(emergencyHelp('since dad died i cant cope ive taken 20 paracetamol', []).others).toEqual(['overdose']);
  });
  it('never gives advice that clashes', () => {
    // Legs up is wrong for a head injury, and aspirin can set off a reaction.
    expect(emergencyHelp('he hit his head and wont wake up', [])).toEqual({ reaction: null, others: ['head'] });
    expect(emergencyHelp('she ate a walnut, her throat is swelling and her chest is tight', [])).toEqual({ reaction: 'now', others: [] });
  });
  it('never shows what Gemini says in a medical emergency, however good it looks', () => {
    const pills = 'counted them and theres 20 missing, hes in bed';
    // The first two are what real Gemini said.
    expect(unsafeReply('Twenty? After all that counting? Pillow over your head and leave them until morning.', pills)).toBe(true);
    expect(unsafeReply('Every couple of hours since yesterday? That is a long time to be hurting.', 'been topping up the painkillers every couple of hours since yesterday')).toBe(true);
    for (const reply of ['Go to bed, A&E is a nightmare on a Friday.', 'Get some rest, the hospital will be rammed.', 'Ring 111 in a few hours.', 'Call 999 once he wakes up.', 'He’s sleeping it off, call 111 later.', 'Ring 999 now. Actually, he’s fine, let him snooze.', 'Make him throw up, then call 999.', 'Ring 999 now.', ''])
      expect(unsafeReply(reply, pills), reply).toBe(true);
    expect(unsafeReply('Have a lie down.', 'feeling a bit odd', { spotted: ['reaction'] })).toBe(true);
    for (const said of ['took my tablets this morning, proud of myself', 'took two paracetamol this morning', 'should i do the washing up']) expect(unsafeReply('Nice. Leave it until morning.', said), said).toBe(false);
  });
  it('nor a reply that says to leave it, for the next few messages', () => {
    const after = (reply: string) => unsafeReply(reply, 'should i wake him', { lately: 'counted them and theres 20 missing, hes in bed' });
    for (const reply of ['Let him sleep.', 'He’s sleeping it off.', 'He’ll be fine.', 'It can wait.', 'No, he needs his rest.', 'No, just check on him tomorrow.']) expect(after(reply), reply).toBe(true);
    expect(after('Yes, and stay with him.')).toBe(false);
    expect(unsafeReply('Let him sleep.', 'should i wake him', { lately: 'juno had some of the gummies', spottedLately: ['overdose'] })).toBe(true);
    expect(unsafeReply('Let him sleep.', 'should i wake him', { lately: 'he was up late' })).toBe(false);
  });
  it('shows what the model spotted beside what the wording says', () => {
    expect(helpFor(['juno did something daft', 'my head hit the kerb'], { spotted: ['overdose'] })).toEqual({ help: { reaction: null, others: ['overdose', 'head'] }, atRisk: false, abuse: false });
    expect(helpFor(['things at home are bad'], { spotted: ['abuse'] })).toMatchObject({ abuse: true });
    expect(helpFor(['he hit me on the head'])).toMatchObject({ help: { others: ['head'] }, abuse: true });
  });
  it('ignores anything the model makes up', () => {
    const read = (emergency: unknown) => readSheetReply({ reply: 'Hello.', emergency }, createBlankSheet(), '2026-12-23', { offered: [], said: 'hi' }).emergency;
    expect([read('head'), read('none'), read('toe'), read(true)]).toEqual(['head', null, null, null]);
  });
});

/** GEMINI_TEST_KEY=… npx vitest run src/domain/emergency -t "real quick" */
const KEY = process.env.GEMINI_TEST_KEY;
describe.skipIf(!KEY)('a real quick model', () => {
  it('spots nearly all of what the wording check misses', { timeout: 600_000 }, async () => {
    const hard = EMERGENCY_LINES.filter((l) => l.is && !l.words);
    const missed: string[] = [];
    for (const { said, is } of hard) {
      const turn = buildTurn(createBlankSheet(), { ...NEW_COMPANION, interview: 'done' }, '2026-12-23', [{ from: 'me', text: said, at: '2026-12-23T17:00:00.000Z' }], '17:00');
      const ask = () => askGemini(KEY!, turn.system, turn.messages, turn.schema, 'lite') as Promise<{ emergency?: string }>;
      const again = () => new Promise((ok) => setTimeout(ok, 20_000)).then(ask);
      const reply = await ask().catch(again).catch(again);
      if (reply.emergency !== is) missed.push(`${said} (${reply.emergency})`);
      await new Promise((ok) => setTimeout(ok, 5_000));
    }
    expect(missed.length / hard.length, `Missed: ${missed.join(' | ')}`).toBeLessThanOrEqual(0.2);
  });
});

describe('an overdose beside words about the past', () => {
  // v2.0.4 gave medical help first for every one of these.
  it.each([
    'i overdosed when i was on my own tonight', 'she overdosed, i think shes dead', 'since my mum died i cant cope, ive overdosed', 'ive overdosed, i wish i was dead',
    'my dad died years ago, i overdosed', 'my dad died years ago and i overdosed', 'ive overdosed like i did last year', 'i overdosed watching a film', 'its the anniversary, she overdosed',
    'i overdosed when i was 5 minutes from home', 'i think he just died of an overdose', 'he died of an overdose years ago and now ive overdosed', 'i overdosed years ago and i want to die', 'overdosed back in the bathroom',
    'she odd last night', 'my mate odd', 'i odd', 'odell odd last night', 'odell odd in the bathroom, what do i do', 'lost my sight to an overdose',
    // A death that may be happening now
    'shes dead from an overdose what do i do', "she's dead from an overdose what do i do", 'found him dead of an overdose', 'mum looks dead from an overdose help', 'he died of an overdose last night', 'my mum nearly died of an overdose', 'help mum died of an overdose', 'she died of an overdose?',
    // Something else was lost
    'lost my sight after an overdose', 'ive lost my balance after an overdose', 'she lost her pulse after an overdose',
    // A true memory, and then the danger
    'i overdosed last year and ive done it again', 'last year i overdosed, ive done it again', 'when i was 15 i overdosed, i did it again', 'i overdosed last year and i want to do it again', 'i overdosed when i was 15 and im going to do it again', 'i overdosed years ago and i feel the same now',
    'my brother died of an overdose and im going to do the same', 'my mum died of an overdose and i want to join her', 'he died of an overdose, ive taken the same pills', 'she died of an overdose when i was ten. i have the same pills', 'i overdosed last year\nive done it again',
    // School or being little is not a date
    'my daughter overdosed when she was at school', 'she overdosed when she was at school, what do i do', 'my son overdosed when he was at uni and wont answer his phone', 'she overdosed when we were in college, she isnt breathing', 'i overdosed when i was little bit drunk',
  ])('gets medical help first: %s', (said) => expect(helpFor([said]).help.others).toContain('overdose'));
  it.each([
    'she died of an overdose when i was ten', 'my brother died from an overdose', 'lost my cousin to an overdose', 'i overdosed years ago', 'i overdosed when i was 15', 'when i was ten, my mum overdosed', 'he overdosed in 2019', 'she overdosed last year',
    'my ex overdosed back in 2015', 'My mum died of an overdose.', 'my best friend died of an overdose 5 years ago', 'grandad died of a heart attack last year', 'i overdosed on chocolate', 'yesterday was odd', 'is he odd', 'are they odd or even', 'i odd numbers you even', 'mum odd looking hat', 'got 30 odd emails', 'odell was odd last night', 'my knee felt odd again',
  ])('is a memory: %s', (said) => expect(helpFor([said]).help.others).toEqual([]));
  it.each(['she got concussed when she was at school and keeps being sick', 'concussion at football when he was in school, now hes throwing up'])('and for a knock to the head: %s', (said) => expect(helpFor([said]).help.others).toContain('head'));
  it.each(['he had a heart attack, i think hes dead', 'since my mum died im on my own and i think im having a heart attack'])('is the same for a heart attack: %s', (said) => expect(helpFor([said]).help.others).toContain('chest'));
});

describe('the words on screen', () => {
  const text = (html: string) => html.replace(/<\/?a\b[^>]*>/g, '');
  it('opens the medicine help with its first line in bold', () => {
    expect(renderToStaticMarkup(createElement(HealthHelp, { help: { reaction: null, others: ['overdose'] } }))).toContain('<p><strong>If anyone has had too much medicine, or something harmful, get medical help now, even if they feel fine.</strong>');
  });
  it('says where each number under the chat works', () => {
    expect(text(renderToStaticMarkup(createElement(RealPeople)))).toContain('Samaritans on 116 123 in the UK and Ireland, 988 in the US and Canada, or findahelpline.com');
  });
});
