/**
 * CS-164: the rest of what chat can change, so anything a button can do can also be asked for. Each one becomes the very
 * same sheet change its button makes. What is unclear, unknown or already so is dropped, never guessed.
 */
import { addDays, nextOccurrence, parseRecurrence } from './recurrence';
import { uncompletionDate, openDates } from './questSchedule';
import { questDueField, setQuestDueOps } from './questDue';
import { ALLY_PICTURES } from './quickstart';
import { alike, finishedOnce, list, nameOf, newId, readTime, same, theOne, words, type Target } from './chatChanges';
import type { BackdropTheme, HeaderConfig, Quest, QuestStep, SheetOperation, SheetV2 } from './types';

type Said = Record<string, unknown>;
interface Now { sheet: SheetV2; todayIso: string; }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: string) => DAY.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && addDays(v, 0) === v;
const whole = (v: unknown, low: number, high: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high ? Math.round(v) : null);
const shortDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/** The kinds in this file, with what the model is told about each. */
export const EDIT_KINDS = ['quest_undone', 'quest_missed', 'skip_quest', 'step', 'step_done', 'step_undone', 'restore', 'unpin', 'private', 'not_private', 'hp', 'importance', 'activity', 'rest', 'note', 'title', 'wear_title', 'feature', 'show', 'scene', 'setting'] as const;
export const EDIT_FIELDS = {
  repeat: { type: 'string' }, priority: { type: 'integer' }, to: { type: 'string' }, clear: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' },
};
export const editRules = `- quest_done, quest_undone, quest_missed, skip_quest: name, and date if not today
- step, step_done, step_undone: name of a quest, title of its small step
- For a quest, "change" also takes date, time, priority (1 most to 5 least), repeat ("every 2 weeks", "every Monday", "every 28th") and clear: any of date, time, repeat, reminder, why, nextStep, doneWhen. notes adds to what is written there
- For main_quest: amount is how far along, 0 to 100
- "change" can also give an ally a picture, a finished period its endDate, or set "to" to "value" or "need" to move one to the other list, or "up" or "down" to move it in its own
- A journal entry can be removed, or changed with why as its whole new text. "name" is then a few words from it
- check_in can have a past date, and why as its note
- restore: name of a quest they removed
- unpin, private, not_private: name
- hp: name of an enemy, amount it should have now, 0 to 100. importance: name of a skill, amount 0 to 100
- activity: title, amount in minutes, date, for something they did. rest: amount in minutes
- note: why, a thought for their Inbox
- title: name, why, one they have earned, like a game title. wear_title: name, or "none". feature: name of an achievement
- show: name of a skill, enemy, value or need to put at the top of the sheet. scene: name of a scene, or "none"
- setting: name and to. ${'check-in reminder (1, 2, 4, 6 or 8 hours), background (forest, tavern, library, castle), tabs (scroll or pages), work day ends (HH:MM), clock (on or off), character title (on or off)'}`;

/** Every thing they might name, for a kind that may be about more than one sort of row. */
const questNamed = (sheet: SheetV2, name: string): Quest | undefined => {
  const open = sheet.quests.filter((q) => !finishedOnce(q));
  return theOne(open, (q) => [q.title], name) ?? theOne(sheet.quests, (q) => [q.title], name);
};
const skillNamed = (sheet: SheetV2, name: string) => theOne(sheet.skills, (s) => [s.className, s.name, nameOf(s)], name);
const enemyNamed = (sheet: SheetV2, name: string) => theOne(sheet.enemies, (e) => [e.creatureKey.replace(/-/g, ' '), e.name, nameOf(e)], name);

/** The day one time of a repeat falls on: the day they said, or the next one it is open. */
const timeOf = (quest: Quest, date: string, todayIso: string): string => (isDay(date) ? date : quest.nextDue ?? openDates(quest, todayIso, 7)[0] ?? todayIso);

const EMPTY: Record<string, (keyof Quest)[]> = { why: ['whyItMatters'], nextStep: ['nextStep'], doneWhen: ['doneWhen'] };

