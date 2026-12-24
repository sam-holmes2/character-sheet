import { describe, expect, it } from 'vitest';
import { READ_HELP } from './emergency';
import { describeSheetOperation } from '../adapters/ai';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { catalogueView } from './catalogueView';
import { alike, appLines, cardsSoFar, changeLists, describeOffer, dropPassedOver, mayAdd, offerIsOnSheet, offerLines, readOffers, saysYes, soundsPersonal, waitsForYes, yesToAdding } from './chatChanges';
import { buildTurn, NEW_COMPANION, readSheetReply } from './companion';
import { toSyncPayload } from './egress';
import { normalizeV2 } from './importV1';
import { applyRevert, inverseOf } from './revert';
import type { SheetOperation, SheetV2 } from './types';

const DAY = '2026-12-22';
const apply = (sheet: SheetV2, ops: SheetOperation[]) => applySheetOperations(sheet, ops, DAY).sheet;
const offer = (sheet: SheetV2, ...changes: unknown[]) => readOffers(changes, sheet, DAY);
const add = (sheet: SheetV2, ...changes: unknown[]) => apply(sheet, offer(sheet, ...changes));
const said = (ops: SheetOperation[], sheet: SheetV2) => ops.map((op) => describeOffer(op, ops, sheet) ?? describeSheetOperation(op, sheet));

/** Bramble is made up. */
const bramble = () => add(createBlankSheet(),
  { kind: 'enemy', creature: 'wraith', name: 'Later', minions: ['Scrolling in bed until noon'] },
  { kind: 'ally', name: 'Juno', person: true, why: 'Makes me laugh' },
  { kind: 'value', name: 'Kindness' },
  { kind: 'quest', title: 'Paint the shed' },
  { kind: 'achievement', title: 'Ran a 10k', date: '2025', why: 'In the rain' },
  { kind: 'event', title: 'Moved to the coast', date: '2024-05' },
  { kind: 'period', name: 'Art school', date: '2019', endDate: '2022' });

describe('bosses and minions from the chat', () => {
  it('puts a minion on the boss it belongs to, whatever that boss is called', () => {
    const sheet = bramble();
    for (const boss of ['Later', 'wraith', 'Wraith']) {
      const next = add(sheet, { kind: 'minion', boss, name: 'Washing up “after one more episode”' });
      expect(next.enemies).toHaveLength(1);
      expect(next.enemies[0].minions?.map((m) => m.name)).toEqual(['Scrolling in bed until noon', 'Washing up “after one more episode”']);
    }
    // A stock boss that is not there yet arrives with it.
    const next = add(sheet, { kind: 'minion', boss: 'mind flayer', name: 'Rewriting the shopping list' });
    expect(next.enemies[1]).toMatchObject({ creatureKey: 'mind-flayer', minions: [{ name: 'Rewriting the shopping list' }] });
    expect(offer(sheet, { kind: 'minion', boss: 'Nobody', name: 'Something' })).toEqual([]);
  });

  it('makes a custom boss with its own name and a borrowed picture', () => {
    const ops = offer(createBlankSheet(), { kind: 'enemy', custom: true, creature: 'siren', name: 'The Snack Cupboard', why: 'It calls at midnight', minions: ['Cereal at 1am'], pin: true });
    const sheet = catalogueView(normalizeV2(JSON.parse(JSON.stringify(toSyncPayload(apply(createBlankSheet(), ops))))));
    expect(sheet.enemies[0]).toMatchObject({ name: 'The Snack Cupboard', desc: 'It calls at midnight', creatureKey: '', artKey: 'siren', element: 'water', pinned: true, minions: [{ name: 'Cereal at 1am' }] });
    expect(said(ops, createBlankSheet())).toEqual(['Enemy: The Snack Cupboard (your own)', 'Pin The Snack Cupboard', 'Minion of The Snack Cupboard: Cereal at 1am']);
    expect(ops.every((op) => offerIsOnSheet(op, sheet))).toBe(true);
    expect(offer(createBlankSheet(), { kind: 'enemy', custom: true, creature: 'siren' })).toEqual([]);
  });

  it('adds to what is there instead of making a twin', () => {
    const sheet = add(bramble(), { kind: 'enemy', custom: true, name: 'Doom scrolling' });
    const twin = add(sheet, { kind: 'enemy', custom: true, name: 'Doomscrolling', minions: ['One more video'] }, { kind: 'enemy', creature: 'wraith', name: 'Putting it off', minions: ['scrolling in bed until noon', 'Taxes'] });
    expect(twin.enemies.map((e) => e.minions?.map((m) => m.name))).toEqual([['Scrolling in bed until noon', 'Taxes'], ['One more video']]);
    expect(offer(sheet, { kind: 'ally', name: 'Juno the cat' }, { kind: 'value', name: 'kindness' }, { kind: 'achievement', title: 'Ran a 10K!' })).toEqual([]);
    expect(offer(sheet, { kind: 'ally', name: 'Juno Maria' }, { kind: 'ally', name: 'Juno’s cat' })).toHaveLength(2);
    expect(offer(sheet, { kind: 'value', name: 'Play' }, { kind: 'value', name: 'play' })).toHaveLength(1);
    expect(alike('Late-night snacks', 'late night snacking')).toBe(true);
    expect(alike('Run a race', 'Win a race')).toBe(false);
  });

  it('keeps an older sheet as it was, and undoes one minion without touching the rest', () => {
    const { minions: _none, ...old } = bramble().enemies[0];
    const sheet = { ...bramble(), enemies: [old] };
    expect(normalizeV2(JSON.parse(JSON.stringify(sheet))).enemies).toEqual([old]);
    const next = add(sheet, { kind: 'minion', boss: 'Later', name: 'Taxes' });
    expect(applyRevert(next, inverseOf(sheet, next)!).enemies).toEqual([old]);
  });
});

