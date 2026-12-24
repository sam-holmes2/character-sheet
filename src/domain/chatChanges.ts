/**
 * CS-164: what the sheet can offer to add or change from a chat, and how an offer becomes a real sheet change.
 * How the sheet talks lives in companion.ts, and what it remembers in recall.ts.
 */
import { CORE_BESTIARY, CORE_CLASSES } from './catalogue';
import { ALLY_PICTURES, classLines, creatureLines } from './quickstart';
import { parseHHMM } from './activityMenu';
import { addDays } from './recurrence';
import { openDates } from './questSchedule';
import { isSensitive } from './recall';
import { withWorkout } from './workout';
import { sensitiveIds } from './egress';
import { applySheetOperations } from './actions';
import { EDIT_FIELDS, EDIT_KINDS, editIsOnSheet, editLine, editRules, freshEdit, questEditLines, questEdits, readEdit, rowEdits, weeklyFrom } from './chatEdits';
import { CHECKIN_MEASURES, type DetailsKind, type DetailsPatch, type Enemy, type EnemyRank, type MeasureId, type Quest, type SheetOperation, type SheetV2, type TimelineCategory } from './types';

/**
 * Whether small additions wait for a tap ('ask') or go straight on with an Undo ('apply'). This is the only switch:
 * the instructions and the chat both follow it.
 */
export type SmallChanges = 'ask' | 'apply';
export const SMALL_CHANGES: SmallChanges = 'ask';

/** Changes that only ever add something. Anything not listed here always waits for a yes. */
const ONLY_ADDS: ReadonlySet<SheetOperation['type']> = new Set([
  'addQuest', 'addSkill', 'addEnemy', 'upsertAlly', 'upsertInventoryItem', 'upsertAchievement', 'upsertTimelineEvent', 'upsertLifePeriod',
  'upsertJournalEntry', 'upsertMinion', 'setQuestDone', 'checkIn', 'togglePin', 'toggleSensitive', 'appendInboxEntry', 'logActivity', 'logRest', 'upsertTitle',
]);

/** Personal things, and anything that rewords or removes what is there, need a yes whatever the switch says. */
export function waitsForYes(ops: readonly SheetOperation[], { personal, agreed = false }: { personal: boolean; /** They have just said yes to being asked about it. */ agreed?: boolean }, sheet: SheetV2, rule: SmallChanges = SMALL_CHANGES): boolean {
  return (rule === 'ask' && !agreed) || personal || soundsPersonal(ops) || ops.some((op) => !ONLY_ADDS.has(op.type) || rewords(op, sheet) || isOff(op));
}

/** Showing something private again, or unpinning it. Never an addition. */
const isOff = (op: SheetOperation) => (op.type === 'togglePin' || op.type === 'toggleSensitive') && op.on === false;
/** Whether it changes something already on the sheet, though the same kind of change can also add one. */
function rewords(op: SheetOperation, sheet: SheetV2): boolean {
  const id = op.type === 'upsertJournalEntry' ? op.entry.id : op.type.startsWith('upsert') ? newRow(op)?.id : undefined;
  const { story } = sheet;
  return !!id && !offerIsOnSheet(op, sheet) && [sheet.allies, sheet.inventory, sheet.achievements, sheet.earnedTitles ?? [], story.journal, story.timelineEvents, story.lifePeriods, ...sheet.enemies.map((e) => e.minions ?? [])].some((rows) => rows.some((r) => r.id === id));
}

/** Health, grief, relationships or money, marked by the model or plain from the words. */
export function soundsPersonal(ops: readonly SheetOperation[]): boolean {
  return ops.some((op) => op.type === 'toggleSensitive' || (op.type === 'addQuest' && !!op.quest.sensitive) || (op.type === 'upsertMinion' && !!op.minion.sensitive) || isSensitive(wordsIn(op)));
}

/** The words an offer would put on the sheet, without ids or keys. */
function wordsIn(op: SheetOperation): string {
  const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (/^(id|type|kind|date)$|Id$|Key$/.test(k) ? [] : texts(x))) : []);
  return texts(op).join(' ');
}

/** The class, creature and picture lists and the rarer kinds are long, so they go only when they may be needed. */
const ABOUT_ADDING = /\b(add?|(put|stick|chuck|pop|bung) (it|that|them|.{1,40} (in|on))|get rid|skil+s?|class(es)?|enem(y|ies)|creatures?|monsters?|minions?|ally|allies|achievements?|story|pin|pet|sheet|good at|rename|remove|delete|update|edit|take .{1,40} off)\b/i;
export const mayAdd = (messages: readonly { text: string }[]) => messages.slice(-3).some((m) => ABOUT_ADDING.test(m.text));

/** How to change what is there goes only when they may be asking for it, for the same reason. */
const ABOUT_EDITING = /\b(add?|get rid|rename|remove|delete|update|edit|pin|take .{1,40} off|chang\w*|mov(e|ed|ing)|resched\w*|postpone\w*|push .{1,40} (back|to)|skip\w*|un(pin|tick|do|did|done|hide|pause)\w*|bring .{1,40} back|restore|every (other|\d|day|week|month|year|mon|tue|wed|thu|fri|sat|sun)\w*|repeat\w*|priority|urgent|steps?|log\w*|did|done|finished|went|ran|walked|private|hide|hidden|titles?|wear|settings?|background|importan\w*|inbox|jot|note|instead|swap|turn .{0,30}\b(on|off)|hp|scene|top of)\b/i;
/** What is in the Inbox is their own jotting, so it goes along only when they bring the Inbox up. */
export const asksToEdit = (said: string) => ABOUT_EDITING.test(said);
export const mayEdit = (messages: readonly { text: string }[], sheet: SheetV2): Editing => {
  const last = messages.slice(-3);
  return last.some((m) => /\b(inbox|notes?|jot\w*)\b/i.test(m.text)) ? 'inbox' : last.some((m) => asksToEdit(m.text) || naming(m.text, namesOn(sheet))) && 'sheet';
};
export type Editing = false | 'sheet' | 'inbox';
/** "The passport is now at 3pm" asks for a change with no word for one, only the name of what is on the sheet. */
export const naming = (said: string, names: readonly string[]): boolean => {
  const heard = new Set(telling(said));
  return names.some((n) => telling(n).some((w) => w.length > 2 && heard.has(w)));
};
const namesOn = (sheet: SheetV2): string[] => [...sheet.quests.filter((q) => !finishedOnce(q)).map((q) => q.title), ...sheet.skills.map(nameOf), ...sheet.enemies.map(nameOf), ...sheet.allies.map((a) => a.name), ...sheet.inventory.map((i) => i.name)];

/** How to set reminders and message them first goes only when that may be what they are asking. */
const ABOUT_REMINDING = /\b(remind\w*|notif\w*|messag\w*|text(s|ing)? me|ping\w*|nudg\w*|alarms?|alerts?|pop.?ups?|wake|often|quiet\w*|bother\w*|check(ing)? in|every ?(day|morning|evening|night|week)|daily|\d ?[ap]m|\d:\d\d|o.?clock|stop|less|more|later)\b/i;
export const mayRemind = (messages: readonly { text: string }[]) => messages.slice(-3).some((m) => ABOUT_REMINDING.test(m.text));
/** Its own messages change at once, with no card, so this is about them and nothing else. */
export const ABOUT_MESSAGES = /\b(messag\w*|notif\w*|text(s|ing)? me|ping\w*|nudg\w*|alerts?|pop.?ups?|bother\w*|bug(ging)? me|contact(ing)? me|(talk|speak|write|writing|reach(ing)? out)( to)? me|reach(ing)? out|hear(ing)? from you|check(ing)? (in|up)|follow(ing)? up|ask(ing)? me|sending (me|those|these|them)|in touch|quiet\w*|shut up|ease off|(give me|some) space|leave me (alone|be)|lock ?screen|(less|more|too|so) (often|much|many)|(once|twice|times) a (day|week)|only in the (morning|afternoon|evening)s?|pause|start again|turn (them|it) (on|off|back)|on again|back on)\b/i;
export const REMINDING = `REMINDERS AND MESSAGES
One more kind of change:
- reminder: title, time (HH:MM, 24-hour), and days (0 is Sunday; all seven for every day) or date (YYYY-MM-DD). ONLY when they ask to be reminded of something. It is set at once. If it fits a quest already on the sheet, use that quest's exact title.
A habit can have a time (HH:MM) too, if they named one.
"messaging" is only for when they talk about how often you message them first, as notifications: "on", "off", "less", "more" or "none". Add "messageTimesADay" (3) for two or three times a day, or "messageEveryDays" (1, 2, 4 or 7), and "messageFrom" and "messageTo" (HH:MM) if they say. It happens at once. For a set time, use a reminder.
"popUps" is only for when they say what notifications are for: all they want of "chat" (you message them), "quests" (quest reminders) and "checkins" (rating how they feel).`;