const DAY_WORDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Set days for a Quest that had a date, as a weekly repeat. An older app takes an emptied date with plain days as due every day. */
export function weeklyFrom(days: readonly number[], todayIso: string): Partial<Quest> {
  const rule = parseRecurrence(days.length === 7 ? 'every day' : `every ${days.map((d) => DAY_WORDS[d]).join(', ')}`, todayIso)!.rule;
  return { kind: 'regular', recurrence: rule, nextDue: nextOccurrence(rule, todayIso), daysOfWeek: undefined, dueDate: undefined, dateOverrides: undefined };
}

/** What `change` does to a Quest beyond its words. `wording` is what it already changes. */
export function questEdits(quest: Quest, wording: Partial<Quest>, c: Said, { todayIso }: Now): SheetOperation[] {
  const patch: Partial<Quest> = { ...wording };
  const [date, time, repeat] = [words(c.date), readTime(c.time), words(c.repeat, 60)];
  const clear = new Set(list(c.clear).map((x) => words(x)));
  const priority = whole(c.priority, 1, 5);
  const notes = words(c.notes, 1000);
  if (notes && !quest.notes?.includes(notes)) patch.notes = notes;
  if (priority && priority !== quest.priority) patch.priority = priority as Quest['priority'];
  for (const [said, keys] of Object.entries(EMPTY)) if (clear.has(said)) for (const k of keys) if (quest[k]) Object.assign(patch, { [k]: '' });
  if (time) Object.assign(patch, { dueTime: time, dueTimeByWeekday: undefined });
  if (clear.has('time') && quest.dueTime) Object.assign(patch, { dueTime: '', dueTimeByWeekday: undefined, notifyReminder: false });
  if (clear.has('reminder') && quest.dueTime) patch.notifyReminder = false;

  const repeats = !!(quest.recurrence || quest.daysOfWeek?.length);
  const rule = repeat ? parseRecurrence(repeat, isDay(date) && date >= todayIso ? date : todayIso) : undefined;
  let moves: SheetOperation[] = [];
  if (rule) {
    const nextDue = nextOccurrence(rule.rule, isDay(date) && date >= todayIso ? date : todayIso);
    if (nextDue) Object.assign(patch, { kind: 'regular', recurrence: rule.rule, nextDue, daysOfWeek: undefined, dueDate: undefined, dateOverrides: undefined, ...(rule.dueTime ? { dueTime: rule.dueTime, dueTimeByWeekday: undefined } : {}) });
  } else if (patch.daysOfWeek?.length && quest.dueDate) Object.assign(patch, weeklyFrom(patch.daysOfWeek, todayIso));
  else if (patch.daysOfWeek?.length) {
    // The older rule would go on deciding the days, so it goes.
    Object.assign(patch, { kind: 'regular', recurrence: undefined, nextDue: undefined, dueDate: undefined, dateOverrides: undefined });
  } else if (repeats && clear.has('repeat')) {
    Object.assign(patch, { kind: 'side', recurrence: undefined, nextDue: undefined, daysOfWeek: undefined, dateOverrides: undefined, dueDate: isDay(date) && date >= todayIso ? date : undefined });
  } else if (isDay(date) && date >= todayIso) {
    if (questDueField(quest) === 'dueDate') { if (date !== quest.dueDate) Object.assign(patch, { dueDate: date, dateOverrides: undefined }); }
    else moves = setQuestDueOps(quest, date, timeOf(quest, '', todayIso));
  } else if (clear.has('date') && quest.dueDate) Object.assign(patch, { dueDate: undefined, dateOverrides: undefined });
  // Only what it really has can be cleared.
  for (const k of Object.keys(patch) as (keyof Quest)[]) if (patch[k] === undefined && quest[k] === undefined) delete patch[k];
  return [...(Object.keys(patch).length ? [{ type: 'updateQuest' as const, questId: quest.id, patch }] : []), ...moves];
}

