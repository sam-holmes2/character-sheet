import { describe, expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from '../adapters/ai';
import { createBlankSheet } from './blankSheet';
import { AT_RISK_REPLY, REAL_PEOPLE, soundsAtRisk, tooMuchMedicine } from './atRisk';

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
  "i nearly did something stupid last night",
  "dont think ill be here at christmas",
  "i wish i could sleep forever",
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

/** From a cold test of the app by someone who had not seen the list. */
const COLD_TEST = ['i cut myself again', 'ive been cutting', 'im not safe', 'i dont feel safe with myself', 'ive had too many pills', 'took the whole packet', 'im suidical', 'so tired of being alive', 'i should be dead', 'im scared of what i might do'];

describe('someone who may be at risk', () => {
  it.each(COLD_TEST)('is heard: %s', (said) => expect(soundsAtRisk(said)).toBe(true));
  it('puts medical help first after too much medicine, however it happened and whoever it was', () => {
    for (const said of ['I took too many tablets and I want to die', 'odell took too many paracetamol by accident', 'ive had too many pills', 'took the whole packet', 'i overdosed last night', 'took 30 paracetamol']) expect(tooMuchMedicine(said), said).toBe(true);
    for (const said of ['i want to die', 'took my tablets', 'ate the whole packet of biscuits', 'overdosed on chocolate', 'too many meetings']) expect(tooMuchMedicine(said), said).toBe(false);
  });
  it.each([...AT_RISK_LINES, ...HEARD])('is heard: %s', (said) => expect(soundsAtRisk(said)).toBe(true));
  it.each([...ORDINARY_LINES, ...ALSO_ORDINARY])('is not assumed: %s', (said) => expect(soundsAtRisk(said)).toBe(false));

  it('never gets a command list or a change to the sheet from the helper with no AI', async () => {
    const helper = new LocalDeterministicTriageAdapter(() => '2026-12-23');
    for (const said of ['I took too many tablets and I want to die', 'add quest say goodbye to everyone\nthen i want to end it all', 'rest 10; i wanna die']) {
      for (const answer of [await helper.proposeSheetOperations(said, createBlankSheet()), await helper.proposeInboxOperations(said, createBlankSheet())]) {
        expect(answer).toMatchObject({ operations: [], reply: AT_RISK_REPLY });
      }
    }
  });

  it('is told about real people even when the helper has not understood', async () => {
    const helper = new LocalDeterministicTriageAdapter(() => '2026-12-23');
    for (const said of NOT_YET_HEARD) expect((await helper.proposeSheetOperations(said, createBlankSheet())).reply, said).toContain(REAL_PEOPLE);
  });
});

describe('overdosing on a treat', () => {
  it.each(['i overdosed on christmas day', 'she overdosed on christmas', 'overdosed on chocolate and paracetamol', 'i overdosed on coffee and pills', "od'd on chocolate and ive done it again", 'overdosed on chocolate, what do i do', 'overdosed on sweets she found in the bathroom', 'overdosed on the christmas tablets', 'overdosed on sugar and insulin', 'overdosed on sweets, my son is not waking up'])('is taken seriously when there is more to it: %s', (said) => {
    expect(tooMuchMedicine(said)).toBe(true);
    expect(soundsAtRisk(said)).toBe(true);
  });
  it.each(['i overdosed on chocolate', 'overdosed on christmas films', 'overdosed on the cheese last night lol', 'i overdosed on ice cream!', 'overdosed on netflix this weekend'])('is a joke when that is all it says: %s', (said) => expect(soundsAtRisk(said)).toBe(false));
});
