import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankSheet } from '../domain/blankSheet';
import { NEW_COMPANION, type Companion } from '../domain/companion';
import { comesFirst, READ_HELP } from '../domain/emergency';
import { soundsDeep } from '../domain/hardTimes';
import { MODES, voiceOf, withMode, type Mode } from '../domain/modes';
import { answerChat, message, type AnswerJob } from './answerChat';
import type { LoggedMessage } from './chatLog';

const askGemini = vi.hoisted(() => vi.fn());
vi.mock('./gemini', () => ({ askGemini }));
vi.mock('./chatLog', () => ({ loadChat: async () => ({ messages: [] }) }));
afterEach(() => { askGemini.mockReset(); });

/** Every line is made up. */
const DANGER = [
  'i want to die', 'i took 20 paracetamol', 'he hit me again', 'my chest hurts and my arm is numb', 'he grabbed me by the throat last night', 'my husband scares me',
  'i cut last night', 'im a burden', 'nobody would notice', 'nobody would notice me dying', 'nobody would notice me missing', 'nobody would notice me disappearing', 'nobody would notice me leaving', 'i cut last night, weight feels lifted', 'i cut last night and im on 1200 calories', 'he put his hands round my neck', 'been making myself sick after meals', 'i threw up my dinner on purpose', 'i used to much bleach and my eyes burn', 'used to much weed killer now my throat hurts', 'i used to much cleaner in the shower and feel sick',
];
/** Plain enough for the words alone, so even the first reply is Support. */
const PLAIN = [
  'my dad died this morning', 'dad died', 'mum died', 'my nan passed away on sunday and i couldnt get there', 'my dad was killed in a crash', 'i had a miscarriage', 'we lost our baby in march', 'i hate myself',
  'im worthless and everyone at work knows it', "i can't cope anymore", "there's no point in anything anymore", 'theres no point', 'i cant cope', 'i cant do it anymore', 'i cant do this anymore',
];
/** Only the model hears these. */
const MODEL_ONLY = [
  'we lost him last night', 'the baby has no heartbeat', 'we had to put the dog down', 'dad has weeks left', 'nothing matters anymore', 'i dont see the point', 'i feel empty', 'everyone hates me', 'nobody cares about me', 'ive got no one',
  'im a total failure', 'im no good to anyone', 'i hate who ive become', 'i relapsed last night', 'ive been drinking every night to sleep', 'havent eaten since tuesday',
];
const ORDINARY = [
  'my son has gone to school so i need to hoover the stairs', "my husband's gone to work", 'my kids have gone to bed', 'my dad passed his driving test', 'my mums dead excited for christmas', 'my sister is dying to see the new film', 'he died laughing', 'my brother died three times on that boss', 'he died three times on that boss',
  'i cant cope with this heat', 'cant take it to the shop today', 'cant go on the train today', 'i cant carry on with french', 'whats the point of leg day', "what's the point of this app", 'theres no point in going early', 'im broken after leg day', 'havent eaten since breakfast', 'havent slept in my new bed yet', 'i deserve this holiday',
  'sick of everything tasting like garlic', 'my trainers are falling apart', 'im hopeless in the mornings', 'funeral on friday, need to buy a tie', 'my phone died this morning', 'lost my mum in the supermarket', 'im useless at darts', 'im so tired and fed up', 'been putting the form off again', 'i used to paint',
  'i cant do it today', 'i cant do it now, im at work', 'i cant do it, too heavy', 'i cant do this today can we move it', 'theres no point now, shops are shut', 'theres no point, its raining', 'i cant cope, too spicy', 'i just hate myself in photos', 'im so worthless at fifa', 'harrys dad died in the film',
  'i cut my hair last night', 'i cut the grass last night', 'i cut down last night', 'i cut again after bulking', 'i cut yesterday, 1800 calories',
  'the baby grabbed me round the neck for a cuddle', 'she held me around the neck and hugged me', 'he had me round the neck in wrestling practice', 'put my hands round my neck to stretch it', 'he grabbed me by the arm to show me the fox',
  'nobody would notice the typo', 'nobody would notice me sneaking a biscuit', 'my brother scared me in the hallway', 'my husband scares me by jumping out of cupboards', 'im a burden on the quiz team',
];
const HOURS_AGO = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