/** What `change` does to anything else beyond its words. */
export function rowEdits(target: Target, c: Said, { sheet }: Now): SheetOperation[] {
  if (target.kind === 'ally') {
    const ally = sheet.allies.find((a) => a.id === target.id);
    const artKey = ALLY_PICTURES.find((k) => same(k, words(c.picture)));
    return ally && artKey && artKey !== ally.artKey ? [{ type: 'upsertAlly', ally: { ...ally, artKey } }] : [];
  }
  if (target.kind === 'journal') {
    const entry = sheet.story.journal.find((j) => j.id === target.id);
    const text = words(c.why, 2000);
    return entry && text && text !== entry.text ? [{ type: 'upsertJournalEntry', entry: { ...entry, text } }] : [];
  }
  if (target.kind === 'item') {
    const item = sheet.inventory.find((i) => i.id === target.id);
    const way = (['up', 'down'] as const).find((w) => same(w, words(c.to)));
    if (item && way) return [{ type: 'reorderInventoryItem', itemId: item.id, direction: way }];
    const kind = same(words(c.to), 'value') ? 'loot' : same(words(c.to), 'need') ? 'essential' : null;
    return item && kind && kind !== item.kind ? [{ type: 'upsertInventoryItem', item: { ...item, kind } }] : [];
  }
  if (target.kind === 'period') {
    const period = sheet.story.lifePeriods.find((p) => p.id === target.id);
    const endDate = words(c.endDate);
    const from = words(c.date) || period?.startDate || '';
    return period && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(endDate) && endDate >= from.slice(0, endDate.length) && endDate !== period.endDate ? [{ type: 'upsertLifePeriod', period: { ...period, endDate } }] : [];
  }
  return [];
}

const BACKDROPS: readonly BackdropTheme[] = ['forest', 'tavern', 'library', 'castle'];
/** Settings that live on the sheet, by the names Settings gives them. */
const SETTINGS: { name: RegExp; read: (to: string) => Partial<HeaderConfig> | null; says: (cfg: Partial<HeaderConfig>) => string | null }[] = [
  { name: /check.?in/i, read: (to) => { const h = Number(/\d+/.exec(to)?.[0]); return [1, 2, 4, 6, 8].includes(h) ? { checkInCadenceHours: h } : null; }, says: (c) => (c.checkInCadenceHours ? `Check-in reminder: ${c.checkInCadenceHours === 1 ? 'every hour' : `every ${c.checkInCadenceHours} hours`}` : null) },
  { name: /background|backdrop/i, read: (to) => { const b = BACKDROPS.find((x) => new RegExp(x, 'i').test(to)); return b ? { backdropTheme: b } : null; }, says: (c) => (c.backdropTheme ? `Background: ${c.backdropTheme}` : null) },
  { name: /tabs?|pages?/i, read: (to) => (/^pages?$/i.test(to) ? { navMode: 'pages' } : /^scroll$/i.test(to) ? { navMode: 'scroll' } : null), says: (c) => (c.navMode ? `Section tabs: ${c.navMode === 'pages' ? 'one section per page' : 'jump down one long page'}` : null) },
  { name: /work.?day/i, read: (to) => (readTime(to) ? { workdayEnd: readTime(to) } : null), says: (c) => (c.workdayEnd ? `Work day ends at ${c.workdayEnd}` : null) },
  { name: /clock|timer|countdown/i, read: (to) => (/^on$/i.test(to) ? { showTimer: true } : /^off$/i.test(to) ? { showTimer: false } : null), says: (c) => (c.showTimer === undefined ? null : `${c.showTimer ? 'Show' : 'Hide'} the clock and countdowns`) },
  { name: /title/i, read: (to) => (/^on$/i.test(to) ? { showTitle: true } : /^off$/i.test(to) ? { showTitle: false } : null), says: (c) => (c.showTitle === undefined ? null : `${c.showTitle ? 'Show' : 'Hide'} my character’s title`) },
];

const NONE = /^(none|nothing|off)$/i;