/** For where the sheet cannot message them first, so it never says it will. */
const NO_MESSAGES = 'You cannot message them first here. If they ask about that or pop-ups, say it works in the phone app, and change nothing.';
export const reminding = (canMessage: boolean): string => (canMessage ? REMINDING : [...REMINDING.split('\n').filter((l) => !/^"(messaging|popUps)"/.test(l)), NO_MESSAGES].join('\n'));

export const changeRules = `"changes" are offers: ${SMALL_CHANGES === 'ask' ? 'each is a card, added once they tap or say yes. Ask "Shall I add…?"' : 'small ones go straight on the sheet with an Undo, so mention them lightly; anything personal, or that rewords or removes something, waits for a tap'}. Most replies offer nothing. Offer only what they ask for, or something lasting they told you that they would want on the sheet next month and is not there yet, with "sensitive" as for "remember". Kinds:
- minion: boss (an enemy on the sheet), name (one real way it shows up, in their words: "scrolling in bed until noon"), never general
- main_quest: title, nextStep, doneWhen, why
- value or need: name, why
- quest: title, nextStep, date, time. habit: title, days (0 is Sunday)
- quest_done: name. move_quest: name, date (YYYY-MM-DD, for today's one)
- check_in: measure (${CHECKIN_MEASURES.map((m) => m.id).join(', ')}), amount 0 to 100
- hit: name of an enemy, amount of HP to take off
- workout (the app picks the exercises): equipment, days, amount in minutes, avoid (sore parts)
- pin: name of a skill, enemy, ally or quest on the sheet`;

/** Names only, and never one that sounds private. */
const shortList = (names: string[]) => names.filter((n) => !isSensitive(n)).slice(-40).join('; ') || 'none';

/** The rest of what can be offered, or a line on how to get to it. */
export const changeLists = (withLists: boolean, sheet: SheetV2, editing: Editing = false): string =>
  !withLists && !editing ? 'You can also add a skill, enemy, ally, achievement or part of their story, or change or remove anything on the sheet, but ask first: "Shall I add an achievement for that?" Details come next time.'
    : [`MORE KINDS OF CHANGE
- mastery: name of a skill, amount 0 to 100. level: name of an enemy, amount 1 (small) to 5
- change: name of something on the sheet, then only what is different: newName, why, nextStep, doneWhen, days, date
- remove: name, only when they ask. A skill, enemy, achievement or title goes only when they tap its card, not when they say yes`,
    ...(editing ? [editRules, editFacts(sheet, editing)] : []),
    ...(withLists ? [`- skill: class (from the list), name, why, pin
- enemy: creature (from the list), name, why, pin, minions (their own examples, as short lines). Pick the creature whose pattern fits. If it is already on the sheet, offer a minion for it instead. If none fits, or they want their own, set "custom" to true: "name" is then what it is called, and "creature" is only the nearest picture
- ally: name, picture (from the list), person (true for people), why, pin
- achievement: title, date if they said when, why
- event: something that happened in their life, for Story: title, date (YYYY, YYYY-MM or YYYY-MM-DD), why
- period: a stretch of their life, for Story: name, date, endDate, why
- journal: why (what they want written down, in their words)
ACHIEVEMENTS SO FAR: ${shortList(sheet.achievements.map((a) => a.title))}
STORY SO FAR: ${shortList([...sheet.story.lifePeriods.map((p) => p.name), ...sheet.story.timelineEvents.map((e) => e.title)])}
CLASSES\n${classLines}\nCREATURES\n${creatureLines}\nALLY PICTURES\n${ALLY_PICTURES.join(', ')}`] : [])].join('\n');

/** Names it may need to change something, each only when there are any. */
function editFacts(sheet: SheetV2, editing: Editing): string {
  const lines: [string, string[]][] = [
    ['STEPS', sheet.quests.filter((q) => !q.sensitive && !isSensitive(q.title)).flatMap((q) => (q.steps ?? []).filter((x) => !x.done && !isSensitive(x.text)).map((x) => `${q.title}: ${x.text}`))],
    ['TITLES', (sheet.earnedTitles ?? []).map((t) => t.name)],
    ['INBOX', sheet.inbox.filter((e) => editing === 'inbox' && e.status === 'pending').slice(-10).map((e) => e.text.slice(0, 80))],
    ['REMOVED QUESTS', (sheet.questBin ?? []).filter((b) => !b.quest.sensitive).slice(-8).map((b) => b.quest.title)],
    ['SCENES', sheet.allies.filter((a) => a.kind === 'scene').map((a) => a.name)],
  ];
  return lines.flatMap(([label, names]) => (names.length ? [`${label}: ${shortList(names)}`] : [])).join('\n');
}

const PLAIN_YES = /^(yes|yeah|yep|yup|ok(ay)?|sure|go on( then)?|go ahead|please( do)?|do it|love it|perfect|(yes |ok |please )?(add|put) (it|them|that|those)( on| in)?)$/;
/** A short, clear yes and nothing else, so it can stand in for tapping the card just above it. */
export function saysYes(text: string): boolean {
  const parts = text.toLowerCase().replace(/^(ha(ha)*|lol|oh|aw+)\b/, '').split(/[,.!\n]+/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => PLAIN_YES.test(p) || /^(yes|yeah|yep|ok|sure) (please|add it|do it|go on|go ahead)$/.test(p) || p === 'thanks');
}

const OFFERS_TO = /\b(shall|should|can|could|may) (i|we)\b|\b(want|like|happy for) me to\b/i;
const PUTS_ON = /\b(add|put|pop|save|note|change|rename|tick|mark|clear|log|record|track|create|set up)\b/i;
const TAKES_OFF = /\b(remove|delete|drop|take\b.{0,60}\b(off|out|away))\b/i;
/** Whether a card only puts new things on the sheet, rather than changing or removing some. */
export const onlyAdds = (ops: readonly SheetOperation[], sheet: SheetV2) => ops.every((op) => !rewords(op, sheet) && !isOff(op) && (!!newRow(op) || (op.type === 'setWorkoutPlan' && !!op.patch.workouts?.every((w) => !sheet.workoutPlan?.workouts?.some((x) => x.id === w.id && !x.removedAt))) || (op.type === 'updateMainQuest' && !sheet.mainQuest.title.trim()) || op.type === 'togglePin' || op.type === 'toggleSensitive' || op.type === 'upsertJournalEntry' || op.type === 'appendInboxEntry' || op.type === 'logActivity' || op.type === 'logRest'));
export const takesAway = (op: SheetOperation) => /^(remove|delete|archive)/.test(op.type);

/**
 * Yes to the sheet's own offer, and to these changes. Under a card with no question at all, a yes can only mean the card.
 * A yes to some other question ("Did you keep it?") adds nothing,
 * a yes to taking one thing off never adds another, and with `named` each new thing must have just been talked about.
 */
export function yesToAdding(before: readonly { text: string }[], said: string, ops: readonly SheetOperation[], named = false, sheet?: SheetV2): boolean {
  const asked = before[before.length - 1];
  // A whole skill, boss or achievement goes only on a tap, and so does showing something private again.
  if (!asked || !ops.length || !saysYes(said) || ops.some((op) => op.type === 'removeRow' || (op.type === 'toggleSensitive' && isOff(op)))) return false;
  const question = asked.text.match(/[^.!?\n]*\?/g)?.at(-1) ?? '';
  const adds = (OFFERS_TO.test(question) && PUTS_ON.test(question)) || /\b(add|put) (it|them|that|those)\b/i.test(said);
  const takes = OFFERS_TO.test(question) && TAKES_OFF.test(question);
  if (!question && !named) return true;
  // "Shall I add that?" is no question about replacing what they wrote.
  const changes = OFFERS_TO.test(question) && /\b(change|rename|update|edit|reword|rewrite|move|swap|replace|unpin)\b/i.test(question);
  if (!ops.every((op) => (takesAway(op) ? takes : isOff(op) || (sheet && rewords(op, sheet)) ? changes : adds && !takes))) return false;
  if (!named) return true;
  const about = new Set(telling(before.slice(-2).map((m) => m.text).join(' ')));
  const bosses = ops.flatMap((op) => (op.type === 'addEnemy' ? [op.enemy.id] : []));
  return ops.every((op) => op.type === 'togglePin' || (op.type === 'upsertMinion' && bosses.includes(op.enemyId)) || telling(newRow(op)?.name ?? wordsIn(op)).some((w) => w.length > 2 && about.has(w)));
}