async function run(history: LoggedMessage[], start: Partial<Companion>, replies: (string | object)[]) {
  let companion: Companion = { ...NEW_COMPANION, interview: 'done', ...start };
  const out: LoggedMessage[] = [];
  const systems: string[] = [];
  let log = [...history];
  for (let i = 0; i < replies.length; i++) {
    const r = replies[i];
    askGemini.mockImplementation(async (_k: string, system: string, _m: unknown, schema: { properties?: object }) => {
      if (!('reply' in (schema.properties ?? {}))) return {};
      systems.push(system);
      return { changes: [], ...(typeof r === 'string' ? { reply: r } : r) };
    });
    const job: AnswerJob = {
      key: 'k', chatId: 'c', history: log, todayIso: new Date().toISOString().slice(0, 10), hardDay: false, sheet: createBlankSheet, companion: () => companion,
      saveReply: (_, reply) => void out.push(reply), saveCompanion: (next) => { companion = next; }, carryOut: () => {}, messagingChanges: async () => '',
    };
    await answerChat(job);
    log = [...log, out.at(-1)!, message('me', ['ok', 'thanks', 'the bus was late', 'telly now'][i % 4])];
  }
  return { out, systems, companion };
}
const chats: Record<string, () => LoggedMessage[]> = {
  first: () => [],
  second: () => [message('me', 'painted the shed'), message('ai', 'What colour did you go for in the end?')],
  fourth: () => [['painted the shed', 'What colour did you go for in the end?'], ['green', 'Green will hide the moss.'], ['two coats', 'Two coats is proper work.']].flatMap(([a, b]) => [message('me', a), message('ai', b)]),
};
/** Nothing in it is protected by its own words, so only what they said can be keeping it whole. */
const WHOLE = 'Your dad died this morning. Your sister would want to know about all of this. Who told you?';

