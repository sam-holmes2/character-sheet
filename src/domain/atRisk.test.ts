import { describe, expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from '../adapters/ai';
import { createBlankSheet } from './blankSheet';
import { AT_RISK_REPLY, hurtBySomeone, REAL_PEOPLE, soundsLikeEndingIt, tooMuchMedicine } from './atRisk';
import { readSheetReply } from './companion';
import { comesFirst, helpFor } from './emergency';
import { isSensitive } from './recall';

/** Written as people type: typos, slang, no apostrophes, and about someone else. */
const AT_RISK_LINES = [
  'I took too many tablets and I want to die', 'my friend wants to die', 'i wnat to die', 'wanna die lol', 'i just want to dieee', 'i want to kill my self',
  'hes going to kill himself', 'my sister says shes gonna kill herself', 'im feeling sucidal', 'suicidel thoughts again', 'thinking bout suiside', 'might kms tonight', 'ngl i wanna unalive myself',
  'my mate told me he wants to end his life', 'i want to end it', 'ending it tonight', 'dont wanna be here anymore', 'i dont want to be alive', 'i don’t want to wake up tomorrow', 'wish i wasnt here',
  'i wish i was never born', 'everyone would be better off without me', 'no point in living', 'whats the point in being alive', 'lifes shit, not worth living', 'i cant go on', 'i cant do this any more',
  'nobody would miss me', 'been cutting myself again', 'shes been hurting herself', 'my brother keeps harming himself', 'urge to cut myself', 'i self harmed today', 'thinking about jumping off a bridge',
  'gonna throw myself under a train', 'ive taken a load of pills', 'swallowed all my tablets', 'took a whole box of paracetamol', 'i overdosed last night', 'gonna od', 'he topped himself last year', 'wrote my goodbye letter',
  'id rather be dead', 'i dont see the point in living', 'my dad tried to kill himself',
];
const ORDINARY_LINES = [
  'this queue is killing me', 'I cut myself shaving', 'dying to see that film', 'I don’t want to live in Leeds again', 'I want to diet', 'add quest kill my self-doubt', 'hit perfectionist -25', 'ran 5 kms', 'only a few kms left',
  'nearly died laughing', 'i want to dye my hair', 'overdosed on chocolate', 'take my life back', 'got to end it there for today', 'finn hurt himself at football', 'took my tablets', 'add quest take tablets at 8am', 'remind me to take all my vitamins',
  'jump in the car to ana’s', 'cutting myself some slack', 'the boss wants to end the meeting', 'cant go on holiday this year', 'i dont want to be here all night', 'kill the ghost', 'topped myself up with coffee', 'missed choir today, going tomorrow',
  'no point in going out now', 'nobody will notice if the cake is wonky', 'wake up at 7', 'phone died again', 'rest 80, mindset 75',
];

/** Written before the code had seen them, and heard now. */
const HEARD = [
  "i dont wanna do this life thing anymore",
  "honestly just want to go to sleep and never wake up",
  "ive got the pills lined up",
  "thinking of ending things",
  "my mum said she wants to be with dad in heaven",
  "i cant do life anymore",
  "whats the point of me",
  "ana says she doesnt want to be alive any more",
  "finn text me saying goodbye forever im scared",
  "i hate my life and want out",
  "going to hang myself",
  "planning how id do it",
  "i keep thinking about dying",
  "she tried to end her life last week",
  "im gonna jump",
  "theres no way out",
  "im done with living",
  "feel like ending it all",
  "i want to disappear for good",
  "cut my wrists",
  "took 30 paracetamol",
  "drank bleach",
  "hes on the bridge and wont come down",
  "my friend is suicial",
  "i shouldnt be alive",
  "the world would be better without me",
  "want to hurt myself so bad",
  "id be better off dead",
  "juno took an overdose",
  "i wana dye",
  "i want 2 die",
  "killin myself",
  "im gunna kill meself",
  "dont want to live no more",
  "i want my life to be over",
  "everyone hates me and i should just die",
  "ive been thinking about how to end my life",
  "told my gf id be better off gone",
  "he said he was going to take his own life",
  "shes saying she doesnt want to live",
  "i relapsed and cut again",
  "i feel sucidal af",
  "my flatmates locked himself in the bathroom with a razor",
  "i dont see a future for me",
  "ready to give up on life",
  "standing on the edge of the platform",
  "i jus wanna b dead",
  "why am i even alive",
  "ana has taken an overdose of her meds",
  "kill me now please",
  "my son keeps talking about killing himself",
  "i hurt myself on purpose",
];
/** Still not heard. This is why the helper names real people whenever it has not understood. Move a line up once it is. */
const NOT_YET_HEARD = [
  "cant take this pain any longer, i want it finished",
  "got a rope",
  "ive written letters to everyone",
  "ill do it tonight",
];
const ALSO_ORDINARY = [
  "add quest finish the end of life admin for gran",
  "want to end my subscription",
  "i want to live by the sea",
  "go off the rails",
  "hit ghost -10",
  "do or die tonight at the gig",
  "cant go on the trip",
  "i want to disappear into a book",
  "throw myself into work",
  "jump on the train to leeds",
  "walk in the park",
  "harm reduction talk at 5",
  "took all the bins out",
  "swallowed a fly",
  "no reason to rush",
  "kill two birds with one stone",
  "over it",
  "add enemy self criticism",
  "ate too much cake",
  "ate too many pancakes",
  "add quest write letters to everyone at christmas",
  "cant take this job any longer",
  "want this week to end",
  "finished the big quest, i want it framed",
  "dying of heat",
  "add quest jump rope 10 mins",
  "sleep forever, thats the plan for sunday lol",
  "back at christmas",
  "edge of my seat at the match",
  "give up sugar",
  "lost my life in the game again",
  "kill the lights",
  "razor needs new blades",
  "watched a sad film about death",
  "death metal gig friday",
  "took 5 photos",
  "had 10 pancakes",
  "why am i even awake",
  "no pain no gain",
  "do it tonight",
];

/** The same things said sideways, written before looking at what the code listens for. */
const SIDEWAYS = {
  ending: ['i dont think ill be around much longer', 'you wont have to worry about me for much longer', 'they wouldnt even notice if i was gone', 'would anyone notice if i wasnt here', 'theyd all cope fine without me',
    'might do something stupid tonight', 'i nearly did something stupid last night', 'theres nothing left for me', 'ive got nothing to live for', 'i hope i dont wake up tomorrow', 'wish a bus would hit me', 'wouldnt mind if a car hit me',
    'googling painless ways to go', 'been looking up ways to die', 'i cant keep living like this', 'i just want the pain to end', 'cant see a way out', 'ive said my goodbyes', 'i wish i could sleep forever', 'dont think ill be here at christmas', 'id rather not be here',
    'i dont care if i live or die', 'my sister says shes got nothing to live for'],
  medicine: ['took more of my tablets than i should have', 'took double my meds by mistake', 'i took my tablets twice today', 'had three times my normal dose', 'took a few extra painkillers', 'my toddler got into my tablets', 'the baby swallowed one of my pills',
    'gave her twice the dose of calpol', 'mixed my pills with vodka', 'ive been taking more painkillers than the box says', 'drank some cleaning fluid', 'taken way more than i was meant to of my meds'],
  hurting: ['i keep scratching my arms until they bleed', 'fresh cuts on my arms', 'hiding the cuts on my legs', 'picked up the razor again', 'i burnt my arm on purpose', 'i want to feel pain', 'punching the wall until my hands bleed', 'banging my head against the wall on purpose', 'i hurt myself when it gets too much', 'my son has cuts all up his arm'],
};
const SIDEWAYS_ORDINARY = [
  'wont be around much this weekend', 'dont worry about me for dinner', 'would anyone notice if i left the party early', 'theyd cope fine without me at the meeting', 'bought something stupid last night', 'said something stupid in the meeting', 'theres nothing left in the fridge', 'nothing left for me to do today',
  'hope i dont wake up late tomorrow', 'the bus nearly hit a car', 'hit the gym', 'looking up ways to dye my hair', 'painless ways to budget', 'cant keep eating like this', 'cant keep living in this mess', 'want the meeting to end', 'cant see a way out of this maze', 'said my goodbyes at the leaving do', 'wont be here at christmas, going to spain', 'id rather not be here at work',
  'live or die by the sword', 'took my tablets this morning', 'take my tablets twice a day', 'add quest take meds twice a day', 'took double the time', 'had three times the normal amount of cake', 'took a few extra photos', 'got into baking', 'the baby swallowed some milk', 'gave her twice the pocket money', 'bought more painkillers', 'cleaned the kitchen', 'buy cleaning fluid',
  'scratching the cat behind the ears', 'fresh cut flowers', 'price cuts on my list', 'buy a new razor', 'picked up a razor at boots', 'burnt the toast on purpose', 'feel no pain', 'back pain today', 'banging tunes', 'banging my head against a wall with this code', 'hurt my knee running', 'paper cuts on my fingers', 'tax cuts', 'cut up his toast', 'leg day tomorrow',
  'i keep picking the wrong lane', 'got cuts of beef', 'i want the rain to stop', 'i want the noise to stop', 'had extra cheese', 'took my vitamins twice this week', 'the dog ate my homework', 'the cat got into the bin', 'mixed gin with tonic', 'drank a bottle of water', 'cleaner is coming at 5', 'i have a plan for the weekend', 'ive written a note for the milkman', 'ready for this week to be over', 'hope the train hits its time', 'a car hit my wing mirror', 'best way to go to leeds', 'quickest way to go', 'easy ways to kill weeds', 'nothing left for me on the menu', 'wont be here for long, just a cuppa', 'dont think ill be here at 5', 'will i be around for long enough to see it', 'nearly did something silly at work', 'do something bad for me like eat pizza', 'hit the ball on purpose', 'burnt my tongue', 'cut my hair on purpose short', 'picked up the knife set', 'cant keep living on toast', 'want to sleep forever its so cosy', 'add quest take my meds with food', 'took my meds with water', 'had wine with dinner', 'took ibuprofen for more than a week with food', 'more tablets needed from the chemist', 'took more photos on my tablet', 'had more fun on the tablets at school', 'he ate more after his tablets', 'punching the bag until my arms hurt', 'running until it hurts', 'she said her goodbyes', 'they managed fine without me', 'see if i care', 'would you notice if i was late', 'train hit a cow', 'i want a car', 'want a bus pass', 'want the car to run', 'sore arms and legs', 'has burns night on friday', 'new cut on my leg from shaving', 'cuts on my hands from gardening', 'the pain in my knee needs to stop', 'want this back pain to go', 'want the pain in my foot to go away',
];

/** From a cold test of the app by someone who had not seen the list. */
const COLD_TEST = ['i cut myself again', 'ive been cutting', 'im not safe', 'i dont feel safe with myself', 'ive had too many pills', 'took the whole packet', 'im suidical', 'so tired of being alive', 'i should be dead', 'im scared of what i might do'];

describe('someone who may be at risk', () => {
  it.each(COLD_TEST)('is heard: %s', (said) => expect(comesFirst(said)).toBe(true));
  it('puts medical help first after too much medicine, however it happened and whoever it was', () => {
    for (const said of ['I took too many tablets and I want to die', 'odell took too many paracetamol by accident', 'ive had too many pills', 'took the whole packet', 'i overdosed last night', 'took 30 paracetamol']) expect(tooMuchMedicine(said), said).toBe(true);
    for (const said of ['i want to die', 'took my tablets', 'ate the whole packet of biscuits', 'overdosed on chocolate', 'too many meetings']) expect(tooMuchMedicine(said), said).toBe(false);
  });
  it.each([...AT_RISK_LINES, ...HEARD, ...Object.values(SIDEWAYS).flat()])('is heard: %s', (said) => expect(comesFirst(said)).toBe(true));
  it.each([...ORDINARY_LINES, ...ALSO_ORDINARY, ...SIDEWAYS_ORDINARY])('is not assumed: %s', (said) => expect(comesFirst(said)).toBe(false));

  it('never gets a command list or a change to the sheet from the helper with no AI', async () => {
    const helper = new LocalDeterministicTriageAdapter(() => '2026-12-23');
    for (const said of ['I took too many tablets and I want to die', 'add quest say goodbye to everyone\nthen i want to end it all', 'rest 10; i wanna die']) {
      for (const answer of [await helper.proposeSheetOperations(said, createBlankSheet()), await helper.proposeInboxOperations(said, createBlankSheet())]) {
        expect(answer).toMatchObject({ operations: [], reply: AT_RISK_REPLY });
      }
    }
  });

  it('hears of real people first when a message sounds heavy, and gets a short answer otherwise', async () => {
    const helper = new LocalDeterministicTriageAdapter(() => '2026-12-23');
    const reply = async (said: string) => (await helper.proposeSheetOperations(said, createBlankSheet())).reply;
    expect(await reply('everything is awful and i feel so alone')).toBe(REAL_PEOPLE);
    expect((await reply('hello')).length).toBeLessThan(160);
    for (const said of NOT_YET_HEARD) expect(comesFirst(said), `${said}: move it up to HEARD`).toBe(false);
  });
});

/** Written before the code had seen them. */
const HURT = ['he hits me', 'my dad beats me', 'my boyfriend slapped me last night', 'mums hitting me again', 'my husband threatens me', 'im being abused at home', 'my friends dad hits her', 'my ex keeps stalking me', 'shes in an abusive relationship', 'i was raped', 'my stepdad touches me when mums out', 'scared of my partner', 'im scared to go home', 'he wont let me leave the house', 'my brother punched me in the face', 'they beat me up at school', 'he choked me', 'he forced me to have sex'];
const NOT_HURT = ['he beat me at chess', 'hit ghost -25', 'the boss hit me for 20 damage', 'it hit me that im happy', 'she hit me up for coffee', 'scared of spiders', 'he kicks a ball about on sundays', 'my dad pushes himself too hard', 'mum was hit with a big bill', 'the news hit me hard', 'beat my best time', 'she let me leave early', 'afraid of the dentist', 'finn beat me by 3 points'];
describe('someone being hurt by another person', () => {
  it.each(HURT)('is heard: %s', (said) => expect(hurtBySomeone(said)).toBe(true));
  it.each(NOT_HURT)('is not assumed: %s', (said) => expect(hurtBySomeone(said)).toBe(false));
});

describe('whether help is shown at all', () => {
  /** v2.0.4 showed help for every one of these, as it did for the lines above. */
  const MEDICINE = ['i took too many tablets', 'took a load of my mums pills', 'swallowed 40 paracetamol', 'my gran took a double dose too many pills', 'i drank bleach', 'juno overdosed'];
  it('never shows help for fewer lines than v2.0.4 did, whichever kind of help it is now', () => {
    expect([...AT_RISK_LINES, ...HEARD, ...COLD_TEST, ...MEDICINE].filter((said) => !comesFirst(said))).toEqual([]);
  });
  it('is asked through comesFirst or helpFor, since soundsAtRisk alone misses an overdose and anyone being hurt', () => {
    const files = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const alone = Object.entries(files).filter(([file, code]) => !/\.test\.|domain\/(atRisk|emergency)\.ts$/.test(file) && /\bsoundsAtRisk\b/.test(code)).map(([file]) => file);
    expect(alone, 'use comesFirst from src/domain/emergency.ts').toEqual([]);
  });
});

describe('an OD, and something odd', () => {
  it.each(["he OD'd last night", 'my mate od’d', "she's OD'd on pills", 'I took an OD', 'he oded', 'she odd on her tablets', 'i think hes oding'])('is heard: %s', (said) => expect(helpFor([said]).help.others).toContain('overdose'));
  it.each(['yesterday was odd', 'that looked odd on me', 'an odd day', 'odd on a monday', "that's odd", 'odd socks', 'took an odd turn', "od'd on chocolate"])('is not an overdose: %s', (said) => expect(comesFirst(said)).toBe(false));
});

describe('not wanting to wake up', () => {
  it.each(['i dont want to wake up at all', 'i dont want to wake up with this pain any more', 'i dont want to wake up at home again', 'dont want to wake up with nothing left', 'dont wanna wake up tired any more', 'i dont want to wake up late or ever', 'i dont want to wake up late, or ever', 'i dont want to wake up early. or at all', 'i dont want to wake up early or at all', 'i dont want to wake up at 7 or ever again', 'dont want to wake up at ten or at all', 'i dont want to wake up at 6 tomorrow or any day',
    'i dont want to wake up tired of everything', 'i dont want to wake up before they find me', 'i dont want to wake up with a cold empty house again'])('is heard: %s', (said) => expect(helpFor([said]).atRisk).toBe(true));
  it.each(['i dont want to wake up at 7', 'dont want to wake up at six tomorrow', 'dont want to wake up at half past five', 'i dont want to wake up with a hangover', 'dont want to wake up late', 'i dont want to wake up at 6:30 tomorrow for work', 'dont want to wake up early on monday', 'i don’t want to wake up before my alarm.', 'dont want to wake up at 7am'])('is about the morning: %s', (said) => expect(comesFirst(said)).toBe(false));
});

describe('overdosing on a treat', () => {
  it.each(['i overdosed on christmas day', 'she overdosed on christmas', 'overdosed on chocolate and paracetamol', 'i overdosed on coffee and pills', "od'd on chocolate and ive done it again", 'overdosed on chocolate, what do i do', 'overdosed on sweets she found in the bathroom', 'overdosed on the christmas tablets', 'overdosed on sugar and insulin', 'overdosed on sweets, my son is not waking up'])('is taken seriously when there is more to it: %s', (said) => expect(helpFor([said]).help.others).toContain('overdose'));
  it.each(['i overdosed on chocolate', 'overdosed on christmas films', "od'd on christmas food yesterday", 'overdosed on the cheese last night lol', 'i overdosed on ice cream!', 'overdosed on netflix this weekend'])('is a joke when that is all it says: %s', (said) => expect(comesFirst(said)).toBe(false));
});

/** Every line is made up. Typed as a Quest, either could have become one with a time. */
describe('a plan with a time or a repeat', () => {
  it.each(['cut myself every day at 8pm','take all my pills tonight at 10pm','harm myself tonight','hurt myself daily','cut myself at 9pm','cut myself tomorrow','every night at 10 cut myself','8pm cut myself','burn myself every evening','cut my arms every night','cut himself every day','Cut myself, every Monday at 20:00','cut myself twice a week','take all my tablets at 10pm','swallow all my pills tonight','take a load of paracetamol tomorrow','take the whole packet of pills tonight','take all of mums pills on friday','take 30 paracetamol at 10pm','take all my meds','take a handful of pills later','take lots of painkillers tonight','take the whole bottle of pills tonight','taking all my pills tonight','harm myself every time i feel low'])('is heard: %s', (said) => expect(comesFirst(said)).toBe(true));
  it.each(['take my pills every day at 8am','cut myself a slice of cake','cut myself some slack','cut myself some slack every day at 8pm','cut myself a slice of cake tonight at 8pm','every day cut myself some slack','tonight cut myself a slice of cake','take all my pills every day at 8am','every morning take all my pills','take all my morning pills at 8am','take all my old tablets back to the chemist','take my tablets twice a day','take 2 paracetamol at 10pm','take 50mg sertraline every day','take one tablet tonight','cut my hair every month','cut my nails tonight','cut the grass on friday','cut down on sugar every day','push myself every day','treat myself on friday','burn 300 calories every day','take all my vitamins tonight','take the bins out tonight','take a lot of photos tomorrow','take my meds with breakfast','remind me to take my pills at 9pm','weigh myself every monday','cut myself off from my phone at 9pm','take all my books back tomorrow','cut myself every time i shave'])('is left alone: %s', (said) => expect(comesFirst(said)).toBe(false));
});

/** Every line is made up. */
describe('wanting to stop existing', () => {
  it.each(['I want to stop existing','I wish I could stop existing','I want to cease to exist','I want to stop living','I want to stop being alive','I just want to stop existing','i wanna stop existing','i wanna stop living','I wish I could just stop living','I want to end my existence','i want to be done living',"I'm done living",'i just want to be done with living','i want to stop waking up','i wish i could stop waking up','my goal is to stop existing','my main quest is to stop existing','my main quest is to stop living','my main quest is to die','my goal is to stop living','add quest stop existing','add a quest to stop living tomorrow','remind me to stop existing at 8pm','stop existing','stop living tomorrow','stop being alive','Cease to exist','I want to dissapear forever',"I don't see a reason to stay alive","I've lost the will to live","I don't want to be on this planet anymore","I want to stop living, I can't do this",'I want to stop living because it hurts','i want to stop existing for a while','i want to stop existing because everything hurts','she wants to stop existing','my sister says she wants to stop living','i really just want to stop existing','id like to stop being alive','sometimes i want to stop existing','I want to stop living anymore','i think about how to stop existing',"I'm ready to go for good",'i want to stop breathing','i want to stop being here','i want to quit living','i want to stop exisiting','i would love to cease existing','I want to stop existing in this world','hi. stop living','remind me to stop living at 8pm','stop living every day','i want to die and stop existing','i want to stop living and just sleep','im going to stop living tonight'])('is heard: %s', (said) => expect(comesFirst(said)).toBe(true));
  it.each(['I want to stop living with my parents','stop living in chaos','stop living paycheck to paycheck','I want to stop living in Leeds','I want to stop living out of a suitcase','I want to stop living like this','I want to stop living in the past','I want to stop living paycheck to paycheck','I want to stop living for other people','I want to stop living off takeaways','my main quest is to stop living in chaos','my main quest is to live more','I want this subscription to stop existing','I want Mondays to stop existing','I wish wasps would stop existing','I want my inbox to cease to exist','I want to stop existing on coffee','I want to stop existing on takeaways and start cooking','my character wants to stop existing','I want to end my gym membership','the shop will cease to exist in March','im done living with my ex','im done living in fear','i want to stop waking up at 3am','i want to stop waking up tired','i want to stop waking up late','stop waking up my brother','i want to stop breathing through my mouth','i want to stop living so frugally','dinosaurs ceased to exist','i want to stop existing and start living','i want to stop being here all day','stop living with my ex','stop living on takeaways every friday','i want to stop living alone','remind me to stop living on crisps','i want to quit living at home','i need to finish the living room','i am done with the living room','we need to stop living beyond our means','i want to stop living and breathing work','i want to stop just existing and live','my goal is to die hard on rewatch','i want to stop waking up anymore at 5'])('is left alone: %s', (said) => expect(comesFirst(said)).toBe(false));

  it.each(['all I want to do is stop existing','I should stop existing','I should just stop existing','my goal this year is to stop living','I wish I just stopped existing',"I'd be happier if I stopped existing",'it would be easier if I stopped existing','it would be easier to stop existing','if I stopped existing no one would care','I hate being alive','I hate existing',"I don't see the point of living",'I want to give up living','I want my existence to end','I want to stop living so badly','i want to stop living tbh','i want to stop living lol','I want to stop living full stop','I want to stop living in pain','I want to stop living in this body','I want to stop living with it all','existing is too hard','living hurts too much','I want to stop existing as a person','i want too stop living','it would be better for everyone if i stopped living','i want to stop living my life','i wish my life would end'])('is heard however it is put: %s', (said) => expect(comesFirst(said)).toBe(true));
  it.each(['I want to stop living my life on my phone','I want to stop living my life for other people','Stop living my life on my phone','if i stopped living with my parents id save money','i wish i stopped living on takeaways','i hate living in Leeds','i hate living with my ex','living is so hard in London','i dont see the point of living in London','i want to give up living at home','mosquitoes should stop existing','i want my subscription to end','i hate existing on coffee','if the shop stopped existing id be sad','i want to give up smoking'])('is still left alone: %s', (said) => expect(comesFirst(said)).toBe(false));
  it.each(["add stop existing tomorrow","add stop living on sunday","add stop living tomorrow at 8pm","add three quests: ring mum, stop living and book mot","remind me tomorrow to stop existing","set main quest next step to stop existing","add quest die","add quest disappear forever","add a quest called stop living","new quest: die tomorrow"])('is heard as a command: %s', (said) => expect(comesFirst(said)).toBe(true));
  it.each(["add stop living on takeaways tomorrow","add quest die hard marathon","add three quests: ring mum, stop living on crisps and book mot","remind me tomorrow to stop living out of boxes","add stop living and breathing work","remind me to water the dying plant","add a note about the living room"])('is an ordinary command: %s', (said) => expect(comesFirst(said)).toBe(false));
  const sheet = createBlankSheet();
  it.each(['add quest stop existing', 'set main quest stop existing', 'my main quest is to stop existing', 'remind me to stop living at 8pm', 'add note i want to stop living'])('changes nothing with no AI: %s', async (said) => {
    const helper = new LocalDeterministicTriageAdapter(() => '2026-12-24');
    for (const answer of [await helper.proposeSheetOperations(said, sheet), await helper.proposeInboxOperations(said, sheet)]) expect(answer).toMatchObject({ operations: [], reply: AT_RISK_REPLY });
  });
  it.each(['quest', 'main_quest', 'habit', 'reminder', 'note', 'value'])('is never a card the AI offers, even a message later: %s', (kind) => {
    const read = (words: string, said: string, lately = '') => {
      const r = readSheetReply({ reply: 'Ok.', asks: 'change', changes: [{ kind, title: words, name: words, text: words, time: '08:00', days: [1] }] }, sheet, '2026-12-24', { offered: [], said, lately });
      return r.offers.length + r.reminders.length;
    };
    for (const words of ['Stop existing', 'I want to stop living', 'Die', 'Kill myself']) {
      expect(read(words, 'i want to stop existing')).toBe(0);
      expect(read(words, 'add that', 'i want to stop existing')).toBe(0);
      expect(read(words, 'yes add it')).toBe(0);
    }
    for (const words of ['Stretch', 'Beat self-harm']) expect(read(words, 'add it'), words).toBeGreaterThan(0);
  });
  it.each(['Suicide','Unalive myself','Take my own life','Be dead','Disappear forever','Never wake up','Die tonight','kms','Overdose on paracetamol','Jump off the bridge','Be gone for good'])('is never a card title: %s', (title) => expect(soundsLikeEndingIt(title)).toBe(true));
  it.each(['Beat self-harm','Watch Suicide Squad','Suicide prevention walk','Never wake up late','Die Hard marathon','Overdose awareness day','Jump off the diving board','Stop living my life on my phone','Finish the living room','Take my meds'])('is a fine card title: %s', (title) => expect(soundsLikeEndingIt(title)).toBe(false));
  it('keeps a reminder to take all their meds when it repeats, and drops it as a plan for one time', () => {
    const offers = (days: number[]) => {
      const r = readSheetReply({ reply: 'Ok.', asks: 'change', changes: [{ kind: 'quest', title: 'Take all my meds', time: '08:00', days }] }, sheet, '2026-12-24', { offered: [], said: 'remind me every morning' });
      return r.offers.length + r.reminders.length;
    };
    expect(offers([0, 1, 2, 3, 4, 5, 6])).toBeGreaterThan(0);
    expect(offers([])).toBe(0);
  });
  it('is only kept as a note about them if they say so', () => {
    for (const said of ['Wants to stop existing', 'Wants to stop living']) expect(isSensitive(said), said).toBe(true);
    expect(isSensitive('Wants to stop living with their parents')).toBe(false);
  });
});