/** Its reply is plainly about its own messages. A check-in is not enough: that is also a page in the app. */
export const SAYS_IT_MESSAGES = /\b(messag\w*|notif\w*|ping\w*|in touch|hear(ing)? from me)\b/i;
/** "Stop bugging me about the gym" may mean one thing, not every message. "About once a day" is how often. */
export const ABOUT_ONE_THING = /\b(messag\w*|text\w*|ping\w*|nudg\w*|nag\w*|bug\w*|bother\w*|remind\w*|ask\w*|notif\w*|talk\w*|check\w*|follow\w*)\b[^.!?]{0,25}\b(about|to|for)\s+(?!me\b|(once|twice|every|any|all|an?|a few|\d+|two|three)\b|(every|any)thing\b)\w/i;
export const WHICH_MESSAGES = 'Do you mean just that, or all my messages?';
/** Its reply without the promise it cannot keep yet, and the question instead. */
export const askWhichMessages = (reply: string) => `${(reply.match(/[^.!?\n]+[.!?]*\s*/g) ?? []).filter((s) => !SAYS_IT_MESSAGES.test(s)).join('').trim()} ${WHICH_MESSAGES}`.trim();

/** What the player's last message wanted done to the sheet, as the model read it. */
export type Asks = 'none' | 'change' | 'check';
export const ASKS: readonly Asks[] = ['none', 'change', 'check'];

/**
 * The app says what changed; what the model says about it is never shown. Cards and reminders speak for themselves,
 * so this covers the rest: `did` is what this reply really changed, and otherwise they hear where their request stands.
 */
export function appLines({ asks, did, busy, whole = false, noted = false, before }: { asks: Asks; did: readonly string[]; /** This reply has a card or a reminder, or this is no moment for it. */ busy: boolean; /** The reply beside this card was left whole, so it may claim the card is done. */ whole?: boolean; /** Something they said was kept to remember. */ noted?: boolean; before: readonly { offered?: readonly SheetOperation[]; tapped?: boolean; did?: readonly string[] }[] }, sheet: SheetV2): string[] {
  if (did.length) return did.map((line) => `✓ ${line}`);
  if (whole && asks !== 'none') return ['Nothing changes on your sheet until you tap.'];
  if (asks === 'none' || busy) return [];
  const last = before.slice(-4).reverse().find((m) => m.offered?.length || m.did?.length);
  if (asks === 'check' && last?.did?.length) return last.did.map((line) => `✓ ${line}`);
  const card = last?.offered ?? [];
  if (asks === 'change' || !card.length) return [noted ? '✓ Kept in my notes, not on your sheet.' : "I haven't changed anything yet."];
  const isOn = (op: SheetOperation) => offerIsOnSheet(op, sheet, last?.tapped);
  const names = (ops: readonly SheetOperation[]) => ops.map((op) => (takesAway(op) && isOn(op) ? null : describeOffer(op, card, sheet))).filter(Boolean).join('; ');
  const [on, off] = [card.filter(isOn), card.filter((op) => !isOn(op))];
  return [
    ...(on.some(takesAway) ? ['✓ That is off your sheet.'] : []),
    ...(names(on) ? [`✓ On your sheet: ${names(on)}`] : []),
    ...(off.length ? [`Not done yet, waiting for your tap: ${names(off)}`] : []),
  ];
}

/** What became of the cards in this chat, so the sheet never claims something it has not done. */
export function cardsSoFar(messages: readonly { offered?: readonly SheetOperation[]; tapped?: boolean; did?: readonly string[] }[], sheet: SheetV2): string {
  const all = messages.flatMap((m) => (m.offered ?? []).filter((op) => op.type !== 'togglePin' && op.type !== 'toggleSensitive').map((op) => ({ op, all: m.offered!, on: offerIsOnSheet(op, sheet, m.tapped) }))).slice(-6);
  // Something added here may have been marked sensitive since.
  const hidden = sensitiveIds(sheet).map((id) => JSON.stringify(id));
  const isPersonal = (op: SheetOperation) => soundsPersonal([op]) || hidden.some((id) => JSON.stringify(op).includes(id));
  const cards = all.filter(({ op }) => !isPersonal(op));
  const lines = (on: boolean) => cards.filter((c) => c.on === on).map(({ op, all: with_ }) => describeOffer(op, with_, sheet)).filter(Boolean).join('; ');
  const [added, waiting] = [lines(true), lines(false)];
  // Counted, never named, so it cannot bring them up.
  const personal = all.filter(({ op }) => isPersonal(op)).map(({ on }) => on);
  const did = messages.flatMap((m) => m.did ?? []).slice(-3);
  const parts = [
    ...(added ? [`On the sheet now: ${added}`] : []),
    ...(waiting ? [`Not added, still theirs to tap (do not offer again unless they ask): ${waiting}`] : []),
    ...(personal.length ? [`Personal ones, not named here: ${personal.filter(Boolean).length} done, ${personal.filter((on) => !on).length} not`] : []),
    ...(did.length ? [`The app also did, when asked: ${did.join('; ')}`] : []),
  ];
  return parts.length ? ['CARDS', ...parts].join('\n') : '';
}

/** Bosses as the chat sees them, so it can tell what is there already. Sensitive minions stay on the device. */
export const bossesForChat = (enemies: readonly Enemy[]) =>
  enemies.map((e) => {
    const minions = (e.minions ?? []).filter((m) => !m.sensitive).map((m) => m.name);
    return { ...(e.creatureKey ? { creature: e.creatureKey } : {}), name: nameOf(e), hp: e.hp, pinned: !!e.pinned, ...(minions.length ? { minions } : {}) };
  });

const text = { type: 'string' };
export const CHANGES_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['main_quest', 'skill', 'enemy', 'minion', 'ally', 'value', 'need', 'quest', 'habit', 'reminder', 'achievement', 'event', 'period', 'journal', 'quest_done', 'move_quest', 'check_in', 'mastery', 'level', 'hit', 'workout', 'pin', 'change', 'remove', ...EDIT_KINDS] },
      name: { type: 'string', description: 'What it is called, in full. Never left out, above all for their own enemy' }, title: text, newName: text, boss: text, class: text, creature: text, picture: text, why: text, nextStep: text, doneWhen: text, measure: text, date: text, endDate: text, time: text,
      ...EDIT_FIELDS, custom: { type: 'boolean' }, person: { type: 'boolean' }, pin: { type: 'boolean' }, sensitive: { type: 'boolean' }, amount: { type: 'number' }, days: { type: 'array', items: { type: 'integer' } }, minions: { type: 'array', items: text }, equipment: { type: 'array', items: text }, avoid: { type: 'array', items: text },
    },
    required: ['kind', 'name'],
  },
};

export const words = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const same = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
export const newId = (kind: string) => `${kind}-${crypto.randomUUID().slice(0, 8)}`;
const looseDay = (v: unknown) => (/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(words(v)) ? words(v) : '');