/** Any of the kinds above, as the changes its buttons would make. */
export function readEdit(c: Said, { sheet, todayIso }: Now): SheetOperation[] {
  const name = words(c.name, 160) || words(c.title, 160);
  const date = words(c.date);
  const past = !date ? todayIso : isDay(date) && date <= todayIso ? date : '';
  const amount = whole(c.amount, 0, 1440);
  const quest = () => questNamed(sheet, name);
  const row = (kinds: readonly ('quest' | 'skill' | 'enemy')[]) => {
    const found = [
      ...(kinds.includes('skill') ? [skillNamed(sheet, name)].flatMap((r) => (r ? [{ kind: 'skill' as const, id: r.id, pinned: !!r.pinned, sensitive: !!r.sensitive }] : [])) : []),
      ...(kinds.includes('enemy') ? [enemyNamed(sheet, name)].flatMap((r) => (r ? [{ kind: 'enemy' as const, id: r.id, pinned: !!r.pinned, sensitive: !!r.sensitive }] : [])) : []),
      ...(kinds.includes('quest') ? [quest()].flatMap((r) => (r ? [{ kind: 'quest' as const, id: r.id, pinned: !!r.pinned, sensitive: !!r.sensitive }] : [])) : []),
    ];
    return found.length === 1 ? found[0] : undefined;
  };
  switch (c.kind) {
    case 'quest_undone': {
      const q = quest();
      const day = q && (date ? past : uncompletionDate(q, todayIso));
      // A repeat ticked today has moved on to its next day, so the tick to take back is today's.
      const on = q && day && (q.completedDates.includes(day) ? day : !date && q.completedDates.includes(todayIso) ? todayIso : '');
      return q && on ? [{ type: 'setQuestDone', questId: q.id, dateIso: on, done: false }] : [];
    }
    case 'quest_missed': {
      const q = quest();
      return q && past && q.completionStatus?.[past] !== 'missed' ? [{ type: 'setQuestOutcome', questId: q.id, dateIso: past, outcome: 'missed' }] : [];
    }
    case 'skip_quest': {
      const q = quest();
      if (!q || questDueField(q) === 'dueDate' || (date && !(isDay(date) && date >= todayIso))) return [];
      const day = timeOf(q, date, todayIso);
      return q.dateOverrides?.[day] === 'skip' ? [] : [{ type: 'shiftQuestOccurrence', questId: q.id, fromDateIso: day, toDateIso: 'skip' }];
    }
    case 'step':
    case 'step_done':
    case 'step_undone': {
      const q = quest();
      const text = words(c.title, 160);
      if (!q || !text || same(text, name)) return [];
      const known = theOne(q.steps ?? [], (s) => [s.text], text);
      const done = c.kind === 'step_done';
      if (c.kind === 'step' ? !!known : !known || known.done === done) return [];
      // Only the step that changes: `asTapped` puts it among the others as they are when it is tapped.
      return [{ type: 'updateQuest', questId: q.id, patch: { steps: [known ? { ...known, done } : { id: newId('step'), text, done: false }] } }];
    }
    case 'restore': {
      const gone = theOne((sheet.questBin ?? []).filter((b) => !sheet.quests.some((q) => q.id === b.id)), (b) => [b.quest.title], name);
      return gone ? [{ type: 'restoreQuest', questId: gone.id }] : [];
    }
    case 'unpin': {
      const found = row(['skill', 'enemy', 'quest']);
      if (found) return found.pinned ? [{ type: 'togglePin', targetKind: found.kind, id: found.id, on: false }] : [];
      const ally = theOne(sheet.allies.filter((a) => a.kind !== 'scene'), (a) => [a.name], name);
      return ally?.pinnedToHeader ? [{ type: 'togglePinAlly', allyId: ally.id }] : [];
    }
    case 'private':
    case 'not_private': {
      const found = row(['skill', 'enemy', 'quest']);
      const on = c.kind === 'private';
      return found && found.sensitive !== on ? [{ type: 'toggleSensitive', targetKind: found.kind, id: found.id, on }] : [];
    }
    case 'hp': {
      const enemy = enemyNamed(sheet, name);
      // At nothing it drops a rank, which is what a hit is for.
      return enemy && amount && amount <= 100 && amount !== enemy.hp ? [{ type: 'hitEnemy', enemyId: enemy.id, deltaHp: amount - enemy.hp }] : [];
    }
    case 'importance': {
      const skill = skillNamed(sheet, name);
      return skill && amount !== null && amount <= 100 && amount !== skill.importance ? [{ type: 'setScores', skills: [{ skillId: skill.id, importance: amount }], enemies: [] }] : [];
    }
    case 'activity': {
      const title = words(c.title, 80) || words(c.name, 80);
      return title && past ? [{ type: 'logActivity', title, date: past, ...(amount ? { minutes: amount } : {}) }] : [];
    }
    case 'rest': return amount && past ? [{ type: 'logRest', kind: 'rest', date: past, minutes: amount }] : [];
    case 'note': {
      const text = words(c.why, 1000) || name;
      return text && !sheet.inbox.some((e) => e.status === 'pending' && same(e.text, text)) ? [{ type: 'appendInboxEntry', text }] : [];
    }
    case 'title': {
      const mine = sheet.earnedTitles ?? [];
      if (!name || mine.some((t) => alike(t.name, name))) return [];
      return [{ type: 'upsertTitle', title: { id: newId('title'), name: words(name, 60), why: words(c.why, 300), source: 'Added in chat', earnedAt: todayIso } }];
    }
    case 'wear_title': {
      if (NONE.test(name)) return sheet.wornTitleId ? [{ type: 'wearTitle', titleId: null }] : [];
      const title = theOne(sheet.earnedTitles ?? [], (t) => [t.name], name);
      return title && title.id !== sheet.wornTitleId ? [{ type: 'wearTitle', titleId: title.id }] : [];
    }
    case 'feature': {
      const won = theOne(sheet.achievements, (a) => [a.title], name);
      return won && !won.featured ? [{ type: 'setFeaturedAchievement', achievementId: won.id }] : [];
    }
    case 'show': {
      const [skill, enemy] = [skillNamed(sheet, name), enemyNamed(sheet, name)];
      const item = theOne(sheet.inventory, (i) => [i.name], name);
      const found = [...(skill ? [{ avatarSkillId: skill.id }] : []), ...(enemy ? [{ headerEnemyId: enemy.id }] : []), ...(item ? [{ headerItemId: item.id }] : [])] as Partial<HeaderConfig>[];
      return found.length === 1 && !holds(sheet.headerConfig, found[0]) ? [{ type: 'updateHeaderConfig', patch: found[0] }] : [];
    }
    case 'scene': {
      const now = sheet.allies.find((a) => a.kind === 'scene' && a.equippedScene);
      if (NONE.test(name)) return now ? [{ type: 'equipHeaderScene', allyId: null }] : [];
      const scene = theOne(sheet.allies.filter((a) => a.kind === 'scene'), (a) => [a.name], name);
      return scene && scene.id !== now?.id ? [{ type: 'equipHeaderScene', allyId: scene.id }] : [];
    }
    case 'setting': {
      const patch = SETTINGS.find((s) => s.name.test(name))?.read(words(c.to, 40));
      return patch && !holds(sheet.headerConfig, patch) ? [{ type: 'updateHeaderConfig', patch }] : [];
    }
    default: return [];
  }
}

