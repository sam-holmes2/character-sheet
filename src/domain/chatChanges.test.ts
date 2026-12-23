import { describe, expect, it } from 'vitest';
import { describeSheetOperation } from '../adapters/ai';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { catalogueView } from './catalogueView';
import { alike, cardsSoFar, changeLists, describeOffer, dropPassedOver, mayAdd, offerIsOnSheet, offerLines, readOffers, sayMessaging, saysYes, soundsPersonal, waitsForYes, withoutEmptyClaims, withoutFalseClaims, yesToAdding } from './chatChanges';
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
    expect(cardsSoFar(cards, sheet)).toMatch(/^CARDS\nNot added.*: Minion of Later: Taxes$/);
    expect(cardsSoFar(cards, apply(sheet, taxes))).toBe('CARDS\nOn the sheet now: Minion of Later: Taxes');
    expect(cardsSoFar([{}], sheet)).toBe('');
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

  it('never says it is added while the card waits', () => {
    const honest = (reply: string, justAdded = false, ops = minion) => withoutFalseClaims(reply, ops, sheet, justAdded);
    // All real replies from a quick model.
    expect(honest("Added! I've popped Odell on your allies list. It's lovely they helped.")).toBe("It's lovely they helped.");
    expect(honest("A third glue gun? Crikey! I've popped that detail into the Craft Hoarder's minions. Are you ready?")).toBe('A third glue gun? Crikey! Are you ready?');
    expect(honest('Done! The achievement is logged, and the glue gun is officially one of the minions. What next?')).toBe('What next?');
    expect(honest('The quest is on the board. What next?')).toBe('What next?');
    expect(honest('All gone! Anything else?')).toBe('Anything else?');
    expect(honest("It's on the sheet now.")).toBe('Here it is, ready when you are.');
    expect(honest('Added! And ah, the classic coffee trick.')).toBe('Ah, the classic coffee trick.');
    // Ordinary words stay, and so does the offer itself.
    for (const fine of ['Well done you! Shall I add that?', 'Have you added more wool?', 'You have added a lot this week.', 'That is one less thing to carry.', 'Two years is a huge thing.']) expect(honest(fine)).toBe(fine);
    // A yes that did add something may be confirmed, but not together with what still waits.
    expect(honest('Added! Taxes are now on your sheet too.', true)).toBe('Added!');
    expect(honest('Added!', false, [])).toBe('Added!');
  });

  it('keeps what it says about a reminder it did set, beside a card that waits', () => {
    const reminders: SheetOperation[] = [{ type: 'addQuest', quest: { id: 'q-water', title: 'Water the ferns', kind: 'regular' } } as SheetOperation];
    const ally = offer(sheet, { kind: 'ally', name: 'Odell', person: true });
    const honest = (reply: string) => withoutFalseClaims(reply, ally, sheet, false, { reminders });
    for (const fine of ["I've set your reminder for 6.", 'I’ve added watering the ferns for 6.', "I've set a reminder to water the ferns. Shall I add Odell?"]) expect(honest(fine)).toBe(fine);
    expect(honest("I've set your reminder. I've added Odell too.")).toBe("I've set your reminder.");
    expect(honest('I have set that reminder for 6 and added Odell as an ally. Lovely ferns.')).toBe('Your reminder is set. Lovely ferns.');
    expect(honest("Added! I've set your reminder.")).toBe("I've set your reminder.");
    expect(withoutEmptyClaims("I've added your reminder.", true, { reminders })).toBe("I've added your reminder.");
    expect(withoutFalseClaims("I've set your reminder.", ally, sheet, false)).toBe('Here it is, ready when you are.');
    expect(withoutEmptyClaims("I've removed Knots.", false)).toBe('That is still on your sheet, so say “remove it” if you want it gone.');
  });

  it('keeps what it says about how it talks, when that did change beside a card that waits', () => {
    const walk = offer(sheet, { kind: 'quest', title: 'Walk by the canal' });
    const honest = (reply: string, newStyle = 'shorter replies please') => withoutFalseClaims(reply, walk, sheet, false, { newStyle });
    for (const fine of ["Got it, I've changed how I talk. Fancy the walk?", 'Done, shorter replies from now on.']) {
      expect(honest(fine)).toBe(fine);
      expect(honest(fine, '')).not.toBe(fine);
    }
    expect(honest("I've changed how I talk. I've added the walk too.")).toBe("I've changed how I talk.");
    expect(honest("I've changed how I talk and added the walk to your sheet. Ready?")).toBe('I have changed how I talk. Ready?');
    expect(honest('Added! Shorter it is.')).toBe('Shorter it is.');
    expect(honest('Done!')).toBe('I have changed how I talk.');
    expect(withoutEmptyClaims("I've taken the cat questions out.", false, { newStyle: 'stop asking about the cat' })).toBe("I've taken the cat questions out.");
  });

  it('keeps what it says about messaging them, when that did change beside a card that waits', () => {
    const walk = offer(sheet, { kind: 'quest', title: 'Walk by the canal' });
    const honest = (reply: string, messaging = true) => withoutFalseClaims(reply, walk, sheet, false, { messaging });
    for (const fine of ["Done, I'll message you less.", "I've updated my messages. Fancy the walk?", 'Sorted, you will hear from me less often.']) {
      expect(honest(fine)).toBe(fine);
      expect(honest(fine, false)).not.toBe(fine);
    }
    expect(honest("I've updated my messages and added the walk. Ready?")).toBe('I have changed when I message you. Ready?');
    expect(honest("I've added the walk.")).toBe('I have changed when I message you.');
    expect(withoutFalseClaims("I've changed how I talk. Done, I'll message you less.", walk, sheet, false, { messaging: true, newStyle: 'be blunt' })).toBe("I've changed how I talk. Done, I'll message you less.");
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
  });

  it('always says so when it changed when it messages them', () => {
    expect(sayMessaging('Done.')).toBe('Done. I have changed when I message you.');
    expect(sayMessaging('I will message you less often.')).toBe('I will message you less often.');
  });

  it('says so when it claims to have added something and offered no card', () => {
    const real = "Three glue guns? I've noted that one down under your Craft Hoarder enemy. Do you have a favourite?";
    expect(withoutEmptyClaims(real, false)).toBe('Three glue guns? That is not on your sheet yet, so say “add it” if you want it there. Do you have a favourite?');
    expect(withoutEmptyClaims(real, true)).toBe('Three glue guns? Do you have a favourite?');
    for (const fine of ["I've noted that you like tea.", 'I have already added that.', 'Done!', 'The Craft Hoarder is on your sheet.', 'You have added a lot.']) expect(withoutEmptyClaims(fine, false)).toBe(fine);
    expect(readSheetReply({ reply: 'x', changes: [] }, sheet, DAY).noCard).toBe('none offered');
    expect(readSheetReply({ reply: 'x', changes: [], hardDay: true }, sheet, DAY).noCard).toBe('not now');
    expect(readSheetReply({ reply: 'x', changes: [{ kind: 'ally', name: 'Wren' }] }, sheet, DAY)).not.toHaveProperty('noCard');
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
    expect(dropPassedOver(offer(sheet, habit), once, 'hm', 'I can still add the dentist.')).toHaveLength(1);
    // Something sad is heard, not turned into a card.
    const sad = (said: string) => readSheetReply({ reply: 'x', changes: [{ kind: 'minion', boss: 'Later', name: 'Skipping lunch' }] }, sheet, DAY, { offered: [], said }).offers;
    expect(sad('my nan died and I keep skipping lunch')).toEqual([]);
    expect(sad('add skipping lunch, since my nan died')).toHaveLength(1);
    const boss = offer(sheet, { kind: 'enemy', custom: true, name: 'Grief fog', minions: ['Skipping lunch'], pin: true });
    expect(dropPassedOver(offer(sheet, { kind: 'enemy', custom: true, name: 'Grief fog', minions: ['Skipping lunch'], pin: true }), boss, 'hm')).toEqual([]);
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