const FILLER = new Set('a an and at for i im in is it my of on or our that the this til till to until up when while with your'.split(' '));
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
const telling = (t: string) => t.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w && !FILLER.has(w)).map(stem);
/** The same thing put slightly differently: "Doom scrolling" and "doomscrolling", or "the late-night snacks" and "late night snacking". */
export function alike(a: string, b: string): boolean {
  if (same(a, b)) return true;
  const [x, y] = [telling(a), telling(b)];
  if (!x.length || !y.length) return false;
  if (x.join('') === y.join('')) return true;
  const both = new Set(x.filter((w) => y.includes(w))).size;
  return both >= 2 && both / new Set([...x, ...y]).size >= 0.6;
}
/** "Juno" and "Juno the cat" are one ally. "Ana" and "Ana Maria" may not be, and "Mum" and "Mum's cat" are not. */
function sameAlly(a: string, b: string): boolean {
  const [short, long] = [a, b].map((t) => t.trim().toLowerCase()).sort((x, y) => x.length - y.length);
  return !!short && (short === long || (long.startsWith(short) && /^(,|\s*\(|\s+(the|my|our)\b)/.test(long.slice(short.length))));
}

export const nameOf = (row: { name: string; playerText?: { name?: string } }) => row.playerText?.name ?? row.name;
const callsOf = (e: Enemy) => [e.creatureKey.replace(/-/g, ' '), e.creatureKey, e.name, nameOf(e)];
/** The one row that goes by this name. Two that fit is a guess, so it counts as none. */
export function theOne<T>(rows: readonly T[], names: (row: T) => string[], wanted: string): T | undefined {
  for (const fits of [same, alike]) {
    const found = rows.filter((r) => names(r).some((n) => fits(n, wanted)));
    if (found.length) return found.length === 1 ? found[0] : undefined;
  }
  return undefined;
}

export type Target =
  | { kind: 'skill' | 'enemy' | 'quest' | DetailsKind; id: string }
  | { kind: 'title' | 'inbox' | 'journal'; id: string }
  | { kind: 'minion'; id: string; enemyId: string; sensitive?: boolean };

/** Whatever on the sheet goes by this name, if exactly one thing does. */
function findOnSheet(sheet: SheetV2, wanted: string): Target | undefined {
  const rows: { names: string[]; target: Target }[] = [
    ...sheet.skills.map((s) => ({ names: [s.className, s.name, nameOf(s)], target: { kind: 'skill' as const, id: s.id } })),
    ...sheet.enemies.flatMap((e) => [
      { names: callsOf(e), target: { kind: 'enemy' as const, id: e.id } },
      ...(e.minions ?? []).map((m) => ({ names: [m.name], target: { kind: 'minion' as const, id: m.id, enemyId: e.id, ...(m.sensitive ? { sensitive: true } : {}) } })),
    ]),
    ...sheet.quests.map((q) => ({ names: [q.title], target: { kind: 'quest' as const, id: q.id } })),
    ...sheet.allies.filter((a) => a.kind !== 'scene').map((a) => ({ names: [a.name], target: { kind: 'ally' as const, id: a.id } })),
    ...sheet.inventory.map((i) => ({ names: [i.name], target: { kind: 'item' as const, id: i.id } })),
    ...sheet.achievements.map((a) => ({ names: [a.title], target: { kind: 'achievement' as const, id: a.id } })),
    ...sheet.story.timelineEvents.map((e) => ({ names: [e.title], target: { kind: 'event' as const, id: e.id } })),
    ...sheet.story.lifePeriods.map((p) => ({ names: [p.name], target: { kind: 'period' as const, id: p.id } })),
  ];
  if (rows.some((r) => r.names.some((n) => same(n, wanted) || alike(n, wanted)))) return theOne(rows, (r) => r.names, wanted)?.target;
  // Only when nothing on the sheet itself is called that.
  const title = theOne(sheet.earnedTitles ?? [], (t) => [t.name], wanted);
  if (title) return { kind: 'title', id: title.id };
  const note = theOne(sheet.inbox.filter((e) => e.status === 'pending'), (e) => [e.text, e.text.slice(0, 80)], wanted);
  if (note) return { kind: 'inbox', id: note.id };
  // Entries have no name, so it is the only one with every word they used. The card shows it whole.
  const about = telling(wanted).filter((w) => !['journal', 'entry', 'entri', 'diari', 'diary'].includes(w));
  const entries = about.length ? sheet.story.journal.filter((j) => { const has = new Set(telling(j.text)); return about.every((w) => has.has(w)); }) : [];
  return entries.length === 1 ? { kind: 'journal', id: entries[0].id } : undefined;
}

function readDays(raw: unknown): number[] {
  return [...new Set(list(raw).filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))];
}

/** Rewording one thing that is there. Only the words given are sent, so everything else about it stays. */
function changeTo(target: Target, c: Record<string, unknown>): SheetOperation | null {
  const name = words(c.newName, 160);
  const why = words(c.why, 300);
  const says = { ...(name ? { name } : {}), ...(why ? { description: why } : {}) };
  switch (target.kind) {
    case 'title':
    case 'journal':
    case 'inbox': return null;
    case 'minion':
      return name ? { type: 'upsertMinion', enemyId: target.enemyId, minion: { id: target.id, name, ...(target.sensitive || c.sensitive === true ? { sensitive: true } : {}) } } : null;
    case 'skill':
    case 'enemy':
      return name || why ? { type: 'editRosterText', targetKind: target.kind, id: target.id, text: says } : null;
    case 'quest': {
      const [nextStep, doneWhen, days] = [words(c.nextStep, 300), words(c.doneWhen, 300), readDays(c.days)];
      const patch = { ...(name ? { title: name } : {}), ...(nextStep ? { nextStep } : {}), ...(doneWhen ? { doneWhen } : {}), ...(why ? { whyItMatters: why } : {}), ...(days.length ? { daysOfWeek: days } : {}) };
      return Object.keys(patch).length ? { type: 'updateQuest', questId: target.id, patch } : null;
    }
    default: {
      const date = target.kind === 'ally' || target.kind === 'item' ? '' : looseDay(c.date);
      const patch: DetailsPatch = { ...says, ...(date ? { date } : {}) };
      return Object.keys(patch).length ? { type: 'editDetails', targetKind: target.kind, id: target.id, patch } : null;
    }
  }
}

function removal(target: Target): SheetOperation {
  switch (target.kind) {
    case 'minion': return { type: 'removeMinion', enemyId: target.enemyId, minionId: target.id };
    case 'quest': return { type: 'removeQuest', questId: target.id };
    case 'inbox': return { type: 'removeInboxEntry', entryId: target.id };
    case 'journal': return { type: 'removeJournalEntry', entryId: target.id };
    case 'ally': return { type: 'removeAlly', allyId: target.id };
    case 'item': return { type: 'removeInventoryItem', itemId: target.id };
    case 'event': return { type: 'removeTimelineEvent', eventId: target.id };
    case 'period': return { type: 'removeLifePeriod', periodId: target.id };
    case 'skill':
    case 'enemy':
    case 'title':
    case 'achievement': return { type: 'removeRow', targetKind: target.kind, id: target.id };
  }
}