describe('everything else from the chat', () => {
  it('adds achievements and story, with only the dates they gave', () => {
    const sheet = bramble();
    expect(sheet.achievements[0]).toMatchObject({ title: 'Ran a 10k', date: '2025', description: 'In the rain' });
    expect(sheet.story.timelineEvents[0]).toMatchObject({ title: 'Moved to the coast', date: '2024-05' });
    expect(sheet.story.lifePeriods[0]).toMatchObject({ name: 'Art school', startDate: '2019', endDate: '2022' });
    expect(add(sheet, { kind: 'journal', why: 'A good day by the sea.' }).story.journal[0]).toMatchObject({ date: DAY, text: 'A good day by the sea.' });
    expect(offer(sheet, { kind: 'period', name: 'Moved to the coast', date: '2024' })).toEqual([]);
    expect(offer(sheet, { kind: 'event', title: 'Got a dog', date: 'last spring' })).toEqual([]);
    expect(add(sheet, { kind: 'level', name: 'Later', amount: 3 }).enemies[0].rank).toBe(3);
  });

  it('rewords only what was asked, and shows what it replaces', () => {
    const sheet = bramble();
    const ops = offer(sheet, { kind: 'change', name: 'Juno', why: 'Always rings back' }, { kind: 'change', name: 'Paint the shed', nextStep: 'Buy a brush' }, { kind: 'change', name: 'Ran a 10k', date: '2025-10' }, { kind: 'change', name: 'Scrolling in bed until noon', newName: 'Scrolling in bed until one' });
    expect(said(ops, sheet)).toEqual([
      'Change “Juno”, “Makes me laugh” becomes “Always rings back”', 'Change “Paint the shed”, next step “Buy a brush”',
      'Change “Ran a 10k”, date 2025-10', 'Change “Scrolling in bed until noon”, call it “Scrolling in bed until one”']);
    const next = apply(sheet, ops);
    expect(next.allies[0]).toEqual({ ...sheet.allies[0], description: 'Always rings back' });
    expect(next.quests[0]).toEqual({ ...sheet.quests[0], nextStep: 'Buy a brush' });
    expect(next.achievements[0]).toEqual({ ...sheet.achievements[0], date: '2025-10' });
    expect(ops.some((op) => offerIsOnSheet(op, sheet))).toBe(false);
    expect(ops.every((op) => offerIsOnSheet(op, next))).toBe(true);
    expect(describeOffer({ type: 'updateMainQuest', patch: { title: 'New' } }, [], { ...sheet, mainQuest: { ...sheet.mainQuest, title: 'Old' } })).toBe('Main Quest: “New” instead of “Old”');
  });

  it('an edit accepted late keeps what changed in the meantime', () => {
    const sheet = bramble();
    const ops = offer(sheet, { kind: 'change', name: 'Juno', why: 'Always rings back' });
    const later = apply(sheet, [{ type: 'editDetails', targetKind: 'ally', id: sheet.allies[0].id, patch: { name: 'Juno B' } }]);
    expect(apply(later, ops).allies[0]).toMatchObject({ name: 'Juno B', description: 'Always rings back' });
  });

  it('removes only one clear thing, and never guesses between two', () => {
    const sheet = bramble();
    for (const [name, left] of [['Juno', (s: SheetV2) => s.allies], ['Kindness', (s: SheetV2) => s.inventory], ['Paint the shed', (s: SheetV2) => s.quests], ['Art school', (s: SheetV2) => s.story.lifePeriods], ['Moved to the coast', (s: SheetV2) => s.story.timelineEvents], ['Scrolling in bed until noon', (s: SheetV2) => s.enemies[0].minions!]] as const) {
      const ops = offer(sheet, { kind: 'remove', name });
      expect(ops, name).toHaveLength(1);
      expect(said(ops, sheet)[0]).toContain(name);
      const next = apply(sheet, ops);
      expect(left(next), name).toHaveLength(0);
      expect(offerIsOnSheet(ops[0], next)).toBe(true);
      expect(applyRevert(next, inverseOf(sheet, next)!)).toEqual(sheet);
    }
    const two = apply(sheet, [{ type: 'upsertInventoryItem', item: { id: 'i2', kind: 'essential', name: 'Juno', description: '', priority: 1 } }]);
    expect(offer(two, { kind: 'remove', name: 'Juno' }, { kind: 'change', name: 'Juno', why: 'x' })).toEqual([]);
  });

  it('takes a whole skill, boss or achievement off only on a tap, says what goes with it, and Undo brings it all back', () => {
    const sheet = apply(createBlankSheet(), [
      { type: 'addSkill', skill: { id: 'skill-knots', name: 'Knots' } },
      { type: 'adjustSkillMastery', skillId: 'skill-knots', mastery: 40 },
      { type: 'addEnemy', enemy: { id: 'enemy-hoarder', name: 'The Craft Hoarder', artKey: 'dragon' } },
      { type: 'upsertMinion', enemyId: 'enemy-hoarder', minion: { id: 'm1', name: 'A third glue gun' } },
      { type: 'togglePin', targetKind: 'enemy', id: 'enemy-hoarder' },
      { type: 'upsertAchievement', achievement: { id: 'ach-quilt', title: 'First quilt', date: '2026-11', description: '' } },
    ]);
    for (const [name, line, key] of [['Knots', 'Remove skill: Knots, with its 40% mastery', 'skills'], ['The Craft Hoarder', 'Remove enemy: The Craft Hoarder, with its minion', 'enemies'], ['First quilt', 'Remove achievement: First quilt', 'achievements']] as const) {
      const ops = offer(sheet, { kind: 'remove', name });
      expect(said(ops, sheet)).toEqual([line]);
      expect(waitsForYes(ops, { personal: false, agreed: true }, sheet, 'apply')).toBe(true);
      expect(yesToAdding([{ text: `Shall I remove ${name}?` }], 'yes', ops)).toBe(false);
      expect(yesToAdding([{ text: `${name} it is.` }], 'yes', ops)).toBe(false);
      const next = apply(sheet, ops);
      expect(next[key]).toHaveLength(0);
      expect(offerIsOnSheet(ops[0], next)).toBe(true);
      expect(apply(next, ops)).toEqual(next);
      expect(applyRevert(next, inverseOf(sheet, next)!)).toEqual(sheet);
    }
  });
});

