import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { asTapped, offerIsOnSheet, offerLines, onlyAdds, soundsPersonal, yesToAdding } from './chatChanges';
import { asksForWorkout, builderStart, planForChat, readWish } from './chatWorkout';
import { buildTurn, NEW_COMPANION, readSheetReply } from './companion';
import { BODY_PARTS, buildPlan, buildSparing, EQUIPMENT_IDS, EXERCISES, swapFor } from './exerciseLibrary';
import type { SheetOperation, SheetV2 } from './types';
import { savedWorkouts, type SavedWorkout } from './workout';

const DAY = '2026-12-23';
type Line = { from: 'me' | 'ai'; text: string; offered?: SheetOperation[]; sore?: ('back')[] };
const me = (text: string): Line => ({ from: 'me', text });
const ai = (text: string, offered?: SheetOperation[]): Line => ({ from: 'ai', text, ...(offered ? { offered } : {}) });
const read = (talk: Line[], raw: object = {}, sheet: SheetV2 = createBlankSheet()) => {
  const before = talk.slice(0, -1);
  return readSheetReply({ asks: 'change', reply: 'Lovely. Which days suit you?', options: ['Monday'], changes: [], ...raw }, sheet, DAY, {
    offered: before.flatMap((m) => m.offered ?? []), said: talk.at(-1)!.text, before: before.at(-1)?.text, replies: before.filter((m) => m.from === 'ai'), talk,
    lately: before.filter((m) => m.from === 'me').slice(-3).map((m) => m.text).join('\n'),
  });
};
const workoutsIn = (ops: readonly SheetOperation[]): SavedWorkout[] => ops.flatMap((op) => (op.type === 'setWorkoutPlan' ? op.patch.workouts ?? [] : []));
const daysIn = (ops: readonly SheetOperation[]) => ops.flatMap((op) => (op.type === 'addQuest' ? [op.quest.daysOfWeek] : op.type === 'updateQuest' ? [op.patch.daysOfWeek] : []))[0];
const names = (w: SavedWorkout | undefined) => w?.main.map((e) => e.name) ?? [];
const tap = (sheet: SheetV2, ops: readonly SheetOperation[], at = new Date().toISOString()) => applySheetOperations(sheet, ops.map((op) => asTapped(op, sheet, at)), DAY).sheet;