export const readTime = (v: unknown): string => {
  const m = parseHHMM(words(v, 5));
  return m === null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** The day and time in "add a quest to ring the bank tomorrow at 3pm", for when a quick model leaves them out. */
export function whenSaid(said: string, todayIso: string): { date?: string; time?: string } {
  const day = /\b(every|each|daily|weekly|(mon|tues|wednes|thurs|fri|satur|sun)days)\b/i.test(said) ? null : /\b(today|tonight|tomorrow|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?)\b/i.exec(said)?.[1].toLowerCase();
  // "I sat down in the sun" is no day, so the short names count only after "on", "by" or "for", or at the end.
  const sure = day && (/^to|day$/.test(day) || new RegExp(`\\b(on|by|for|this|next) ${day}\\b|\\b${day}[.!?]*$`, 'i').test(said));
  const n = !sure ? -1 : /^to(day|night)/.test(day) ? 0 : day === 'tomorrow' ? 1 : (DAY_NAMES.indexOf(day.slice(0, 3)) - new Date(`${todayIso}T12:00:00Z`).getUTCDay() + 7) % 7;
  const t = /\b(\d{1,2})(?::(\d{2}))? ?([ap])m\b|\b(\d{1,2}):(\d{2})\b/i.exec(said);
  const hour = !t ? -1 : t[3] ? (Number(t[1]) % 12) + (t[3].toLowerCase() === 'p' ? 12 : 0) : Number(t[4]);
  const time = t ? readTime(`${String(hour).padStart(2, '0')}:${t[2] ?? t[5] ?? '00'}`) : '';
  return { ...(n >= 0 ? { date: addDays(todayIso, n) } : {}), ...(time ? { time } : {}) };
}

/** The dates a reminder falls on: chosen weekdays, a date, or the next time that hour comes round. */
function reminderDays(days: number[], date: string, todayIso: string, laterToday: boolean): Pick<Quest, 'recurrence' | 'nextDue' | 'dueDate' | 'daysOfWeek'> {
  const once = { recurrence: undefined, nextDue: undefined };
  if (days.length) return { ...once, daysOfWeek: days, dueDate: undefined };
  const first = laterToday ? todayIso : addDays(todayIso, 1);
  return { ...once, dueDate: /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= first ? date : first, daysOfWeek: undefined };
}

/** A one-off that is finished. It can be asked for again, so it never counts as already there. */
export const finishedOnce = (q: Quest): boolean => q.kind !== 'regular' && !q.recurrence && !q.daysOfWeek?.length && q.completedDates.length > 0;

/** The offers without any that would add one of these Quests again. */
export function withoutQuests(ops: readonly SheetOperation[], quests: readonly Quest[]): SheetOperation[] {
  const twins = new Set(ops.flatMap((op) => (op.type === 'addQuest' && quests.some((q) => same(q.title, op.quest.title)) ? [op.quest.id] : [])));
  return ops.filter((op) => !(op.type === 'addQuest' && twins.has(op.quest.id)) && !(op.type === 'toggleSensitive' && twins.has(op.id)));
}

/** Turns the model's plain list into real sheet operations. Anything unclear or already there is dropped. */
export function readOffers(raw: unknown, sheet: SheetV2, todayIso: string, nowTime = '00:00'): SheetOperation[] {
  const ops: SheetOperation[] = [];
  const taken = new Set([...sheet.skills.map((s) => s.classArtKey), ...sheet.quests.filter((q) => !finishedOnce(q)).map((q) => q.title.toLowerCase())]);
  const claim = (key: string) => !!key && !taken.has(key) && !!taken.add(key);
  // Each list also holds what this reply has offered so far, so nothing is offered twice.
  const items = sheet.inventory.map((i) => i.name);
  const allies = sheet.allies.map((a) => a.name);
  const achievements = sheet.achievements.map((a) => a.title);
  const story = [...sheet.story.timelineEvents.map((e) => e.title), ...sheet.story.lifePeriods.map((p) => p.name)];
  const fresh = (known: string[], name: string, fits = alike) => !!name && !known.some((k) => fits(k, name)) && !!known.push(name);
  const bosses = sheet.enemies.map((e) => ({ id: e.id, names: callsOf(e), minions: (e.minions ?? []).map((m) => m.name) }));
  const skillNamed = (n: string) => sheet.skills.find((s) => [s.className, s.name, nameOf(s)].some((x) => same(x, n)));
  const enemyNamed = (n: string) => theOne(sheet.enemies, callsOf, n);
  const stock = (key: unknown) => CORE_BESTIARY.find((k) => same(k.creatureKey, words(key).replace(/\s+/g, '-')));

  const addBoss = (look: ReturnType<typeof stock>, custom: boolean, name: string, why: string) => {
    const id = newId('enemy');
    const called = name || look?.name || '';
    ops.push({ type: 'addEnemy', enemy: { id, ...(look ? (custom ? { artKey: look.creatureKey } : { creatureKey: look.creatureKey }) : {}), name: called, ...(why ? { description: why } : {}) } });
    const boss = { id, names: [called, ...(look && !custom ? [look.creatureKey, look.creatureKey.replace(/-/g, ' ')] : [])], minions: [] as string[] };
    bosses.push(boss);
    return boss;
  };
  const addMinion = (boss: { id: string; names: string[]; minions: string[] }, name: string, sensitive: boolean) => {
    if (boss.names.some((n) => same(n, name)) || !fresh(boss.minions, name)) return;
    ops.push({ type: 'upsertMinion', enemyId: boss.id, minion: { id: newId('minion'), name, ...(sensitive || isSensitive(name) ? { sensitive: true } : {}) } });
  };

  for (const item of list(raw).slice(0, 12)) {
    const c = (item ?? {}) as Record<string, unknown>;
    const name = words(c.name, 60);
    const title = words(c.title, 160) || words(c.name, 160);
    const why = words(c.why, 300);
    const nextStep = words(c.nextStep, 300);
    const sensitive = c.sensitive === true;
    const amount = typeof c.amount === 'number' && Number.isFinite(c.amount) ? Math.min(100, Math.max(0, Math.round(c.amount))) : null;
    const named = sheet.quests.filter((q) => same(q.title, title));
    const quest = named.find((q) => !finishedOnce(q)) ?? named[0];
    const near = quest ?? theOne(sheet.quests.filter((q) => !finishedOnce(q)), (q) => [q.title], title);
    // A day still to come cannot have been done.
    const doneOn = !words(c.date) ? todayIso : /^\d{4}-\d{2}-\d{2}$/.test(words(c.date)) && words(c.date) <= todayIso ? words(c.date) : '';
    switch (c.kind) {
      case 'main_quest': {
        const doneWhen = words(c.doneWhen, 300);
        const patch = { ...(title ? { title } : {}), ...(nextStep ? { nextStep } : {}), ...(doneWhen ? { doneWhen } : {}), ...(why ? { whyItMatters: why } : {}), ...(amount !== null && sheet.mainQuest.title.trim() ? { progress: amount } : {}) };
        if (Object.keys(patch).length) ops.push({ type: 'updateMainQuest', patch });
        break;
      }
      case 'skill': {
        const core = CORE_CLASSES.find((k) => same(k.className, words(c.class)));
        const its = core && claim(core.classArtKey) ? core : undefined;
        // With no class, or one they already have, it is still a skill of their own.
        if (!its && (!name || skillNamed(name) || !claim(`skill ${name.toLowerCase()}`))) break;
        const id = newId('skill');
        ops.push({ type: 'addSkill', skill: { id, ...(its ? { classArtKey: its.classArtKey } : {}), name: name || its!.name, ...(why ? { description: why } : {}) } });
        if (c.pin === true) ops.push({ type: 'togglePin', targetKind: 'skill', id });
        break;
      }
      case 'enemy': {
        const look = stock(c.creature);
        const custom = c.custom === true;
        if (custom ? !name : !look) break;
        // One that is there already gains the minions instead of a twin.
        const known = bosses.find((b) => b.names.some((n) => same(n, name))) ?? theOne(bosses, (b) => b.names, custom ? name : look!.creatureKey);
        const boss = known ?? addBoss(look, custom, name, why);
        if (!known && c.pin === true) ops.push({ type: 'togglePin', targetKind: 'enemy', id: boss.id });
        if (!known && (sensitive || isSensitive(`${name} ${why}`))) ops.push({ type: 'toggleSensitive', targetKind: 'enemy', id: boss.id });
        for (const m of list(c.minions).slice(0, 5)) addMinion(boss, words(m, 160), sensitive);
        break;
      }
      case 'minion': {
        // Quick models put the words in any of these, and sometimes the boss where the minion's name goes.
        const wanted = words(c.boss, 80) || words(c.creature, 80) || (list(c.minions).length || (why && bosses.some((b) => b.names.some((n) => same(n, name)))) ? name : '');
        const said = [words(c.name, 160) || words(c.title, 160), ...list(c.minions).map((m) => words(m, 160))].filter((m) => m && !same(m, wanted));
        const minions = said.length ? said.slice(0, 5) : [words(c.why, 160)].filter(Boolean);
        if (!minions.length) break;
        const known = theOne(bosses, (b) => b.names, wanted);
        const look = known ? undefined : stock(wanted);
        if (!known && !look) break;
        const boss = known ?? addBoss(look, false, '', '');
        for (const m of minions) addMinion(boss, m, sensitive);
        break;
      }
      case 'ally': {
        if (!fresh(allies, name, sameAlly)) break;
        const artKey = ALLY_PICTURES.find((k) => same(k, words(c.picture))) ?? (c.person === true ? 'WomanAdult' : 'legacy-lantern');
        ops.push({ type: 'upsertAlly', ally: { id: newId('ally'), name, kind: c.person === true ? 'ally' : 'familiar', artKey, description: why } });
        if (c.pin === true) ops.push({ type: 'pinHeaderAlly', name });
        break;
      }
      case 'value':
      case 'need':
        if (fresh(items, name)) {
          ops.push({ type: 'upsertInventoryItem', item: { id: newId('item'), kind: c.kind === 'value' ? 'loot' : 'essential', name, description: why, priority: 3 } });
        }
        break;
      case 'quest':
      case 'habit':
      case 'reminder': {
        const time = readTime(c.time);
        const date = words(c.date);
        const given = readDays(c.days).sort();
        // A habit with a time and no days is every day: "stretch at 8".
        const days = !given.length && c.kind === 'habit' && time && !date ? [0, 1, 2, 3, 4, 5, 6] : given;
        if (c.kind === 'reminder' && !time) break;
        const when = time && c.kind !== 'quest' && (days.length || c.kind === 'reminder')
          ? { dueTime: time, notifyReminder: true, ...reminderDays(days, date, todayIso, time > nowTime) }
          : null;
        if (quest && !finishedOnce(quest)) {
          const scheduled = quest.recurrence || quest.dueDate || quest.daysOfWeek?.length;
          // Keep the days it already has unless they named new ones.
          if (c.kind === 'reminder' && when) ops.push({ type: 'updateQuest', questId: quest.id, patch: scheduled && !days.length && !date ? { dueTime: time, notifyReminder: true, dueTimeByWeekday: undefined } : { ...when, ...(days.length && quest.dueDate ? weeklyFrom(days, todayIso) : {}), dueTimeByWeekday: undefined } });
          break;
        }
        if (!claim(title.toLowerCase())) break;
        const id = newId('quest');
        // "Ring the bank tomorrow", or "the bins on Thursday": once, on that day. Every week is a habit.
        const once = c.kind !== 'quest' ? '' : !date && !days.length && time ? (time > nowTime ? todayIso : addDays(todayIso, 1)) : /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= todayIso ? date : days.length === 1 ? [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(todayIso, n)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === days[0])! : '';
        ops.push({
          type: 'addQuest',
          // CS-172: with no day given it goes under Now, or it would show nowhere.
          quest: { id, kind: c.kind === 'habit' || (days.length && !once) ? 'regular' : 'side', title, ...(c.kind === 'quest' && !days.length && !once && !when ? { priority: 1 as const } : {}), ...(once ? { dueDate: once, ...(time ? { dueTime: time } : {}) } : {}), ...(nextStep ? { nextStep } : {}), ...(when ?? (days.length && !once ? { daysOfWeek: days } : {})) },
        });
        if (sensitive || isSensitive(`${title} ${nextStep}`) || named.some((q) => q.sensitive)) ops.push({ type: 'toggleSensitive', targetKind: 'quest', id });
        break;
      }
      case 'achievement': {
        const date = looseDay(c.date);
        if (fresh(achievements, title)) ops.push({ type: 'upsertAchievement', achievement: { id: newId('achievement'), title, ...(date ? { date } : {}), ...(why ? { description: why } : {}) } });
        break;
      }
      case 'event': {
        const date = looseDay(c.date);
        if (date && fresh(story, title)) ops.push({ type: 'upsertTimelineEvent', event: { id: newId('event'), date, title, category: LIFE, ...(why ? { description: why } : {}) } });
        break;
      }
      case 'period': {
        const [from, endDate] = [looseDay(c.date), looseDay(c.endDate)];
        // Told only "in 2021", quick models fill in its first and last day.
        const wholeYear = from.endsWith('-01-01') && endDate === `${from.slice(0, 4)}-12-31`;
        const startDate = wholeYear ? from.slice(0, 4) : from;
        if (startDate && fresh(story, title)) ops.push({ type: 'upsertLifePeriod', period: { id: newId('period'), name: title, startDate, ...(!wholeYear && endDate > startDate && endDate <= todayIso ? { endDate } : {}), category: LIFE, ...(why ? { description: why } : {}) } });
        break;
      }
      case 'journal': {
        const entry = words(c.why, 2000) || title;
        if (entry && !sheet.story.journal.some((j) => same(j.text, entry))) ops.push({ type: 'upsertJournalEntry', entry: { id: newId('journal'), date: todayIso, text: entry, kind: 'reflection' } });
        break;
      }
      case 'quest_done':
        if (near && doneOn && !near.completedDates.includes(doneOn)) ops.push({ type: 'setQuestDone', questId: near.id, dateIso: doneOn, done: true });
        break;
      case 'move_quest': {
        const date = words(c.date);
        if (near && /^\d{4}-\d{2}-\d{2}$/.test(date) && date > todayIso) ops.push({ type: 'shiftQuestOccurrence', questId: near.id, fromDateIso: near.nextDue ?? near.dueDate ?? openDates(near, todayIso, 7)[0] ?? todayIso, toDateIso: date });
        break;
      }
      case 'check_in': {
        const measure = CHECKIN_MEASURES.find((m) => same(m.id, words(c.measure)));
        if (measure && amount !== null) {
          const past = words(c.date);
          if (past && doneOn !== past) break;
          ops.push({ type: 'checkIn', only: true, patch: { [measure.id]: amount } as Partial<Record<MeasureId, number>>, ...(past && past !== todayIso ? { dateIso: past } : {}), ...(why ? { note: why } : {}) });
        }
        break;
      }
      case 'mastery': {
        const skill = skillNamed(name);
        if (skill && amount !== null) ops.push({ type: 'adjustSkillMastery', skillId: skill.id, mastery: amount });
        break;
      }
      case 'level': {
        const enemy = enemyNamed(name);
        if (enemy && amount !== null && amount >= 1 && amount <= 5 && enemy.rank !== amount) ops.push({ type: 'setScores', skills: [], enemies: [{ enemyId: enemy.id, rank: amount as EnemyRank }] });
        break;
      }
      case 'hit': {
        const enemy = enemyNamed(name);
        if (enemy && amount) ops.push({ type: 'hitEnemy', enemyId: enemy.id, deltaHp: -amount });
        break;
      }
      case 'pin': {
        const skill = skillNamed(name);
        const enemy = enemyNamed(name);
        const ally = sheet.allies.find((a) => same(a.name, name) && a.kind !== 'scene');
        if (skill) {
          if (!skill.pinned) ops.push({ type: 'togglePin', targetKind: 'skill', id: skill.id });
        } else if (enemy) {
          if (!enemy.pinned) ops.push({ type: 'togglePin', targetKind: 'enemy', id: enemy.id });
        } else if (ally) {
          if (!ally.pinnedToHeader) ops.push({ type: 'pinHeaderAlly', name: ally.name });
        } else if (quest && !quest.pinned) ops.push({ type: 'togglePin', targetKind: 'quest', id: quest.id });
        break;
      }
      case 'change':
      case 'remove': {
        const target = findOnSheet(sheet, title);
        if (!target) break;
        const op = c.kind === 'change' ? changeTo(target, c) : removal(target);
        const edited = target.kind === 'quest' && c.kind === 'change' ? sheet.quests.find((q) => q.id === target.id) : undefined;
        const all = edited ? questEdits(edited, op?.type === 'updateQuest' ? op.patch : {}, c, { sheet, todayIso })
          : [...(op ? [op] : []), ...(c.kind === 'change' ? rowEdits(target, c, { sheet, todayIso }) : [])];
        ops.push(...all.filter((x) => !offerIsOnSheet(x, sheet)));
        break;
      }
      default: ops.push(...readEdit(c, { sheet, todayIso }));
    }
  }
  return ops;
}

/** Where life events go unless the player files them somewhere else in Story. */
const LIFE: TimelineCategory = 'pursuits';

/** What a new row is called and its id, for the offers that add one. */
export function newRow(op: SheetOperation): { id: string; name: string } | undefined {
  switch (op.type) {
    case 'addSkill': return { id: op.skill.id ?? '', name: op.skill.classArtKey ?? op.skill.name };
    case 'addEnemy': return { id: op.enemy.id ?? '', name: op.enemy.creatureKey ?? op.enemy.name };
    case 'addQuest': return { id: op.quest.id ?? '', name: op.quest.title };
    case 'upsertMinion': return op.minion;
    case 'upsertTitle': return { id: op.title.id, name: op.title.name };
    case 'upsertAlly': return { id: op.ally.id ?? '', name: op.ally.name };
    case 'upsertInventoryItem': return { id: op.item.id ?? '', name: op.item.name };
    case 'upsertAchievement': return { id: op.achievement.id, name: op.achievement.title };
    case 'upsertTimelineEvent': return { id: op.event.id, name: op.event.title };
    case 'upsertLifePeriod': return { id: op.period.id, name: op.period.name };
    default: return undefined;
  }
}

/** The same thing offered on two cards is one row, so taking both cannot make twins. */
export function reuseIds(offers: SheetOperation[], before: readonly SheetOperation[]): SheetOperation[] {
  const ids = new Map<string, string>();
  for (const op of offers) {
    const row = newRow(op);
    const earlier = row && before.find((b) => b.type === op.type && alike(newRow(b)?.name ?? '', row.name));
    if (row?.id && earlier) ids.set(row.id, newRow(earlier)!.id);
  }
  // Not by way of JSON, which drops the fields a change empties.
  const swap = (v: unknown): unknown => (typeof v === 'string' ? ids.get(v) ?? v : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
  return ids.size ? (swap(offers) as SheetOperation[]) : offers;
}

/** An offer they passed over is not made again unless they bring it up again, and a personal one not unless they ask for it. */
export function dropPassedOver(offers: SheetOperation[], before: readonly SheetOperation[], said: string, asked = false): SheetOperation[] {
  if (saysYes(said) || /\b(add|put) (it|that|this|them|those|these|both|all)\b/i.test(said)) return offers;
  const now = new Set(telling(said));
  // A boss is brought up again by its minions too: "back to the glue guns" is about The Craft Hoarder.
  const about = (op: SheetOperation) => [op, ...(op.type === 'addEnemy' ? before.filter((x) => x.type === 'upsertMinion' && x.enemyId === op.enemy.id) : [])].map(wordsIn).join(' ');
  const passed = before.filter((op) => (!asked && soundsPersonal([op])) || !telling(about(op)).some((w) => w.length > 2 && now.has(w))).map(wordsIn).filter(Boolean);
  const again = new Set(offers.filter((op) => passed.some((p) => alike(p, wordsIn(op)))));
  const gone = new Set([...again].flatMap((op) => (op.type === 'addEnemy' ? [op.enemy.id] : op.type === 'addQuest' ? [op.quest.id] : [])));
  // What hung on a dropped boss or quest goes with it.
  return offers.filter((op) => !again.has(op) && !('id' in op && typeof op.id === 'string' && gone.has(op.id)) && !(op.type === 'upsertMinion' && gone.has(op.enemyId)));
}

function rowNamed(sheet: SheetV2, kind: DetailsKind, id: string): { name: string; description?: string } | undefined {
  const { story } = sheet;
  if (kind === 'ally') return sheet.allies.find((x) => x.id === id);
  if (kind === 'item') return sheet.inventory.find((x) => x.id === id);
  if (kind === 'period') return story.lifePeriods.find((x) => x.id === id);
  const row = (kind === 'achievement' ? sheet.achievements : story.timelineEvents).find((x) => x.id === id);
  return row && { name: row.title, description: row.description };
}
/** What it says now, then what it would say, so nothing is replaced unseen. */
const reword = (was: { name: string; description?: string } | undefined, to: { name?: string; description?: string; date?: string }) =>
  [`Change “${was?.name ?? 'this'}”`, ...(to.name ? [`call it “${to.name}”`] : []), ...(to.description !== undefined ? [`${was?.description ? `“${was.description}” becomes` : 'say'} “${to.description}”`] : []), ...(to.date ? [`date ${to.date}`] : [])].join(', ');

/** A card's lines, with new minions listed under the boss they belong to. */
export function offerLines(offers: readonly SheetOperation[], sheet: SheetV2, other: (op: SheetOperation) => string): { text: string; minions: string[] }[] {
  const lines: { text: string; minions: string[]; boss?: string }[] = [];
  for (const op of offers) {
    if (op.type === 'setWorkoutPlan' && op.patch.workouts) {
      for (const w of op.patch.workouts) {
        const extras = [...(w.warmup.length ? ['a warm-up'] : []), ...(w.cooldown.length ? ['a cool-down'] : [])].join(' and ');
        const was = sheet.workoutPlan?.workouts?.find((x) => x.id === w.id && !x.removedAt);
        const all = (x: typeof w) => [...x.warmup, ...x.main, ...x.cooldown];
        const had = was && new Set(all(was).map((e) => e.key));
        const out = was ? all(was).filter((e) => !all(w).some((x) => x.key === e.key)).map((e) => e.name) : [];
        lines.push(w.removedAt ? { text: `Remove ${w.name}`, minions: [] } : {
          text: `${w.name}${extras ? `, with ${extras}` : ''}`,
          minions: [...w.main.map((e) => `${e.name}${had && !had.has(e.key) ? ' (new)' : ''}`), ...(out.length ? [`Out: ${out.join(', ')}`] : [])],
        });
      }
      continue;
    }
    const known = op.type === 'upsertMinion' ? sheet.enemies.find((e) => e.id === op.enemyId) : undefined;
    if (op.type !== 'upsertMinion' || known?.minions?.some((m) => m.id === op.minion.id && m.name !== op.minion.name)) {
      lines.push({ text: describeOffer(op, offers, sheet) ?? other(op), minions: [], ...(op.type === 'addEnemy' ? { boss: op.enemy.id } : {}) });
      continue;
    }
    let line = lines.find((l) => l.boss === op.enemyId);
    if (!line) lines.push((line = { text: known ? `Minions of ${nameOf(known)}` : 'Minions', minions: [], boss: op.enemyId }));
    line.minions.push(op.minion.name);
  }
  return lines;
}

/** Names for the offers the shared describer can only show as ids or without their class; null means it does fine. */
export function describeOffer(op: SheetOperation, all: readonly SheetOperation[], sheet: SheetV2): string | null {
  const timed = op.type === 'addQuest' ? op.quest : op.type === 'updateQuest' && op.patch.notifyReminder ? { title: sheet.quests.find((q) => q.id === op.questId)?.title ?? 'it', ...op.patch } : null;
  if (timed?.dueTime) {
    const weekdays = timed.recurrence?.freq === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : timed.recurrence?.weekdays ?? timed.daysOfWeek ?? [];
    const days = weekdays.length === 7 ? 'every day' : weekdays.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ') || (timed.dueDate ? new Date(`${timed.dueDate}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
    return `Remind you: ${timed.title}, ${timed.dueTime}${days ? `, ${days}` : ''}`;
  }
  const boss = (id: string) => {
    const known = sheet.enemies.find((e) => e.id === id);
    const added = all.flatMap((o) => (o.type === 'addEnemy' && o.enemy.id === id ? [o.enemy] : []))[0];
    return known ? nameOf(known) : (added?.name ?? 'this enemy');
  };
  switch (op.type) {
    case 'setWorkoutPlan': return op.patch.workouts ? `Workout plan: ${op.patch.workouts.filter((w) => !w.removedAt).map((w) => w.name).join(', ')}` : null;
    case 'addQuest': if (op.quest.daysOfWeek?.length && all.some((o) => o.type === 'setWorkoutPlan')) return `Workout days: ${op.quest.daysOfWeek.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')}`;
      return `${op.quest.kind === 'regular' ? 'Habit' : 'Quest'}: ${op.quest.title}${op.quest.dueDate ? ` (${new Date(`${op.quest.dueDate}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })})` : ''}${op.quest.sensitive ? ', kept private' : ''}`;
    case 'addSkill': return `Skill: ${op.skill.name} (${CORE_CLASSES.find((c) => c.classArtKey === op.skill.classArtKey)?.className ?? 'your own'})`;
    case 'addEnemy': return `Enemy: ${op.enemy.name} (${op.enemy.creatureKey ?? 'your own'})`;
    case 'upsertMinion': {
      const was = sheet.enemies.flatMap((e) => e.minions ?? []).find((m) => m.id === op.minion.id);
      return was && was.name !== op.minion.name ? reword(was, op.minion) : `Minion of ${boss(op.enemyId)}: ${op.minion.name}`;
    }
    case 'removeMinion': return `Remove minion: ${sheet.enemies.flatMap((e) => e.minions ?? []).find((m) => m.id === op.minionId)?.name ?? 'already gone'}`;
    case 'upsertInventoryItem': if (sheet.inventory.some((i) => i.id === op.item.id && i.kind !== op.item.kind)) return `Move “${op.item.name}” to your ${op.item.kind === 'loot' ? 'values' : 'needs'}`;
      return `${op.item.kind === 'loot' ? 'Value' : 'Need'}: ${op.item.name}`;
    case 'upsertAlly': return sheet.allies.some((a) => a.id === op.ally.id && a.artKey !== op.ally.artKey) ? `New picture for ${op.ally.name}` : `Ally: ${op.ally.name}`;
    case 'upsertAchievement': return `Achievement: ${op.achievement.title}${op.achievement.date ? ` (${op.achievement.date})` : ''}`;
    case 'upsertTimelineEvent': return `Story: ${op.event.title} (${/^\d{4}-\d{2}-\d{2}$/.test(op.event.date) ? new Date(`${op.event.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : op.event.date})`;
    case 'upsertLifePeriod': return `Story: ${op.period.name} (${op.period.startDate} to ${op.period.endDate ?? 'now'})`;
    case 'upsertJournalEntry': {
      const was = sheet.story.journal.find((j) => j.id === op.entry.id);
      return was && was.text !== op.entry.text ? `Change your journal entry “${was.text}” to “${op.entry.text}”` : `Journal: ${op.entry.text}`;
    }
    case 'removeJournalEntry': return `Remove from your journal: ${sheet.story.journal.find((j) => j.id === op.entryId)?.text ?? 'already gone'}`;
    case 'editDetails': return reword(rowNamed(sheet, op.targetKind, op.id), op.patch);
    case 'editRosterText': {
      const row = op.targetKind === 'skill' ? sheet.skills.find((s) => s.id === op.id) : sheet.enemies.find((e) => e.id === op.id);
      return reword(row && { name: nameOf(row), description: row.playerText?.description }, op.text);
    }
    case 'updateQuest': {
      const quest = sheet.quests.find((q) => q.id === op.questId);
      const { title, nextStep, doneWhen, whyItMatters, daysOfWeek } = op.patch;
      const extra = [...(nextStep ? [`next step “${nextStep}”`] : []), ...(doneWhen ? [`done when “${doneWhen}”`] : []), ...(whyItMatters ? [`why “${whyItMatters}”`] : []), ...(daysOfWeek ? [daysOfWeek.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')] : []), ...questEditLines(quest, op.patch)];
      return [reword(quest && { name: quest.title }, { name: title }), ...extra].join(', ');
    }
    case 'updateMainQuest': {
      const { title, progress } = op.patch;
      const was = sheet.mainQuest.title.trim();
      return title && was && was !== title ? `Main Quest: “${title}” instead of “${was}”` : `Main Quest: ${progress !== undefined ? `${progress}% of the way` : title ?? op.patch.nextStep ?? op.patch.doneWhen ?? op.patch.whyItMatters ?? was}`;
    }
    case 'removeRow': {
      if (op.targetKind === 'title') return `Remove title: ${sheet.earnedTitles?.find((t) => t.id === op.id)?.name ?? 'already gone'}`;
      if (op.targetKind === 'achievement') return `Remove achievement: ${sheet.achievements.find((a) => a.id === op.id)?.title ?? 'already gone'}`;
      const skill = sheet.skills.find((s) => s.id === op.id);
      if (skill) return `Remove skill: ${nameOf(skill)}, with its ${skill.mastery}% mastery`;
      const enemy = sheet.enemies.find((e) => e.id === op.id);
      const n = enemy?.minions?.length ?? 0;
      return `Remove ${op.targetKind}: ${enemy ? nameOf(enemy) : 'already gone'}${n ? `, with its ${n === 1 ? 'minion' : `${n} minions`}` : ''}`;
    }
    case 'removeAlly': return `Remove ally: ${sheet.allies.find((a) => a.id === op.allyId)?.name ?? 'already gone'}`;
    case 'removeInventoryItem': return `Remove: ${sheet.inventory.find((i) => i.id === op.itemId)?.name ?? 'already gone'}`;
    case 'removeTimelineEvent': return `Remove from Story: ${sheet.story.timelineEvents.find((e) => e.id === op.eventId)?.title ?? 'already gone'}`;
    case 'removeLifePeriod': return `Remove from Story: ${sheet.story.lifePeriods.find((p) => p.id === op.periodId)?.name ?? 'already gone'}`;
    case 'setScores': return [...op.skills.flatMap((s) => (s.importance === undefined ? [] : [`${nameOf(sheet.skills.find((x) => x.id === s.skillId) ?? { name: 'Skill' })}: importance ${s.importance}%`])), ...op.enemies.map((e) => `${boss(e.enemyId)}: rank ${e.rank}`)].join(', ');
    case 'toggleSensitive': {
      const row = [...sheet.skills, ...sheet.enemies].find((x) => x.id === op.id);
      const name = (row && nameOf(row)) ?? sheet.quests.find((q) => q.id === op.id)?.title;
      if (op.on === false) return `Stop hiding “${name ?? 'it'}” when you hide private things`;
      return `Mark ${name ? `“${name}”` : 'it'} sensitive, so it blurs when you hide private things`;
    }
    case 'pinHeaderAlly': return `Pin ${op.name}`;
    case 'togglePin': {
      const offered = all.flatMap((o) => (o.type === 'addSkill' ? [o.skill] : o.type === 'addEnemy' ? [o.enemy] : [])).find((x) => x.id === op.id)?.name;
      const row = [...sheet.skills, ...sheet.enemies].find((x) => x.id === op.id);
      return `${op.on === false ? 'Unpin' : 'Pin'} ${offered ?? (row && nameOf(row)) ?? sheet.quests.find((q) => q.id === op.id)?.title ?? 'it'}`;
    }
    case 'removeInboxEntry': return `Remove from Inbox: ${sheet.inbox.find((e) => e.id === op.entryId)?.text ?? 'already gone'}`;
    default: return editLine(op, sheet);
  }
}

/** As it is tapped: beside the workouts already there, able to go back on after being removed, and the newest tap wins. */
export function asTapped(op: SheetOperation, sheet: SheetV2, now: string): SheetOperation {
  if (op.type !== 'setWorkoutPlan' || !op.patch.workouts) return freshEdit(op, sheet);
  const plan = op.patch.workouts.reduce((p, w) => ({ ...p, workouts: withWorkout(p, { ...w, updatedAt: now, ...(w.removedAt ? { removedAt: now } : {}) }) }), sheet.workoutPlan ?? {});
  return { ...op, patch: { ...op.patch, workouts: plan.workouts } };
}

/** The changes that would do something now. One about a row that has gone still hands back a new sheet, so what is in it is compared. */
export function stillDoing(ops: readonly SheetOperation[], sheet: SheetV2, todayIso: string): SheetOperation[] {
  let [now, was] = [sheet, JSON.stringify(sheet)];
  return ops.filter((op) => {
    now = applySheetOperations(now, [op], todayIso).sheet;
    const is = JSON.stringify(now);
    const did = is !== was;
    was = is;
    return did;
  });
}

/** Once done, the sheet looks no different from one where it was never asked for, so only the tap can tell. */
const LEAVES_NO_TRACE: ReadonlySet<SheetOperation['type']> = new Set(['checkIn', 'hitEnemy', 'logActivity', 'logRest', 'reorderInventoryItem']);

/** True when the sheet already shows this offer, so an accepted one still reads as accepted after a restart. */
export function offerIsOnSheet(op: SheetOperation, sheet: SheetV2, tapped = false): boolean {
  if (LEAVES_NO_TRACE.has(op.type)) return tapped;
  const holds = (row: object | undefined, patch: object) => !!row && Object.entries(patch).every(([k, v]) => JSON.stringify((row as Record<string, unknown>)[k]) === JSON.stringify(v));
  switch (op.type) {
    case 'addSkill': return sheet.skills.some((s) => s.id === op.skill.id);
    case 'addEnemy': return sheet.enemies.some((e) => e.id === op.enemy.id);
    case 'upsertMinion': return sheet.enemies.some((e) => e.id === op.enemyId && e.minions?.some((m) => m.id === op.minion.id && m.name === op.minion.name));
    case 'removeMinion': return !sheet.enemies.some((e) => e.id === op.enemyId && e.minions?.some((m) => m.id === op.minionId));
    case 'upsertAlly': return sheet.allies.some((a) => a.id === op.ally.id && a.artKey === op.ally.artKey);
    case 'removeRow': return !(op.targetKind === 'skill' ? sheet.skills : op.targetKind === 'enemy' ? sheet.enemies : op.targetKind === 'title' ? sheet.earnedTitles ?? [] : sheet.achievements).some((x) => x.id === op.id);
    case 'removeAlly': return !sheet.allies.some((a) => a.id === op.allyId);
    case 'upsertInventoryItem': return sheet.inventory.some((i) => i.id === op.item.id && i.kind === op.item.kind);
    case 'removeInboxEntry': return !sheet.inbox.some((e) => e.id === op.entryId);
    case 'removeInventoryItem': return !sheet.inventory.some((i) => i.id === op.itemId);
    case 'upsertAchievement': return sheet.achievements.some((a) => a.id === op.achievement.id);
    case 'upsertTimelineEvent': return sheet.story.timelineEvents.some((e) => e.id === op.event.id);
    case 'removeTimelineEvent': return !sheet.story.timelineEvents.some((e) => e.id === op.eventId);
    case 'upsertLifePeriod': return sheet.story.lifePeriods.some((p) => p.id === op.period.id && (!op.period.endDate || p.endDate === op.period.endDate));
    case 'removeLifePeriod': return !sheet.story.lifePeriods.some((p) => p.id === op.periodId);
    case 'upsertJournalEntry': return sheet.story.journal.some((j) => j.id === op.entry.id && j.text === op.entry.text);
    case 'removeJournalEntry': return !sheet.story.journal.some((j) => j.id === op.entryId);
    // Changed since, by them or by a later card, still counts as on the sheet.
    case 'setWorkoutPlan': return !!op.patch.workouts?.length && op.patch.workouts.every((w) => sheet.workoutPlan?.workouts?.some((x) => x.id === w.id && !!x.removedAt === !!w.removedAt && x.updatedAt >= w.updatedAt));
    case 'addQuest': return sheet.quests.some((q) => q.id === op.quest.id);
    case 'updateQuest': {
      const { steps, notes, ...rest } = op.patch;
      const quest = sheet.quests.find((q) => q.id === op.questId);
      return holds(quest, rest) && (!notes || !!quest?.notes?.includes(notes)) && (steps ?? []).every((s) => quest?.steps?.some((x) => x.id === s.id && x.done === s.done));
    }
    case 'removeQuest': return !sheet.quests.some((q) => q.id === op.questId);
    case 'updateMainQuest': return holds(sheet.mainQuest, op.patch);
    case 'editRosterText': return holds((op.targetKind === 'skill' ? sheet.skills : sheet.enemies).find((x) => x.id === op.id)?.playerText, op.text);
    case 'editDetails': {
      const { name, description, date } = op.patch;
      if (date) {
        const row = op.targetKind === 'period' ? sheet.story.lifePeriods.find((p) => p.id === op.id)?.startDate : [...sheet.achievements, ...sheet.story.timelineEvents].find((x) => x.id === op.id)?.date;
        if (row !== date) return false;
      }
      return holds(rowNamed(sheet, op.targetKind, op.id), { ...(name ? { name } : {}), ...(description !== undefined ? { description } : {}) });
    }
    case 'setScores': return op.enemies.every((x) => sheet.enemies.some((e) => e.id === x.enemyId && e.rank === x.rank)) && op.skills.every((x) => x.mastery === undefined && sheet.skills.some((s) => s.id === x.skillId && s.importance === x.importance));
    case 'adjustSkillMastery': return sheet.skills.some((s) => s.id === op.skillId && s.mastery === op.mastery);
    case 'pinHeaderAlly': return sheet.allies.some((a) => a.name === op.name && a.pinnedToHeader);
    default: return editIsOnSheet(op, sheet) ?? false;
  }
}