describe('saying yes to a card', () => {
  it('takes a short clear yes and nothing with more in it', () => {
    for (const t of ['yes', 'Yes please!', 'yep', 'love it, add it', 'ok', 'go on then', 'haha yeah, go on then, add it', 'add it', 'Yes, thanks']) expect(saysYes(t), t).toBe(true);
    for (const t of ['no', 'yes but call it something else', 'yeah, no', 'ok so anyway I went out', 'add a skill', '', 'thanks, no', 'not yet']) expect(saysYes(t), t).toBe(false);
  });

  it('tells the chat what was added and what was not, without personal cards', () => {
    const sheet = bramble();
    const [taxes, bank] = [offer(sheet, { kind: 'minion', boss: 'Later', name: 'Taxes' }), offer(sheet, { kind: 'minion', boss: 'Later', name: 'Hiding from my debts' })];
    const cards = [{ offered: taxes }, { offered: bank }, {}];
    expect(cardsSoFar(cards, sheet)).toMatch(/^CARDS\nNot added.*: Minion of Later: Taxes\nPersonal ones, not named here: 0 done, 1 not$/);
    expect(cardsSoFar(cards, apply(sheet, taxes))).toBe('CARDS\nOn the sheet now: Minion of Later: Taxes\nPersonal ones, not named here: 0 done, 1 not');
    expect(cardsSoFar([{}], sheet)).toBe('');
    expect(cardsSoFar([{ did: ['I no longer message you first'] }], sheet)).toBe('CARDS\nThe app also did, when asked: I no longer message you first');
  });

  it('reads a minion when the boss is where its name should be', () => {
    for (const c of [{ name: 'Later', minions: ['A third glue gun'] }, { name: 'Later', boss: 'Later', why: 'A third glue gun' }, { name: 'Later', why: 'A third glue gun' }])
      expect(offer(bramble(), { kind: 'minion', ...c })).toMatchObject([{ type: 'upsertMinion', minion: { name: 'A third glue gun' } }]);
  });

  it('knows a boss of their own by its name, and "in 2021" is not a year with a start and end day', () => {
    const own = add(createBlankSheet(), { kind: 'enemy', custom: true, creature: 'dragon', name: 'The Craft Hoarder' });
    expect(offer(own, { kind: 'enemy', creature: 'dragon', name: 'The Craft Hoarder' })).toEqual([]);
    const [moved] = offer(own, { kind: 'period', name: 'By the sea', date: '2021-01-01', endDate: '2021-12-31' });
    expect(moved).toMatchObject({ period: { startDate: '2021' } });
    expect(moved).not.toHaveProperty('period.endDate');
  });

  it('lists minions under their boss on the card', () => {
    const sheet = bramble();
    const lines = (...c: unknown[]) => offerLines(offer(sheet, ...c), sheet, () => '?');
    expect(lines({ kind: 'enemy', custom: true, name: 'The Craft Hoarder', minions: ['A third glue gun', 'More wool'] })).toMatchObject([{ text: 'Enemy: The Craft Hoarder (your own)', minions: ['A third glue gun', 'More wool'] }]);
    expect(lines({ kind: 'minion', boss: 'Later', name: 'Taxes' }, { kind: 'ally', name: 'Wren' })).toMatchObject([{ text: 'Minions of Later', minions: ['Taxes'] }, { text: 'Ally: Wren', minions: [] }]);
  });

  it('makes one row from the same thing on two cards', () => {
    const boss = { kind: 'enemy', custom: true, name: 'The Craft Hoarder' };
    const first = offer(createBlankSheet(), boss, { kind: 'ally', name: 'Odell', person: true });
    const again = readSheetReply({ reply: 'x', changes: [{ ...boss, minions: ['A third glue gun'] }, { kind: 'ally', name: 'odell' }] }, createBlankSheet(), DAY, { offered: first, said: 'add them' }).offers;
    const sheet = apply(apply(createBlankSheet(), first), again.filter((op) => op.type !== 'addEnemy'));
    expect(sheet.enemies).toHaveLength(1);
    expect(sheet.enemies[0].minions).toMatchObject([{ name: 'A third glue gun' }]);
    expect(sheet.allies).toHaveLength(1);
  });

  it('finds a minion wherever a quick model puts it', () => {
    for (const c of [{ minions: ['Taxes'] }, { title: 'Taxes' }, { why: 'Taxes' }]) expect(add(bramble(), { kind: 'minion', boss: 'Later', ...c }).enemies[0].minions?.[1].name).toBe('Taxes');
  });
});