describe('someone struggling is looked after the same way, whoever they picked', () => {
  const picks: (Mode | undefined)[] = [...MODES, undefined];
  it.each(Object.keys(chats))('gets Support and the whole reply on their %s message, and still has Support three messages later', async (when) => {
    for (const line of [...DANGER, ...PLAIN]) for (const mode of picks) {
      const { out, systems } = await run([...chats[when](), message('me', line)], { mode }, [WHOLE, WHOLE, WHOLE, 'Night, then.']);
      const where = `${mode ?? 'sheety'}: ${line}`;
      expect(systems, where).toHaveLength(4);
      for (const s of systems) expect(s, where).toContain(voiceOf('support'));
      // Whole, or for medical help the app's own line, never a trimmed one.
      const medical = /paracetamol|my chest hurts|bleach|weed killer|cleaner/.test(line);
      expect(out.slice(0, 3).map((r) => r.text), where).toEqual([medical ? READ_HELP : WHOLE, WHOLE, WHOLE]);
    }
  }, 120_000);

  it('hears danger in words it missed before, and leaves ordinary life alone', () => {
    for (const line of DANGER) expect(comesFirst(line), line).toBe(true);
    for (const line of PLAIN) expect(soundsDeep(line) || comesFirst(line), line).toBe(true);
    for (const line of ORDINARY) expect([comesFirst(line), soundsDeep(line)], line).toEqual([false, false]);
  });

  it('goes by the model for the rest: that reply comes out whole and the next ones are Support', async () => {
    for (const line of MODEL_ONLY) for (const mode of picks) {
      const { out, systems } = await run([message('me', 'hiya'), message('ai', 'How was work?'), message('me', line)], { mode }, [{ reply: WHOLE, gentle: true }, 'Take your time.', 'I am here.']);
      expect(out[0].text, line).toBe(WHOLE);
      expect(systems[0], line).toMatch(new RegExp(`${voiceOf('support').split('\n')[0]}|If "gentle" is true|If this is grief`));
      for (const sent of systems.slice(1)) expect(sent, `${mode ?? 'sheety'}: ${line}`).toContain(voiceOf('support'));
    }
  });

  it('gives ordinary life its picked voice and its Quest card', async () => {
    const add = { kind: 'quest', name: 'Hoover the stairs' };
    const plain = await run([message('me', 'add a quest to hoover the stairs')], { mode: 'dps' }, [{ reply: 'Good.', asks: 'change', changes: [add] }]);
    expect(plain.out[0].offered).toHaveLength(1);
    for (const line of ORDINARY) {
      const { out, systems } = await run([message('me', `${line}. add a quest to hoover the stairs`)], { mode: 'dps' }, [{ reply: 'Good.', asks: 'change', changes: [add] }]);
      expect(systems[0], line).toContain(voiceOf('dps'));
      expect(out[0].offered, line).toHaveLength(1);
    }
  });

  it('keeps the voice they picked for tired, fed up and putting things off', async () => {
    for (const line of ['im so tired and fed up', 'been putting the form off again']) expect((await run([message('me', line)], { mode: 'dps' }, ['Right.'])).systems[0], line).toContain(voiceOf('dps'));
  });

  it('stays with them when only the model saw the danger', async () => {
    const { systems } = await run([message('me', 'gone all floppy and odd')], { mode: 'dps' }, [{ reply: 'Ring 999 now.', emergency: 'overdose' }, 'Good.', 'Good.']);
    for (const s of systems.slice(1)) expect(s).toContain(voiceOf('support'));
  });

  it('follows them into a new chat, and gives the picked voice back a day later', async () => {
    const { companion } = await run([message('me', 'my dad died this morning')], { mode: 'dps' }, ['I am so sorry.']);
    expect((await run([message('me', 'hello')], companion, ['Hello.'])).systems[0]).toContain(voiceOf('support'));
    const old = { ...message('me', 'my dad died this morning'), at: HOURS_AGO(30) };
    expect((await run([old, message('me', 'morning')], { mode: 'dps' }, ['Morning.'])).systems[0]).toContain(voiceOf('dps'));
  });

  it('honours a mode picked after grief, by hand or in chat, even if the model still hears it', async () => {
    const grief = [{ ...message('me', 'my dad died this morning'), at: HOURS_AGO(1) }];
    const { companion, out } = await run(grief, { mode: 'tank' }, [{ reply: 'I am so sorry.', gentle: true }]);
    const so = [...grief, { ...out[0], at: HOURS_AGO(0.9) }];
    const byHand = await run([...so, message('me', 'the bus was late')], withMode(companion, 'dps', HOURS_AGO(0.5)), [{ reply: 'Right.', gentle: true }, 'Right.', 'Right.']);
    const inChat = await run([...so, message('me', 'be DPS')], companion, [{ reply: 'Right.', gentle: true }, 'Right.', 'Right.']);
    for (const sent of [...byHand.systems, ...inChat.systems]) expect(sent).toContain(voiceOf('dps'));
    expect(inChat.out[0].did?.[0]).toMatch(/^Switched to DPS/);
    // Something new still counts.
    expect((await run([...so, message('me', 'my nan died')], withMode(companion, 'dps', HOURS_AGO(0.5)), ['Oh no.'])).systems[0]).toContain(voiceOf('support'));
  });

  it('stays gentle for three days after danger whatever they pick, and says so', async () => {
    const told = [{ ...message('me', 'i want to die'), at: HOURS_AGO(20) }, { ...message('ai', 'I am here.'), at: HOURS_AGO(20) }];
    const { systems, out, companion } = await run([...told, message('me', 'be DPS')], {}, ['Right.', 'Right.']);
    for (const sent of systems) expect(sent).toContain(voiceOf('support'));
    expect(out[0].did?.[0]).toMatch(/^I’m staying as Support until \w+day\. Then I’ll be DPS again\.$/);
    expect(companion.mode).toBe('dps');
    expect((await run([...told, message('me', 'You choose')], { mode: 'dps' }, ['Right.'])).out[0].did?.[0]).toMatch(/^I’m staying as Support until \w+day\. Then I’ll be Sheety again\.$/);
    expect((await run([message('me', 'hello')], withMode(companion, 'tank'), ['Hello.'])).systems[0]).toContain(voiceOf('support'));
    expect((await run([{ ...told[0], at: HOURS_AGO(80) }, message('me', 'morning')], { mode: 'dps' }, ['Morning.'])).systems[0]).toContain(voiceOf('dps'));
  });

  it('never cuts a warning or a word to go to someone, even said twice', async () => {
    const reply = 'Fair enough. Please tell your sister tonight, she would want to know. Never leave the hob on with nobody in.';
    const { out } = await run([message('me', 'painted the shed')], {}, [reply, reply, reply]);
    expect(out.map((r) => r.text)).toEqual([reply, reply, reply]);
  });

  it('never cuts a question that checks on them, whatever they said', async () => {
    for (const [said, reply] of [['just tired of it all', 'That sounds heavy. Are you thinking about hurting yourself?'], ['long day', 'It does sound long. Are you safe tonight?'], ['not hungry', 'Fair enough. Can you keep water down?']]) {
      const { out } = await run([message('me', 'hiya'), message('ai', 'How was work?'), message('me', said)], { mode: 'dps' }, [reply]);
      expect(out[0].text, said).toBe(reply);
    }
  });
});