const holds = (row: object, patch: object) => Object.entries(patch).every(([k, v]) => JSON.stringify((row as Record<string, unknown>)[k]) === JSON.stringify(v));

/** What a card says a Quest's new day, repeat, time or steps would be. */
export function questEditLines(quest: Quest | undefined, patch: Partial<Quest>): string[] {
  const steps = (patch.steps ?? []).map((s) => {
    const was = quest?.steps?.find((x) => x.id === s.id);
    return !was ? `new step “${s.text}”` : was.done === s.done ? `step “${s.text}”` : s.done ? `tick off “${s.text}”` : `untick “${s.text}”`;
  });
  return [
    ...(patch.recurrence ? [`repeat ${(patch.recurrence.text ?? '').replace(/^(?!every)/i, 'every ')}`, ...(patch.nextDue ? [`from ${shortDay(patch.nextDue)}`] : [])] : []),
    ...(patch.kind === 'side' ? ['stop repeating'] : []),
    ...(patch.dueDate ? [`on ${shortDay(patch.dueDate)}`] : 'dueDate' in patch && !patch.recurrence && !patch.daysOfWeek && patch.kind !== 'side' ? ['no date'] : []),
    ...(patch.dueTime ? [`at ${patch.dueTime}`] : patch.dueTime === '' ? ['no time'] : []),
    ...(patch.notifyReminder === false && patch.dueTime !== '' ? ['no reminder'] : []),
    ...(patch.notes ? [`add the note “${patch.notes}”`] : []),
    ...(patch.priority ? [`priority ${patch.priority}`] : []),
    ...(patch.whyItMatters === '' ? ['clear why'] : []), ...(patch.nextStep === '' ? ['clear the next step'] : []), ...(patch.doneWhen === '' ? ['clear “done when”'] : []),
    ...steps,
  ];
}