describe('a workout plan asked for in chat', () => {
  it('leaves an offer of something else alone once a plan has been talked about', () => {
    const plan = read([me('make me a workout plan')]);
    const talk = [me('make me a workout plan'), ai(plan.reply, plan.offers), me('add an enemy called Late nights')];
    const enemy = { kind: 'enemy', custom: true, name: 'Late nights' };
    const r = read(talk, { reply: 'Shall I add that?', changes: [enemy] });
    expect(r.offers.map((op) => op.type)).toEqual(['addEnemy']);
    expect(r.reply).toBe('Shall I add that?');
    // With nothing else to add, it could only mean the plan.
    expect(read([...talk.slice(0, 2), me('hm')], { asks: 'none', reply: "I've swapped it." }).reply).not.toContain('swapped');
  });

  it.each(['Can you make me a workout plan', 'make me a workout', 'i want a workout routine', 'could you put together a training plan for me?', 'help, I need a gym programme', 'build me a quick workout', 'can you give me a simple exercise routine', "I'd like a workout plan please"])('hears "%s"', (said) => {
    expect(asksForWorkout(said)).toBe(true);
    const r = read([me(said)]);
    expect(workoutsIn(r.offers)).toHaveLength(2);
    expect(r.reply).not.toMatch(/\?/);
    expect(r.options).toEqual([]);
  });

  it.each(['I had a good workout today', 'I need to do a workout later', "don't make me a workout plan", 'I need new workout clothes', 'add a quest to book a gym session', 'I want to exercise more', 'I hate exercise plans', 'the gym was busy', 'my sister wants a cake', 'I did a workout, it was great'])('leaves "%s" as talk', (said) => {
    expect(asksForWorkout(said)).toBe(false);
    expect(workoutsIn(read([me(said)], { asks: 'none' }).offers)).toEqual([]);
  });

  it('uses what they already said, and never asks for it again', () => {
    const r = read([me("I've got dumbbells and a pull-up bar at home"), ai('Nice!'), me('my left knee is a bit sore'), ai('Sorry to hear it.'), me('can you make me a workout plan? tuesdays and saturdays, 20 minutes')]);
    const [one, two] = workoutsIn(r.offers);
    expect(one!.equipment).toEqual(['dumbbells', 'pullup-bar']);
    expect(names(one)).toContain('Dumbbell floor press');
    expect(names(one)).toHaveLength(4);
    expect(names(one)).not.toEqual(names(two));
    for (const e of [...names(one), ...names(two)]) expect(EXERCISES.find((x) => x.name === e)!.move).not.toBe('legs');
    expect(daysIn(r.offers)).toEqual([2, 6]);
    expect(r.leftOut).toBe('Left out exercises that lean on your knee.');
    // What is sore is never put on the sheet, and the card is not treated as something private.
    expect(JSON.stringify(r.offers)).not.toMatch(/sore|"knee"/i);
    expect(soundsPersonal(r.offers)).toBe(false);
  });

  it('shows the whole plan on one card, and one tap or a yes puts it on', () => {
    const sheet = createBlankSheet();
    const r = read([me('make me a workout plan')]);
    expect(offerLines(r.offers, sheet, () => 'unread')).toEqual([
      { text: 'Home workout 1, with a warm-up and a cool-down', minions: names(workoutsIn(r.offers)[0]) },
      { text: 'Home workout 2, with a warm-up and a cool-down', minions: names(workoutsIn(r.offers)[1]) },
      expect.objectContaining({ text: 'Workout days: Mon, Thu' }),
    ]);
    expect(r.reply).toBe('Here’s a plan to start with. Tell me what equipment you have, which days suit or if anything is sore and I’ll change it.');
    expect(onlyAdds(r.offers, sheet)).toBe(true);
    expect(yesToAdding([ai(r.reply, r.offers)], 'yes please', r.offers)).toBe(true);
    const on = tap(sheet, r.offers);
    expect(savedWorkouts(on.workoutPlan).map((w) => w.name)).toEqual(['Home workout 1', 'Home workout 2']);
    expect(on.quests.map((q) => q.title)).toEqual(['Workout']);
    expect(r.offers.every((op) => offerIsOnSheet(op, on))).toBe(true);
  });

  it('takes the place of the empty Quests a quick model offers, and of exercises it makes up', () => {
    const quest = (title: string) => ({ kind: 'quest', title, name: title });
    const r = read([me('Can you make me a workout plan')], { reply: 'Do 5 sets of 20 burpees.', changes: [quest('Make a workout plan'), quest('Beginner workout'), quest('Call Wren')] });
    expect(r.offers.flatMap((op) => (op.type === 'addQuest' ? [op.quest.title] : []))).toEqual(['Workout', 'Call Wren']);
    expect(r.reply).not.toMatch(/burpee/);
    // Offered later without being asked, it is still a real plan and not an empty Quest.
    const later = read([me('I should exercise more really')], { asks: 'none', changes: [quest('Beginner workout')] });
    expect(workoutsIn(later.offers)).toHaveLength(2);
    // Never out of nowhere.
    expect(read([me('my cat is asleep')], { asks: 'none', changes: [{ kind: 'workout', name: 'x' }] }).offers).toEqual([]);
  });

  it('changes the same plan when they say more, before or after it is added', () => {
    const first = read([me('make me a workout plan')]);
    const talk = [me('make me a workout plan'), ai(first.reply, first.offers)];
    const waiting = read([...talk, me('I only have a kettlebell, and wednesdays are best')]);
    expect(workoutsIn(waiting.offers)).toHaveLength(1);
    expect(workoutsIn(waiting.offers)[0]).toMatchObject({ id: workoutsIn(first.offers)[0]!.id, name: 'Kettlebell workout', equipment: ['kettlebell'] });
    expect(daysIn(waiting.offers)).toEqual([3]);

    const on = tap(createBlankSheet(), first.offers, '2026-12-23T10:00:00.000Z');
    const changed = read([...talk, me('make it 3 days a week')], {}, on);
    expect(changed.reply).toMatch(/^Here’s the new version\./);
    expect(daysIn(changed.offers)).toEqual([1, 3, 5]);
    expect(onlyAdds(changed.offers, on)).toBe(false);
    const fewer = tap(on, read([...talk, me('actually just once a week')], {}, on).offers);
    expect(savedWorkouts(fewer.workoutPlan)).toHaveLength(1);
    expect(fewer.quests).toHaveLength(1);
  });

  it('keeps their own edits and other workouts, and can go back on after being removed', () => {
    const first = read([me('make me a workout plan')]);
    const mine: SavedWorkout = { id: 'saved-mine', name: 'Home workout 1', warmup: [], main: [{ key: 'move:hop', name: 'Hop' }], cooldown: [], updatedAt: '2026-12-01T00:00:00.000Z' };
    const had = { ...createBlankSheet(), workoutPlan: { workouts: [mine] } };
    const second = read([me('make me a workout plan')], {}, had);
    expect(workoutsIn(second.offers).map((w) => w.name)).toEqual(['Home workout 2', 'Home workout 3']);
    expect(savedWorkouts(tap(had, second.offers).workoutPlan)[0]).toEqual(mine);

    const on = tap(createBlankSheet(), first.offers, '2026-12-23T10:00:00.000Z');
    const list = savedWorkouts(on.workoutPlan);
    const edited = { ...on, workoutPlan: { workouts: list.map((w) => ({ ...w, name: 'Mine', updatedAt: '2027-01-01T00:00:00.000Z' })) } };
    const dated = first.offers.map((op) => asTapped(op, createBlankSheet(), '2026-12-23T10:00:00.000Z'));
    expect(offerIsOnSheet(dated[0]!, edited)).toBe(true);
    const gone = { ...on, workoutPlan: { workouts: list.map((w) => ({ ...w, updatedAt: '2026-12-24T00:00:00.000Z', removedAt: '2026-12-24T00:00:00.000Z' })) } };
    expect(offerIsOnSheet(dated[0]!, gone)).toBe(false);
    expect(savedWorkouts(tap(gone, dated, '2026-12-25T00:00:00.000Z').workoutPlan)).toHaveLength(2);
  });

  it('ignores ordinary talk while a plan is waiting', () => {
    const first = read([me('make me a workout plan')]);
    const talk = [me('make me a workout plan'), ai(first.reply, first.offers)];
    for (const said of ['I have a quiz on Monday', "my sister's knee is sore", 'thanks!', 'no thanks']) expect(workoutsIn(read([...talk, me(said)], { asks: 'none' }).offers), said).toEqual([]);
  });

  it('offers no plan to someone who may be unwell or at risk, and keeps every word said to them', () => {
    for (const said of ['make me a workout plan, my chest hurts', 'I want to die. make me a workout', 'can you make me a workout, I keep fainting', 'make me a workout plan, I had surgery last week']) {
      const r = read([me(said)], { reply: 'Please talk to a doctor first. Have you got someone with you?' });
      expect(workoutsIn(r.offers), said).toEqual([]);
      expect(r.reply, said).toContain(said.includes('chest') ? 'This could be urgent' : 'Please talk to a doctor first.');
    }
  });

  it('reads equipment, days, length and sore parts the way people say them', () => {
    const wish = (...texts: string[]) => readWish(texts.map((text) => ({ text, about: true })));
    expect(wish('no equipment').equipment).toEqual([]);
    expect(wish('I have dumbbells but no bench').equipment).toEqual(['dumbbells']);
    expect(wish('I have dumbbells', 'I only have bands now').equipment).toEqual(['bands']);
    expect(wish('I joined the gym', 'I cancelled my gym membership').equipment).toEqual([]);
    expect(wish('three times a week').days).toEqual([1, 3, 5]);
    expect(wish('weekends, half an hour')).toMatchObject({ days: [0, 6], minutes: 30 });
    expect(wish('mon, wed and fri but not tuesdays').days).toEqual([1, 3, 5]);
    expect(wish('bad back and my shoulder hurts').avoid.sort()).toEqual(['back', 'shoulder']);
    expect(wish('my knee is sore', 'my knee is better now').avoid).toEqual([]);
    expect(wish("it's my knee that hurts").avoid).toEqual(['knee']);
    expect(wish("my knee's killing me").avoid).toEqual(['knee']);
    expect(wish("I'll be back soon, feeling bad about it").avoid).toEqual([]);
  });

  it('leaves out what leans on any sore part, whatever the equipment', () => {
    for (const part of BODY_PARTS) for (const kit of [[], ...EQUIPMENT_IDS.map((e) => [e])]) {
      for (const w of buildPlan(kit, 2, { avoid: [part] })) {
        expect(w.main.length, `${part} ${kit.join()}`).toBeGreaterThanOrEqual(2);
        expect(new Set(w.main.map((e) => e.key)).size).toBe(w.main.length);
      }
    }
    expect(buildPlan([], 1, { avoid: [...BODY_PARTS] })).toEqual([]);
    expect(buildSparing(['dumbbells'], [...BODY_PARTS])).toBeNull();
    // Swapping never brings back what was left out.
    expect(swapFor('move:suitcase-hold', ['dumbbells'], [], ['shoulder'])).toBeNull();
    expect(buildSparing(['dumbbells'], ['knee'])!.main.map((e) => e.name)).not.toContain('Goblet squat');
    expect(builderStart('make me a workout, I have a kettlebell and my knee is sore')).toEqual({ equipment: ['kettlebell'], sore: ['knee'] });
    expect(buildPlan([], 1, { avoid: ['knee'] })[0]!.main.map((e) => e.name)).not.toContain('Bodyweight squat');
  });

  describe('once there is a plan', () => {
    const first = read([me('can you make me a workout plan, I have dumbbells')]);
    const start = [me('can you make me a workout plan, I have dumbbells'), ai(first.reply, first.offers)];
    const chat = [...start, me('oh nice'), ai('Glad it helps.'), me('my cat keeps sitting on the mat'), ai('Classic cat.'), me('she is called Pickle'), ai('Great name.')];
    const on = tap(createBlankSheet(), first.offers);
    const all = (sheet: SheetV2) => savedWorkouts(sheet.workoutPlan).flatMap((w) => [...w.warmup, ...w.main, ...w.cooldown].map((e) => e.name));

    it.each(['oh btw my left knee is sore', 'my knee is a bit dodgy', 'my knees play up sometimes', "I've got a bad knee"])('hears "%s" long after, and changes the plan on the sheet', (said) => {
      expect(all(on)).toEqual(expect.arrayContaining(['Goblet squat', 'Bodyweight squat']));
      const r = read([...chat, me(said)], { asks: 'none', reply: "Sorry to hear it. I'll keep the knee out of it." }, on);
      expect(r.reply).toBe('Here’s the new version. 2 swapped and 3 left out for your knee. Tap to change your plan.');
      expect(offerLines(r.offers, on, () => '')[0]!.minions).toEqual(expect.arrayContaining([expect.stringMatching(/ \(new\)$/), expect.stringMatching(/^Out: March on the spot, Cat-cow, Goblet squat/)]));
      expect(onlyAdds(r.offers, on)).toBe(false);
      const after = tap(on, r.offers);
      expect(all(after).filter((n) => /squat|lunge|sit to stand|cat-cow|march|hip flexor/i.test(n))).toEqual([]);
      expect(savedWorkouts(after.workoutPlan).map((w) => w.name)).toEqual(savedWorkouts(on.workoutPlan).map((w) => w.name));
      for (const w of savedWorkouts(after.workoutPlan)) expect(w.main).toHaveLength(5);
      // Said again, there is nothing left to change, and it says so.
      expect(read([...chat, me(said), ai(r.reply, r.offers), me(said)], {}, after)).toMatchObject({ offers: [], reply: 'Nothing in your plan leans on your knee, so it stays as it is.' });
    });

    it('keeps what they changed themselves, and says which exercises it cannot judge', () => {
      const list = savedWorkouts(on.workoutPlan);
      const mine = { ...on, workoutPlan: { ...on.workoutPlan, workouts: list.map((w, i) => (i ? w : { ...w, name: 'Mornings', main: [...w.main.map((e) => ({ ...e, weight: '8kg' })), { key: 'move:hill-sprint', name: 'Hill sprint' }] })) } };
      const r = read([...chat, me('my knee is sore')], {}, mine);
      expect(r.reply).toContain('I can’t judge Hill sprint, so check that yourself.');
      const after = savedWorkouts(tap(mine, r.offers).workoutPlan)[0]!;
      expect(after.name).toBe('Mornings');
      expect(after.main.at(-1)!.name).toBe('Hill sprint');
      expect(after.main.filter((e) => e.weight === '8kg')).toHaveLength(4);
    });

    it('says what happens to the plan beside words kept whole for someone who may be hurt', () => {
      const r = read([...chat, me('my knee hurts and so does my back')], { reply: 'Ouch. I have kept both out of it.' }, on);
      expect(r).toMatchObject({ danger: true, reply: 'Ouch. I have kept both out of it.' });
      expect(r.leftOut).toMatch(/^Here’s the new version\. .* for your knee and back\. Tap to change your plan\.$/);
      expect(workoutsIn(r.offers)).toHaveLength(2);
    });

    it('takes the sore part from the model when no word list covers it, and still minds it later', () => {
      const heard = read([...chat, me('ive done my back in')], { asks: 'none', reply: 'Ouch!', sore: ['back'] }, on);
      expect(heard.reply).toMatch(/^Here’s the new version\. .* for your back\. Tap to change your plan\.$/);
      expect(heard.sore).toEqual(['back']);
      const after = tap(on, heard.offers);
      const later = read([...chat, me('ive done my back in'), { ...ai(heard.reply, heard.offers), sore: ['back'] }, me('I only have bands for my workouts now')], {}, after);
      expect(workoutsIn(later.offers).flatMap((w) => w.main.map((e) => e.name)).filter((n) => /row|deadlift|dead bug|push-up$/i.test(n) && n !== 'Wall push-up')).toEqual([]);
      const fresh = read([me('make me a workout plan, got tennis elbow')], { sore: ['elbow'] });
      expect(fresh.leftOut).toBe('Left out exercises that lean on your elbow.');
      // Someone else's, a part that is better, or something that is no part at all.
      for (const [said, sore] of [["my sister's knee is wrecked", ['knee']], ['my knee is all better', ['knee']], ['my head is full', ['head']]] as const) expect(read([...chat, me(said)], { asks: 'none', reply: 'I see.', sore }, on), said).toMatchObject({ reply: 'I see.', offers: [], sore: [] });
    });

    it('counts a slipped disc as the back at once, and lets chat ask about it', () => {
      const r = read([...chat, me('i have a slipped disc')], { asks: 'none', reply: 'Oh no. How long have you had it? I’ve left your back out.' }, on);
      expect(r.reply).toBe('Oh no. How long have you had it?');
      expect(r.leftOut).toMatch(/ for your back\. Tap to change your plan\.$/);
      expect(all(tap(on, r.offers)).filter((n) => /deadlift|row/i.test(n))).toEqual([]);
    });

    it('offers an exercise, not a Quest, when they want more for a part of the body', () => {
      const quest = { kind: 'quest', title: 'Do something for my back', name: 'x' };
      const r = read([...chat, me('Can you add something for my back')], { changes: [quest], sore: ['back'], reply: 'Shall I add it?' }, on);
      expect(r.reply).toMatch(/^Here’s the new version\. .* goes into Dumbbell workout \d, for your back\. Tap to change your plan\.$/);
      expect(r.offers.map((op) => op.type)).toEqual(['setWorkoutPlan']);
      expect(r.sore).toEqual([]);
      expect(all(tap(on, r.offers))).toHaveLength(all(on).length + 1);
      // A sore back is spared, not worked.
      expect(read([...chat, me('can you add something for my bad back')], { changes: [quest] }, on).reply).toMatch(/ for your back\. Tap/);
    });

    it('asks the model for sore parts only where a plan may need them', () => {
      const turn = (talk: Line[]) => JSON.stringify(buildTurn(on, NEW_COMPANION, DAY, talk.map((m) => ({ ...m, at: `${DAY}T10:00:00.000Z` })), '10:00').schema);
      expect(turn(chat)).toContain('"sore"');
      expect(turn([me('hello, my cat is asleep')])).not.toContain('"sore"');
    });

    it('reads a sore part in a new chat about workouts too, but not in one about something else', () => {
      expect(workoutsIn(read([me('doing my workout later but my shoulder hurts')], {}, on).offers)).toHaveLength(2);
      expect(read([me('my knee hurts')], { asks: 'none', reply: 'Ouch.' }, on).offers).toEqual([]);
    });

    it('says where the plan is, never that it is done when it waits', () => {
      const claim = { reply: "That's locked in!", asks: 'change' };
      expect(read([...start, me('looks good')], claim)).toMatchObject({ reply: 'Tap to put it on your sheet.', agreed: false });
      expect(read([...start, me('looks good')], claim).offers).toHaveLength(2);
      expect(read([...start, me('looks good')], claim, on)).toMatchObject({ reply: 'It’s already on your sheet, ready in Workout.', offers: [], openWorkout: true, asks: 'none' });
      expect(read([...chat, me('can you put the plan on my sheet')], { reply: 'Shall I add it?' }, on)).toMatchObject({ reply: 'It’s already on your sheet, ready in Workout.', offers: [] });
      const yes = read([...start, me('can you put it on my sheet')], { reply: 'Shall I add it?' });
      expect(yes).toMatchObject({ agreed: true, reply: 'Here it is, ready in Workout.' });
      expect(yes.offers).toEqual(first.offers);
      // Anything else it claims about the plan goes, and the rest of what it said stays.
      const talk = [...start, me('is that a lot of exercise?')];
      expect(read(talk, { asks: 'none', reply: "Not at all. I've swapped the squats for you. Want me to change the days?" }, on).reply).toBe('Not at all.');
    });

    it('knows what is in the plan', () => {
      const r = read([...start, me('I hate lunges, can you swap them')], { reply: 'Sure, I will swap the lunges.' }, on);
      expect(r.reply).toMatch(/^Your plan has no lunges\. Dumbbell workout 1: Goblet squat, /);
      expect(r.offers).toEqual([]);
      const swapped = read([...start, me('I hate goblet squats, can you swap them')], {}, on);
      expect(swapped.reply).toMatch(/Goblet squat comes out, .* goes in\. Tap to change your plan\./);
      expect(all(tap(on, swapped.offers))).not.toContain('Goblet squat');
      expect(read([...start, me('can you add burpees')], { reply: 'Added!' }, on).reply).toMatch(/^I can’t add single exercises from here\./);
      expect(planForChat(start, on)).toContain('Dumbbell workout 1: warm-up March on the spot, Arm circles, Cat-cow; main Goblet squat, ');
      expect(planForChat([me('my cat is asleep')], on)).toBe('');
    });

    it('names the first exercise, with a way to open the workout', () => {
      const r = read([...start, me('what do I do first?')], { reply: 'Start with whatever you fancy.', asks: 'none' }, on);
      expect(r).toMatchObject({ reply: 'Start with Dumbbell workout 1. First is March on the spot, 1 minute. Swing your arms, lift your knees. Then Arm circles.', openWorkout: true, offers: [] });
      const waiting = read([...start, me('what do I do first?')], {});
      expect(waiting.reply).toMatch(/^Tap to add your plan, then start with Dumbbell workout 1\./);
      expect(waiting.offers).toEqual(first.offers);
      expect(read([...start, me('which quest should I do first?')], { reply: 'The bank one.', asks: 'none' }, on).reply).toBe('The bank one.');
    });

    it('leaves ordinary talk alone', () => {
      for (const said of ['the squats at the gym yesterday were hard', 'my sister loves lunges', 'thanks!', 'I had a row with my boss', 'I might bridge the gap', 'put my back into it lol', 'put it down to my age', 'keep it simple', 'what a nice morning']) {
        expect(read([...chat, me(said)], { reply: 'I hear you.', asks: 'none' }, on)).toMatchObject({ reply: 'I hear you.', offers: [] });
      }
    });
  });
});