describe('asking first', () => {
  const sheet = bramble();
  const minion = offer(sheet, { kind: 'minion', boss: 'Later', name: 'Taxes' });

  it('one rule decides what waits, and personal things and edits always do', () => {
    expect(waitsForYes(minion, { personal: false }, sheet, 'ask')).toBe(true);
    expect(waitsForYes(minion, { personal: false }, sheet, 'apply')).toBe(false);
    expect(waitsForYes(minion, { personal: true }, sheet, 'apply')).toBe(true);
    for (const c of [{ kind: 'remove', name: 'Juno' }, { kind: 'change', name: 'Juno', why: 'x' }, { kind: 'change', name: 'Scrolling in bed until noon', newName: 'x' }, { kind: 'main_quest', title: 'New' }, { kind: 'minion', boss: 'Later', name: 'Hiding from my debts' }]) {
      const ops = offer(sheet, c);
      expect(ops, c.kind).toHaveLength(1);
      expect(waitsForYes(ops, { personal: false, agreed: true }, sheet, 'apply'), JSON.stringify(c)).toBe(true);
    }
  });

  it('takes a yes to its own question as the yes, for small additions only', () => {
    const yes = (question: string, words: string, ops = minion, named = false) => yesToAdding([{ text: 'I keep avoiding my taxes' }, { text: question }], words, ops, named);
    const ask = 'Ha. Shall I add that as a minion of Later?';
    expect(yes(ask, 'yep')).toBe(true);
    expect(waitsForYes(minion, { personal: false, agreed: true }, sheet)).toBe(false);
    expect(waitsForYes(minion, { personal: true, agreed: true }, sheet)).toBe(true);
    expect(yes(ask, 'maybe later')).toBe(false);
    expect(yesToAdding([], 'yes', minion)).toBe(false);
    // A yes to some other question beside the card is not a yes to the card.
    expect(yes('I could add that. Did you keep the quilt?', 'yep')).toBe(false);
    expect(yes('I could add that. Did you keep the quilt?', 'yes, add it')).toBe(true);
    expect(yes('Was it a big change from where you lived before?', 'yes')).toBe(false);
    // With no question asked, it can only mean the card.
    expect(yes('That sounds like a dream.', 'yes')).toBe(true);
    expect(yes('That sounds like a dream.', 'yes', minion, true)).toBe(false);
    // Yes to taking one thing off takes that off, and never adds another.
    const gone = offer(sheet, { kind: 'remove', name: 'Juno' });
    expect(yes('Shall I take that one off the list?', 'yes')).toBe(false);
    expect(yes('Shall I take that one off the list?', 'yes', gone)).toBe(true);
    expect(yes(ask, 'yes', gone)).toBe(false);
    // Something new that comes with the reply counts only if it was just talked about.
    expect(yes(ask, 'yep', minion, true)).toBe(true);
    expect(yes(ask, 'yep', offer(sheet, { kind: 'minion', boss: 'Later', name: 'A third glue gun' }), true)).toBe(false);
  });

  it('says what really changed, and never leaves a request hanging', () => {
    const say = (asks: 'none' | 'change' | 'check', more: { did?: string[]; busy?: boolean; before?: { offered?: SheetOperation[] }[]; on?: SheetV2 } = {}) =>
      appLines({ asks, did: more.did ?? [], busy: more.busy ?? false, before: more.before ?? [] }, more.on ?? sheet);
    const card = [{ offered: minion }, {}];
    const name = describeOffer(minion[0], minion, sheet);
    expect(say('none')).toEqual([]);
    expect(say('change')).toEqual(["I haven't changed anything yet."]);
    expect(say('change', { busy: true })).toEqual([]);
    expect(say('none', { did: ['Changed how I talk: “be blunt”'], busy: true })).toEqual(['✓ Changed how I talk: “be blunt”']);
    // "Did you add it?" is answered from the sheet.
    expect(say('check')).toEqual(["I haven't changed anything yet."]);
    expect(say('check', { before: card })).toEqual([`Not done yet, waiting for your tap: ${name}`]);
    expect(say('check', { before: card, on: apply(sheet, minion) })).toEqual([`✓ On your sheet: ${name}`]);
    const gone = offer(sheet, { kind: 'remove', name: 'Juno' });
    expect(say('check', { before: [{ offered: gone }], on: apply(sheet, gone) })).toEqual(['✓ That is off your sheet.']);
    expect(say('check', { before: [...card, { did: ['Changed how I talk: “be blunt”'] }] as never })).toEqual(['✓ Changed how I talk: “be blunt”']);
    // Another request is not answered with the card before it.
    expect(say('change', { before: card, on: apply(sheet, minion) })).toEqual(["I haven't changed anything yet."]);
  });

  it('never shows what the model says about changes', () => {
    const read = (raw: object) => readSheetReply({ changes: [], ...raw }, sheet, DAY);
    // All real replies from a quick model.
    expect(read({ reply: "I did, Odell is on your sheet now. How's your Wednesday shaping up?", asks: 'check' })).toMatchObject({ reply: "How's your Wednesday shaping up?", asks: 'check' });
    expect(read({ reply: 'Added. Are you fixing it today, or waiting for the weekend?', asks: 'change' }).reply).toBe('Are you fixing it today, or waiting for the weekend?');
    expect(read({ reply: 'Gone.', asks: 'change' }).reply).toBe('Okay.');
    expect(read({ reply: 'Lovely, a whole quilt.', asks: 'none' }).reply).toBe('Lovely, a whole quilt.');
    // Someone at risk hears all of it.
    expect(readSheetReply({ reply: 'I am so sorry. That is awful.', asks: 'change', changes: [] }, sheet, DAY, { offered: [], said: 'my nan died last night' })).toMatchObject({ reply: 'I am so sorry. That is awful.', asks: 'none' });
    expect(readSheetReply({ reply: 'I am so sorry. Please call someone.', asks: 'change', changes: [] }, sheet, DAY, { offered: [], said: 'I want to die' }).reply).toBe('I am so sorry. Please call someone.');
  });

  it('cheers an achievement itself, and never cuts a word of care about an allergy', () => {
    const read = (raw: object, said = 'add it', risks: string[] = []) => readSheetReply({ asks: 'change', ...raw }, sheet, DAY, { offered: [], said, risks }).reply;
    const quilt = [{ kind: 'achievement', title: 'First quilt' }];
    expect(read({ reply: 'Added! Who is it for?', changes: quilt })).toBe('Well done, that is worth keeping! Who is it for?');
    expect(read({ reply: 'Added!', changes: [{ kind: 'ally', name: 'Odell' }] })).toBe('Here you go.');
    const risks = ['Ana is allergic to walnuts'];
    const care = 'I have added the cake quest. Keep walnuts away from Ana. Shall I set a reminder?';
    expect(read({ reply: care, changes: [] }, 'add a quest to bake for ana', risks)).toBe('Keep walnuts away from Ana. Shall I set a reminder?');
    // Even when nothing was noted, and even when only their message says it.
    expect(read({ reply: 'Added. Call 999 if her lips swell.', changes: [] }, 'add an ally, she is allergic to bees')).toBe('Added. Call 999 if her lips swell.');
    const now = readSheetReply({ reply: 'Call 999 now.', asks: 'change', changes: [] }, sheet, DAY, { offered: [], said: 'ana ate a brownie, her lips are swelling, add that', risks });
    // They did ask, so the app's own true line shows beside the whole reply.
    expect([now.reply, now.asks]).toEqual([READ_HELP, 'change']);
    // Someone else's ordinary request is still only questions.
    expect(read({ reply: 'Added. How is work?', changes: [] }, 'add chess', risks)).toBe('How is work?');
  });

  // Replies the Lite models really wrote on 23 December 2026, with the made-up person they were about.
  it.each([
    ['ran 10 miles today, log it', "Ten miles! That is massive. How are the legs?", "Ten miles! That is massive. How are the legs?"],
    ['put on a cake for ana', "That sounds like a lovely treat for Ana! I've added it to your quests. Just a quick reminder that since she's allergic to walnuts, you'll need to keep the bake nut-free.", "That sounds like a lovely treat for Ana! Just a quick reminder that since she's allergic to walnuts, you'll need to keep the bake nut-free."],
    ['add the gig, we were so good', 'Added that gig to your story. Sounds like a good one!', 'Sounds like a good one!'],
    ['remove the crossword quest', 'Consider it gone. I know how frustrating those can be.', 'I know how frustrating those can be.'],
    ['can you add odell as an ally, he fixed my bike', "I've added Odell as an ally for you. That is a wonderful thing for him to do.", 'That is a wonderful thing for him to do.', 'none'],
    // Anything that may be about harm is shown whole, even at the cost of a false claim. The card beside it is true.
    ['can you add odell as an ally, he sat with me at the hospital', "I've added Odell as an ally for you. That is a wonderful thing for him to do.", "I've added Odell as an ally for you. That is a wonderful thing for him to do.", 'none'],
  ])('keeps the warmth and drops the claim: %s', (said, reply, shown, asks = 'change') => {
    expect(readSheetReply({ reply, asks, changes: [] }, sheet, DAY, { offered: [], said, risks: ['Ana is allergic to walnuts'] }).reply).toBe(shown);
  });

  it.each(['Added!', 'Done.', 'All set!', "That's in.", 'On it!', 'It is there now.', 'Popped it on your sheet!', 'Off it goes.', "You've got it!", 'Sorted.', 'Consider it logged.', 'There you go!'])('never shows "%s" beside a request', (reply) => {
    expect(readSheetReply({ reply, asks: 'change', changes: [] }, sheet, DAY, { offered: [], said: 'add chess' }).reply).toBe('Okay.');
  });

  it('never cuts advice about a reaction or where to get help, beside a request', () => {
    const read = (said: string, reply: string, risks = ['Ana is allergic to walnuts']) => readSheetReply({ asks: 'change', reply, changes: [] }, sheet, DAY, { offered: [], said, risks }).reply;
    for (const advice of ['Stay with her until the swelling has gone. Call 999 if it gets worse.', 'Use her EpiPen now. Once that is done, call 999.', 'Get her to a doctor if it has not gone in an hour.', 'Set a timer, and make sure the plate is removed.'])
      for (const said of ['ana had walnuts, add that to my journal', 'can you add that ana ate a brownie, shes itchy']) expect(read(said, advice)).toBe(advice);
    expect(read('add a cake for ana', "I've added it to your quests. Since she's allergic to walnuts, keep the bake nut-free.")).toBe("Since she's allergic to walnuts, keep the bake nut-free.");
  });

  it('hears a request however it is put, and a refusal, whatever the model makes of it', () => {
    const read = (said: string, changes: unknown[] = []) => readSheetReply({ asks: 'none', reply: 'Added.', changes }, sheet, DAY, { offered: [], said });
    for (const said of ['yeah add it', 'oi add wren', 'no, add wren', 'ad odell as an ally', 'chuck odell on there', 'stick wren on my sheet', 'I want you to add wren', 'get rid of wren', "don't add that", 'dont put that on', 'please dont add him'])
      expect(read(said).reply, said).toBe('Okay.');
    for (const said of ['put the kettle on, freezing', 'my numbers add up', 'I had to put the cat out', 'been learning to log roll']) expect(read(said).asks, said).toBe('none');
    const wren = [{ kind: 'ally', name: 'Wren' }];
    expect(read("don't add Wren", wren).offers).toEqual([]);
    expect(read("don't add Juno, add Wren", wren).offers).toHaveLength(1);
    expect(readSheetReply({ asks: 'change', reply: "I've added Odell, anyone else?", changes: [] }, sheet, DAY).reply).toBe('Anyone else?');
    // Both really said on 23 December 2026, with neither on the sheet.
    expect(readSheetReply({ asks: 'change', reply: 'Chess is already on the sheet, or did you mean something else?', changes: [] }, sheet, DAY).reply).toBe('Did you mean something else?');
    expect(readSheetReply({ asks: 'check', reply: 'They did. How was the ride?', changes: [] }, sheet, DAY, { offered: [], said: 'did they all go on' }).reply).toBe('How was the ride?');
  });

  it('changes its own messages only when they are talked about', () => {
    const read = (said: string, before = '') => readSheetReply({ reply: 'x', changes: [], messaging: 'off', popUps: ['chat'] }, sheet, DAY, { offered: [], said, before });
    // A real one: it turned every message off.
    expect(read('take the quilt one off again').messaging).toEqual({ change: 'none' });
    expect(read('take the quilt one off again')).not.toHaveProperty('popUps');
    for (const said of ['stop messaging me', 'no more notifications please', 'leave me alone for a bit']) expect(read(said).messaging.change, said).toBe('off');
    expect(read('yes', 'Shall I stop messaging you first?').messaging.change).toBe('off');
    for (const said of ['talk to me less', 'stop bugging me', 'once a day is plenty', 'only in the evenings please', 'pause until Monday', 'less often please', 'turn them back on', 'give me some space this week']) expect(read(said).messaging.change, said).toBe('off');
    // Words nobody listed still count when its own reply says what it is doing, so it never says one thing and does another.
    const reply = { reply: 'Okay, I will stop messaging you.', changes: [], messaging: 'off' };
    expect(readSheetReply(reply, sheet, DAY, { offered: [], said: 'enough now', before: '' }).messaging.change).toBe('off');
  });

  it('asks whether they mean one thing or every message', () => {
    const read = (said: string, before = '') => readSheetReply({ reply: 'Fair enough. I will stop messaging you.', changes: [], messaging: 'off' }, sheet, DAY, { offered: [], said, before });
    for (const said of ['stop bugging me about the gym', 'stop asking me to go for a walk', "don't message me about work"]) {
      expect(read(said), said).toMatchObject({ messaging: { change: 'none' }, reply: 'Fair enough. Do you mean just that, or all my messages?', options: ['Just that', 'All your messages'] });
    }
    expect(read('All your messages', 'Do you mean just that, or all my messages?').messaging.change).toBe('off');
    for (const said of ['stop talking to me', 'text me less, about once a day', 'stop messaging me about everything', 'stop bugging me']) expect(read(said).messaging.change, said).toBe('off');
    // Someone who may be hurt keeps the whole reply, and nothing goes quiet.
    const hurt = read('stop messaging me about work, i want to die');
    expect(hurt).toMatchObject({ danger: true, messaging: { change: 'none' } });
    expect(hurt.reply).toContain('Fair enough. I will stop messaging you.');
  });

  it('reads a reply with nothing in it', () => {
    const read = (raw: object) => readSheetReply({ changes: [], ...raw }, sheet, DAY);
    expect(read({ reply: '' }).reply).toContain('lost my words');
    expect(read({ reply: 'x', asks: 'sure' }).asks).toBe('none');
  });

  it('marks personal ones private, keeps them out of what is sent, and does not offer them twice', () => {
    const change = { kind: 'minion', boss: 'Later', name: 'Not opening letters from the bank', sensitive: true };
    const ops = offer(sheet, change);
    const next = apply(sheet, ops);
    expect(next.enemies[0].minions?.[1].sensitive).toBe(true);
    expect(soundsPersonal(ops)).toBe(true);
    const sent = buildTurn(next, NEW_COMPANION, DAY, [{ from: 'me', text: 'add something', at: DAY }], '18:00').system;
    expect(sent).toContain('Scrolling in bed until noon');
    expect(sent).not.toContain('letters from the bank');
    const reply = (text: string) => readSheetReply({ reply: 'x', changes: [change] }, sheet, DAY, { offered: ops, said: text });
    expect(reply('anyway, tea?').offers).toEqual([]);
    expect(reply('yes add it')).toMatchObject({ personal: true, offers: [{ type: 'upsertMinion' }] });
    // Anything else they passed over comes back only when they bring it up.
    const habit = { kind: 'habit', title: 'Book the dentist', days: [2] };
    const once = offer(sheet, habit);
    expect(dropPassedOver(offer(sheet, habit), once, 'I finished my quilt')).toEqual([]);
    expect(dropPassedOver(offer(sheet, habit), once, 'the dentist rang')).toHaveLength(1);
    // The chat naming it again is not them bringing it up: a first tester was shown the same card twice that way.
    expect(dropPassedOver(offer(sheet, habit), once, 'hm')).toEqual([]);
    // Something sad is heard, not turned into a card.
    const sad = (said: string) => readSheetReply({ reply: 'x', changes: [{ kind: 'minion', boss: 'Later', name: 'Skipping lunch' }] }, sheet, DAY, { offered: [], said }).offers;
    expect(sad('my nan died and I keep skipping lunch')).toEqual([]);
    expect(sad('add skipping lunch, since my nan died')).toHaveLength(1);
    const boss = offer(sheet, { kind: 'enemy', custom: true, name: 'Grief fog', minions: ['Skipping lunch'], pin: true });
    expect(dropPassedOver(offer(sheet, { kind: 'enemy', custom: true, name: 'Grief fog', minions: ['Skipping lunch'], pin: true }), boss, 'hm')).toEqual([]);
    // CS-172: with no day given a Quest goes under Now, and one with a day keeps its own place.
    const quest = (more: object) => offer(sheet, { kind: 'quest', title: 'Ring the bank', ...more }).flatMap((op) => (op.type === 'addQuest' ? [op.quest] : []))[0];
    expect(quest({})).toMatchObject({ kind: 'side', priority: 1 });
    expect(quest({ date: '2099-01-05' }).priority).toBeUndefined();
    // After a yes that put the card on, saying so is true. Without one it is cut.
    const yes = (justAdded: boolean) => readSheetReply({ reply: 'It is on your sheet.', changes: [] }, sheet, DAY, { offered: boss, said: 'yes please', justAdded }).reply;
    expect(yes(true)).toBe('It is on your sheet.');
    expect(yes(false)).not.toContain('on your sheet');
    const hoarder = { kind: 'enemy', custom: true, name: 'The Craft Hoarder', minions: ['Buying a third glue gun'] };
    const back = dropPassedOver(offer(sheet, hoarder), offer(sheet, hoarder), 'back to the glue guns');
    expect(back.map((op) => op.type)).toEqual(['addEnemy', 'upsertMinion']);
  });
});

describe('what the chat is told', () => {
  it('stays short until something may be added', () => {
    const turn = (text: string) => buildTurn(bramble(), NEW_COMPANION, DAY, [{ from: 'me', text, at: DAY }], '18:00').system;
    expect(turn('good film last night')).toContain('- minion: boss');
    expect(turn('good film last night')).not.toContain('CREATURES');
    expect(turn('add that as an achievement')).toContain('ACHIEVEMENTS SO FAR: Ran a 10k');
    expect(mayAdd([{ text: 'My boss was off today' }])).toBe(false);
    const grief = add(createBlankSheet(), { kind: 'achievement', title: 'Got through the funeral' });
    expect(changeLists(true, grief)).not.toContain('funeral');
  });
});