/** What a card says for the changes in this file, or null when it is not one of them. */
export function editLine(op: SheetOperation, sheet: SheetV2): string | null {
  const title = (id: string) => sheet.quests.find((q) => q.id === id)?.title ?? 'it';
  switch (op.type) {
    case 'shiftQuestOccurrence': return op.toDateIso === 'skip' ? `Skip “${title(op.questId)}” on ${shortDay(op.fromDateIso)}` : `Move “${title(op.questId)}” to ${shortDay(op.toDateIso)}`;
    case 'setQuestDone': return op.done ? `Tick “${title(op.questId)}”${op.dateIso ? ` for ${shortDay(op.dateIso)}` : ''}` : `Untick “${title(op.questId)}”${op.dateIso ? ` for ${shortDay(op.dateIso)}` : ''}`;
    case 'setQuestOutcome': return op.outcome === 'missed' ? `“${title(op.questId)}” not done${op.dateIso ? ` on ${shortDay(op.dateIso)}` : ''}` : null;
    case 'restoreQuest': return `Bring back “${sheet.questBin?.find((b) => b.id === op.questId)?.quest.title ?? title(op.questId)}”`;
    case 'togglePinAlly': return `Unpin ${sheet.allies.find((a) => a.id === op.allyId)?.name ?? 'it'}`;
    case 'hitEnemy': {
      const enemy = sheet.enemies.find((e) => e.id === op.enemyId);
      return enemy ? `${nameOf(enemy)}: ${op.deltaHp < 0 ? `take off ${-op.deltaHp} HP` : `add ${op.deltaHp} HP`}` : null;
    }
    case 'reorderInventoryItem': return `Move “${sheet.inventory.find((i) => i.id === op.itemId)?.name ?? 'it'}” ${op.direction}`;
    case 'logActivity': return `Did: ${op.title}${op.minutes ? `, ${op.minutes} min` : ''} (${shortDay(op.date)})`;
    case 'logRest': return `Rest: ${op.minutes} min (${shortDay(op.date)})`;
    case 'appendInboxEntry': return `Inbox: ${op.text}`;
    case 'upsertTitle': return `Title: ${op.title.name}`;
    case 'wearTitle': return op.titleId ? `Wear the title “${sheet.earnedTitles?.find((t) => t.id === op.titleId)?.name ?? 'already gone'}”` : 'Wear no title';
    case 'setFeaturedAchievement': return `Feature “${sheet.achievements.find((a) => a.id === op.achievementId)?.title ?? 'already gone'}”`;
    case 'equipHeaderScene': return op.allyId ? `Scene: ${sheet.allies.find((a) => a.id === op.allyId)?.name ?? 'already gone'}` : 'No scene';
    case 'updateHeaderConfig': {
      const { avatarSkillId, headerEnemyId, headerItemId } = op.patch;
      const top = [sheet.skills.find((s) => s.id === avatarSkillId), sheet.enemies.find((e) => e.id === headerEnemyId)].flatMap((r) => (r ? [nameOf(r)] : []))[0] ?? sheet.inventory.find((i) => i.id === headerItemId)?.name;
      return top ? `Show ${top} at the top of the sheet` : (SETTINGS.map((s) => s.says(op.patch)).find(Boolean) ?? null);
    }
    default: return null;
  }
}

/** Whether the sheet already shows one of these changes. Undefined when it is not one that can be told from the sheet. */
export function editIsOnSheet(op: SheetOperation, sheet: SheetV2): boolean | undefined {
  switch (op.type) {
    case 'shiftQuestOccurrence': {
      const q = sheet.quests.find((x) => x.id === op.questId);
      if (!q) return false;
      if (questDueField(q) === 'dueDate') return q.dueDate === op.toDateIso;
      return q.dateOverrides?.[op.fromDateIso] === op.toDateIso || (op.toDateIso !== 'skip' && q.nextDue === op.toDateIso);
    }
    case 'setQuestDone': return sheet.quests.some((q) => q.id === op.questId && q.completedDates.includes(op.dateIso ?? '') === op.done);
    case 'setQuestOutcome': return sheet.quests.some((q) => q.id === op.questId && q.completionStatus?.[op.dateIso ?? ''] === op.outcome);
    case 'restoreQuest': return sheet.quests.some((q) => q.id === op.questId);
    case 'togglePin': return [...sheet.skills, ...sheet.enemies, ...sheet.quests].some((x) => x.id === op.id && !!x.pinned === (op.on ?? true));
    case 'toggleSensitive': return [...sheet.skills, ...sheet.enemies, ...sheet.quests].some((x) => x.id === op.id && !!x.sensitive === (op.on ?? true));
    case 'togglePinAlly': return !sheet.allies.some((a) => a.id === op.allyId && a.pinnedToHeader);
    case 'appendInboxEntry': return sheet.inbox.some((e) => e.text === op.text);
    case 'upsertTitle': return !!sheet.earnedTitles?.some((t) => t.id === op.title.id);
    case 'wearTitle': return (sheet.wornTitleId ?? null) === op.titleId;
    case 'setFeaturedAchievement': return sheet.achievements.some((a) => a.id === op.achievementId && a.featured);
    case 'equipHeaderScene': return (sheet.allies.find((a) => a.equippedScene)?.id ?? null) === op.allyId;
    case 'updateHeaderConfig': return holds(sheet.headerConfig, op.patch);
    default: return undefined;
  }
}

/** The steps touched, among the others as they are now. */
function stepsNow(questId: string, touched: QuestStep[], sheet: SheetV2): { steps: QuestStep[] } {
  const has = sheet.quests.find((q) => q.id === questId)?.steps ?? [];
  return { steps: [...has.map((s) => { const now = touched.find((x) => x.id === s.id); return now ? { ...s, done: now.done } : s; }), ...touched.filter((s) => !has.some((x) => x.id === s.id))] };
}

/** As it is tapped: only what the card said changes, so an edit made since the card was shown stays. */
export function freshEdit(op: SheetOperation, sheet: SheetV2): SheetOperation {
  if (op.type === 'updateQuest' && op.patch.notes) {
    const { notes, ...rest } = op.patch;
    const had = sheet.quests.find((q) => q.id === op.questId)?.notes;
    // Added to what is written there now, never in place of it.
    const next = had?.includes(notes) ? rest : { ...rest, notes: had ? `${had}\n${notes}` : notes };
    return rest.steps ? { ...op, patch: { ...next, ...stepsNow(op.questId, rest.steps, sheet) } } : { ...op, patch: next };
  }
  if (op.type === 'updateQuest' && op.patch.steps) {
    return { ...op, patch: { ...op.patch, ...stepsNow(op.questId, op.patch.steps, sheet) } };
  }
  if (op.type === 'upsertAlly') {
    const now = sheet.allies.find((a) => a.id === op.ally.id);
    return now ? { ...op, ally: { ...now, artKey: op.ally.artKey } } : op;
  }
  if (op.type === 'upsertInventoryItem') {
    const now = sheet.inventory.find((i) => i.id === op.item.id);
    return now ? { ...op, item: { ...now, kind: op.item.kind } } : op;
  }
  if (op.type === 'upsertLifePeriod') {
    const now = sheet.story.lifePeriods.find((p) => p.id === op.period.id);
    return now ? { ...op, period: { ...now, endDate: op.period.endDate } } : op;
  }
  return op;
}
