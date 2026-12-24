import { localDay } from '../domain/localDay';
import { REAL_PEOPLE, soundsHeavy } from '../domain/atRisk';
import { helpFirst } from '../domain/emergency';
import { sheetForAI, sheetForEndpoint, toSyncPayload } from '../domain/egress';
import { askGemini } from './gemini';
import { addDaysIso, dayOfWeekFromIso } from '../domain/belts';
import { nextOccurrence, parseRecurrence, type Recurrence } from '../domain/recurrence';
import { dayName, newEnemyOperation } from '../domain/actions';
import { finishedOnce } from '../domain/chatChanges';
import { keepPrivate } from '../domain/keepPrivate';
import { WHEN } from '../domain/noKeyChat';
import { questDueField } from '../domain/questDue';
import { dueTimeForDate, openDates } from '../domain/questSchedule';
import { readOp } from './opSync';
import { CORE_BESTIARY } from '../domain/bestiary';
import {
  type Enemy,
  MEASURE_META,
  type MeasureId,
  type NewQuestInput,
  type Quest,
  type QuestKind,
  type SheetOperation,
  type SheetV2,
  type SkillMastery,
} from '../domain/types';

export interface AIProposal {
  summary: string;
  operations: SheetOperation[];
  reply: string;
  /** Why something they plainly asked for was left alone. */
  cannot?: string;
}

export interface AIAdapter {
  readonly id: string;
  readonly label: string;
  proposeSheetOperations(
    input: string,
    sheet: SheetV2,
    signal?: AbortSignal,
  ): Promise<AIProposal>;
}

export type AIProviderId =
  | 'local-deterministic'
  | 'byo-gemini'
  | 'byo-claude'
  | 'local-agent-bridge';

export interface AISettings {
  provider?: AIProviderId;
  chatBackend?: 'personal-claude' | 'codex' | 'local-llm' | 'offline-triage' | 'byo-gemini';
  geminiKey?: string;
  claudeKey?: string;
  bridgeUrl?: string;
  localLlmKind?: 'ollama' | 'openai-compat';
  localLlmUrl?: string;
  localLlmModel?: string;
}

/** CS-230: roster creation and player wording are the player's own saves, never a model's. */
const PLAYER_ONLY_OPS: ReadonlySet<SheetOperation['type']> = new Set(['addSkill', 'addEnemy', 'editRosterText', 'upsertMinion', 'removeMinion', 'removeRow', 'editDetails']);

/** A model writes null for what it leaves out, in any change and in a new Quest or patch inside it. */
const withoutNulls = (value: object): object => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null));
const withoutBlanks = (op: unknown): unknown => {
  if (!op || typeof op !== 'object' || Array.isArray(op)) return op;
  const inner = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? withoutNulls(v) : v);
  const { quest, patch, ...rest } = withoutNulls(op) as { quest?: unknown; patch?: unknown };
  return { ...rest, ...(quest !== undefined ? { quest: inner(quest) } : {}), ...(patch !== undefined ? { patch: inner(patch) } : {}) };
};

/** A patch with nothing in it and no words beside it would be offered, tapped and change nothing. */
const changesNothing = (op: SheetOperation): boolean =>
  'patch' in op && !Object.keys(op.patch).length && !('note' in op && op.note);

export function modelOperations(raw: unknown): SheetOperation[] {
  return Array.isArray(raw) ? raw.flatMap((op) => readOp(withoutBlanks(op)) ?? []).filter((op) => !PLAYER_ONLY_OPS.has(op.type) && !changesNothing(op)) : [];
}

/** The reply, and what in it was left undone, since the model may say it is done. */
function honestReply(raw: unknown, reply: string): string {
  const left = Array.isArray(raw) ? raw.length - modelOperations(raw).length : 0;
  return left ? `${reply}\n\n${left === 1 ? 'One change was' : `${left} changes were`} not made: I can’t do ${left === 1 ? 'it' : 'those'} from this chat. You can on the sheet itself.` : reply;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** `todayIso` lets it name a day that is not today, such as a Quest done yesterday. */
export function describeSheetOperation(op: SheetOperation, sheet: SheetV2, todayIso?: string): string {
  const onDay = (iso: string | undefined) => (iso && todayIso && iso !== todayIso ? ` on ${dayName(iso)}` : '');
  switch (op.type) {
    case 'addQuest': {
      const timeSuffix = op.quest.dueTime ? ` at ${op.quest.dueTime}` : '';
      const { recurrence: rule, nextDue, dueDate } = op.quest;
      const daysOfWeek = op.quest.daysOfWeek ?? [];
      const repeats = rule?.text ? `, ${rule.text.replace(/^(?!every)/, 'every ').replace(/ at \d.*$/, '')}` : daysOfWeek.length === 7 ? ', every day' : daysOfWeek.length ? `, every ${daysOfWeek.map((d) => DAY_NAMES[d]).join(', ')}` : '';
      const first = rule ? nextDue : dueDate;
      return `Add ${op.quest.kind} quest "${op.quest.title}"${timeSuffix}${repeats}${first ? `${rule ? ', from' : ' on'} ${dayName(first)}` : ''}${op.quest.sensitive ? ', kept private' : ''}`;
    }
    case 'importQuests':
      return `Import ${op.quests.length} quests (${op.batch})`;
    case 'removeImportBatch':
      return `Remove quests imported in ${op.batch}`;
    case 'mergeQuests': {
      const q = sheet.quests.find((item) => item.id === op.targetId);
      return `Merge ${op.sourceIds.length} quests into "${q?.title ?? op.targetId}"`;
    }
    case 'removeQuest': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      const under = sheet.quests.filter((item) => item.parentId === op.questId).length;
      return `Remove "${q?.title ?? op.questId}"${under ? `, with the ${under === 1 ? 'smaller Quest' : `${under} smaller Quests`} under it` : ''}`;
    }
    case 'restoreQuest': {
      const b = sheet.questBin?.find((item) => item.id === op.questId);
      return `Restore "${b?.quest.title ?? op.questId}"`;
    }
    case 'shiftQuestOccurrence': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      const label = q?.title ?? op.questId;
      return op.toDateIso === 'skip'
        ? `Skip "${label}" on ${dayName(op.fromDateIso)}`
        : `Move "${label}" from ${dayName(op.fromDateIso)} to ${dayName(op.toDateIso)}`;
    }
    case 'toggleQuestDone': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `Mark "${q?.title ?? op.questId}" complete`;
    }
    case 'setQuestDone': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `Mark "${q?.title ?? op.questId}" ${op.done ? 'complete' : 'not done'}${onDay(op.dateIso)}`;
    }
    case 'revert':
      return 'Undo a change';
    case 'appendInboxEntry':
      return `Add to Inbox: "${op.text}"`;
    case 'submitInboxOutline':
      return `Submit ${op.nodes.length} Inbox bullets`;
    case 'setQuestOutcome': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `Log "${q?.title ?? op.questId}" as ${op.outcome.replace('_', ' ')}${onDay(op.dateIso)}`;
    }
    case 'backfillQuestHistory': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `Backfill ${op.dates.length} day${op.dates.length === 1 ? '' : 's'} for "${q?.title ?? op.questId}"`;
    }
    case 'toggleQuestReminder': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `${op.enabled ? 'Enable' : 'Silence'} reminder for "${q?.title ?? op.questId}"`;
    }
    case 'updateQuest': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      const changes: string[] = [];
      if (op.patch.priority) changes.push(`P${op.patch.priority}`);
      if (op.patch.dueDate) changes.push(`due ${dayName(op.patch.dueDate)}`);
      if (op.patch.dueTime) changes.push(`at ${op.patch.dueTime}`);
      for (const [day, time] of Object.entries(op.patch.dueTimeByWeekday ?? {})) if (time !== q?.dueTimeByWeekday?.[Number(day)]) changes.push(`at ${time} on ${DAY_NAMES[Number(day)]}`);
      if (op.patch.recurrence?.text) changes.push(op.patch.recurrence.text);
      if (op.patch.notes !== undefined) changes.push('note');
      const suffix = changes.length > 0 ? ` (${changes.join(', ')})` : '';
      if (q && op.patch.title && op.patch.title !== q.title) return `Rename "${q.title}" to "${op.patch.title}"${suffix}`;
      return `Update quest "${op.patch.title ?? q?.title ?? op.questId}"${suffix}`;
    }
    case 'checkIn': {
      const pairs = Object.entries(op.patch)
        .filter(([, v]) => typeof v === 'number')
        .map(([k, v]) => `${MEASURE_META.find((m) => m.id === k)?.label ?? k} ${v}`);
      return pairs.length > 0 ? `Save check-in (${pairs.join(', ')})` : 'Save check-in';
    }
    case 'adjustSkillMastery': {
      const s = sheet.skills.find((item) => item.id === op.skillId);
      return `Set ${s?.className ?? op.skillId} mastery to ${op.mastery}%`;
    }
    case 'updateSkillInfo':
      return `Update what "${sheet.skills.find((s) => s.id === op.skillId)?.name ?? op.skillId}" says`;
    case 'updateEnemyInfo':
      return `Update what "${sheet.enemies.find((e) => e.id === op.enemyId)?.name ?? op.enemyId}" says`;
    case 'addSkill':
      return `Add Skill "${op.skill.name}"`;
    case 'addEnemy':
      return `Add Enemy "${op.enemy.name}"`;
    case 'upsertMinion':
      return `Minion "${op.minion.name}"`;
    case 'removeMinion':
      return `Remove a minion of "${sheet.enemies.find((e) => e.id === op.enemyId)?.name ?? op.enemyId}"`;
    case 'removeRow':
      return `Remove "${[...sheet.skills, ...sheet.enemies].find((x) => x.id === op.id)?.name ?? sheet.achievements.find((x) => x.id === op.id)?.title ?? op.id}"`;
    case 'editDetails':
      return `Change the words on "${[...sheet.allies, ...sheet.inventory, ...sheet.story.lifePeriods].find((x) => x.id === op.id)?.name ?? [...sheet.achievements, ...sheet.story.timelineEvents].find((x) => x.id === op.id)?.title ?? op.id}"`;
    case 'editRosterText': {
      const row = op.targetKind === 'skill' ? sheet.skills.find((s) => s.id === op.id) : sheet.enemies.find((e) => e.id === op.id);
      return `Rename or describe "${row?.name ?? op.id}"`;
    }
    case 'setScores':
      return `Recalibrate ${op.skills.length} Skill and ${op.enemies.length} Enemy scores`;
    case 'hitEnemy': {
      const e = sheet.enemies.find((item) => item.id === op.enemyId);
      const sign = op.deltaHp > 0 ? `+${op.deltaHp}` : `${op.deltaHp}`;
      return `${op.deltaHp < 0 ? 'Strike' : 'Mend'} "${e?.name ?? op.enemyId}" (${sign} HP)`;
    }
    case 'updateMainQuest':
      return `Update Main Quest${op.patch.title ? `: "${op.patch.title}"` : ''}`;
    case 'updateHeaderConfig':
      return 'Update header preferences';
    case 'resetLevel':
      return 'Reset character level to 1 (XP history kept)';
    case 'grantXp':
      return `+${op.amount} XP: ${op.reason}`;
    case 'setModeXp':
      return 'Award time-in-mode XP';
    case 'rollForwardQuests':
      return 'Roll missed quests forward';
    case 'setModeSpan':
      return `Correct time log to ${op.mode}`;
    case 'upsertTitle':
      return `Add title "${op.title.name}"`;
    case 'wearTitle':
      return 'Change worn title';
    case 'setTitle':
      return op.title ? `Set title to "${op.title}"` : 'Clear active title';
    case 'togglePin': {
      const title =
        op.targetKind === 'quest'
          ? sheet.quests.find((q) => q.id === op.id)?.title
          : op.targetKind === 'skill'
            ? sheet.skills.find((s) => s.id === op.id)?.className
            : sheet.enemies.find((e) => e.id === op.id)?.name;
      return `Toggle pin on ${title ?? op.id}`;
    }
    case 'markInboxStatus':
      return `Mark inbox entry ${op.status}`;
    case 'removeInboxEntry':
      return 'Remove inbox entry';
    case 'upsertAchievement':
      return `Add or update achievement "${op.achievement.title}"`;
    case 'setFeaturedAchievement': {
      const ach = sheet.achievements.find((a) => a.id === op.achievementId);
      return `Feature achievement "${ach?.title ?? op.achievementId}"`;
    }
    case 'upsertAlly':
      return `${op.ally.id && sheet.allies.some((a) => a.id === op.ally.id) ? 'Update' : 'Add'} ${op.ally.kind} "${op.ally.name}"`;
    case 'removeAlly': {
      const ally = sheet.allies.find((a) => a.id === op.allyId);
      return `Remove ally "${ally?.name ?? op.allyId}"`;
    }
    case 'toggleSensitive': {
      const list = op.targetKind === 'quest' ? sheet.quests.map((q) => ({ id: q.id, n: q.title }))
        : op.targetKind === 'skill' ? sheet.skills.map((s) => ({ id: s.id, n: s.className }))
        : sheet.enemies.map((e) => ({ id: e.id, n: e.name }));
      const name = list.find((x) => x.id === op.id)?.n;
      return name ? `Toggle sensitive on "${name}"` : 'Keep it private';
    }
    case 'togglePinAlly': {
      const ally = sheet.allies.find((a) => a.id === op.allyId);
      return `Toggle header pin on "${ally?.name ?? op.allyId}"`;
    }
    case 'pinHeaderAlly':
      return `Pin "${op.name}" to the header`;
    case 'equipHeaderScene': {
      if (op.allyId === null) return 'Clear equipped header scene';
      const scene = sheet.allies.find((a) => a.id === op.allyId);
      return `Equip scene "${scene?.name ?? op.allyId}"`;
    }
    case 'upsertInventoryItem':
      return `${op.item.id && sheet.inventory.some((i) => i.id === op.item.id) ? 'Update' : 'Add'} ${op.item.kind} "${op.item.name}"`;
    case 'removeInventoryItem': {
      const item = sheet.inventory.find((i) => i.id === op.itemId);
      return `Remove inventory item "${item?.name ?? op.itemId}"`;
    }
    case 'reorderInventoryItem': {
      const item = sheet.inventory.find((i) => i.id === op.itemId);
      return `Move "${item?.name ?? op.itemId}" ${op.direction}`;
    }
    case 'addJournalEntry':
      return `Add journal entry (${op.entry.date})`;
    case 'upsertJournalEntry':
      return `Save journal entry (${op.entry.date})`;
    case 'removeJournalEntry':
      return 'Remove a journal entry';
    case 'addTimelineEvent':
      return `Add timeline event "${op.event.title}"`;
    case 'upsertActivityMenu':
      return `Save activity menu "${op.menu.title}"`;
    case 'removeActivityMenu': {
      const menu = sheet.activityMenus.find((m) => m.id === op.menuId);
      return `Remove activity menu "${menu?.title ?? op.menuId}"`;
    }
    case 'logActivityChoice':
      return `Log activity "${op.activityTitle}"`;
    case 'logMode':
      return `Set mode to ${op.entry.mode}`;
    case 'saveWorkout':
      return `${op.session.finishedAt ? 'Log' : 'Save'} ${op.session.workoutName ?? 'workout'} on ${op.session.date}`;
    case 'discardWorkout':
      return 'Discard a workout session';
    case 'setWorkoutPlan':
      return `Update workout plan (${Object.keys(op.patch).join(', ')})`;
    case 'startRest':
      return `Start ${op.kind} timer`;
    case 'stopRest':
      return 'Stop rest timer';
    case 'logRest':
      return `Log ${op.minutes}m ${op.kind} on ${op.date}`;
    case 'logActivity':
      return `Log "${op.title}" on ${op.date}`;
    case 'upsertTimelineEvent':
      return `Save Story event "${op.event.title}"`;
    case 'removeTimelineEvent':
      return 'Remove a Story event';
    case 'upsertLifePeriod':
      return `Save Story period "${op.period.name}"`;
    case 'removeLifePeriod':
      return 'Remove a Story period';
  }
}

const WEEKDAY_MAP: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

function normalizePhrase(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function resolveRelativeDate(token: string, todayIso: string): string | null {
  const clean = token.trim().toLowerCase().replace(/^next\s+/, '');
  if (clean === 'today' || clean === 'tonight') return todayIso;
  if (/^(?:tomorrow|tmrw?|tmw)$/.test(clean)) return addDaysIso(todayIso, 1);
  if (clean === 'yesterday') return addDaysIso(todayIso, -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;

  const wd = WEEKDAY_MAP[clean];
  if (wd !== undefined) {
    const todayWd = dayOfWeekFromIso(todayIso);
    const delta = (wd - todayWd + 7) % 7 || 7;
    // "Next thursday", said on a Wednesday, is not tomorrow but the one in next week.
    const thisWeek = (wd + 6) % 7 > (todayWd + 6) % 7;
    return addDaysIso(todayIso, delta + (thisWeek && /^next\s/i.test(token.trim()) ? 7 : 0));
  }
  return null;
}

const MATCH_STOPWORDS = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'your', 'out', 'all', 'to', 'on', 'in', 'of', 'at', 'by', 'as', 'is']);

function findBestMatch<T>(
  text: string,
  items: readonly T[],
  namesOf: (item: T) => (string | undefined)[],
): T | undefined {
  const normInput = normalizePhrase(text);
  let best: T | undefined;
  let bestScore = 0;

  for (const item of items) {
    let itemBest = 0;
    for (const rawName of namesOf(item)) {
      if (!rawName) continue;
      const normName = normalizePhrase(rawName);
      if (!normName) continue;
      if (normInput.includes(normName)) {
        itemBest = Math.max(itemBest, normName.length + 100);
        continue;
      }
      const tokens = normName.split(' ').filter((t) => t.length >= 2 && !MATCH_STOPWORDS.has(t));
      const hits = tokens.filter((t) => new RegExp(`\\b${t}\\b`).test(normInput));
      if (hits.length > 0) {
        itemBest = Math.max(itemBest, hits.reduce((acc, t) => acc + t.length, 0));
      }
    }
    if (itemBest > bestScore) {
      best = item;
      bestScore = itemBest;
    }
  }
  return best;
}

/** Of two that match as well, the one still to do, or with `finished` the one that is done. */
function findMatchingQuest(text: string, quests: readonly Quest[], finished = false): Quest | undefined {
  const order = [...quests].sort((a, b) => (finished ? -1 : 1) * (Number(finishedOnce(a)) - Number(finishedOnce(b))));
  return findBestMatch(text, order, (q) => [q.title, q.gcalKeyword]);
}

function findMatchingSkill(text: string, skills: readonly SkillMastery[]): SkillMastery | undefined {
  return findBestMatch(text, skills, (s) => [s.className, s.name, s.id]);
}

function findMatchingEnemy(text: string, enemies: readonly Enemy[]): Enemy | undefined {
  return findBestMatch(text, enemies, (e) => [e.name, e.creatureKey, e.id]);
}

/** Where a bare hour can only be a time: at the end, or before a day. So "at 3 kings road" keeps its number. */
const THEN_DAY = '(?=[.,!]*\\s*$|\\s+(?:today|tomorrow|tmrw?|tmw|on|next|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\\b)';
const HALF_PAST = new RegExp(`\\b(?:at\\s+)?half\\s+(?:past\\s+)?([1-6])\\b${THEN_DAY}`, 'gi');
const BARE_HOUR = new RegExp(`\\bat\\s+([1-6])\\b${THEN_DAY}`, 'gi');

/**
 * The ways people type a time, as one the reader knows: "7.30pm", "at noon", "half 3", "at 8 tonight", "4/1 9am".
 * From 1 to 6 means the afternoon. "At 8" could be either, so it stays as they wrote it.
 */
const plainTimes = (text: string): string =>
  text
    .replace(/\b(at\s+\d{1,2}(?:[:.]\d{2})?)\s+(?:in\s+the\s+(morning|afternoon|evening)|(tonight))\b/gi, (_, at: string, part?: string, tonight?: string) => `${at}${/morning/i.test(part ?? '') ? 'am' : 'pm'}${tonight ? ' tonight' : ''}`)
    .replace(HALF_PAST, (_, h: string) => `at ${Number(h) + 12}:30`)
    .replace(BARE_HOUR, (_, h: string) => `at ${Number(h) + 12}:00`)
    .replace(/(?<!\bon\s)\b\d{1,2}\/\d{1,2}(?=\s+(?:at\s+)?\d{1,2}(?:[:.]\d{2}|\s*[ap]m)\b)/gi, 'on $&')
    .replace(/\b(\d{1,2})\.(\d{2})(?=\s*(?:am|pm)\b)/gi, '$1:$2')
    .replace(/\b(at\s+\d{1,2})\.(\d{2})\b/gi, '$1:$2')
    .replace(/\bat\s+(?:noon|midday)\b/gi, 'at 12:00');

function extractTimeToken(said: string): { dueTime?: string; stripped: string } {
  const text = plainTimes(said);
  const re24 = /\b(?:at\s+)?(\d{1,2}):(\d{2})(?:\s*(am|pm))?\b/i;
  const re12 = /\b(?:at\s+)?(\d{1,2})\s*(am|pm)\b/i;
  const match24 = re24.exec(text);
  if (match24) {
    let h = Number(match24[1]);
    const meridiem = match24[3]?.toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    const hh = String(Math.min(23, Math.max(0, h))).padStart(2, '0');
    const mm = String(Math.min(59, Math.max(0, Number(match24[2])))).padStart(2, '0');
    return {
      dueTime: `${hh}:${mm}`,
      stripped: text.replace(match24[0], '').replace(/\s+/g, ' ').trim(),
    };
  }
  const match12 = re12.exec(text);
  if (match12) {
    let h = Number(match12[1]);
    const meridiem = match12[2].toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    const hh = String(Math.min(23, Math.max(0, h))).padStart(2, '0');
    return {
      dueTime: `${hh}:00`,
      stripped: text.replace(match12[0], '').replace(/\s+/g, ' ').trim(),
    };
  }
  return { stripped: text };
}

function extractPriorityToken(text: string): { priority?: 1 | 2 | 3 | 4; stripped: string } {
  const m = /\b(?:p([1-4])|priority\s*[:=]?\s*([1-4]))\b/i.exec(text);
  if (!m) return { stripped: text };
  const p = Number(m[1] ?? m[2]) as 1 | 2 | 3 | 4;
  return {
    priority: p,
    stripped: text.replace(m[0], '').replace(/\s+/g, ' ').trim(),
  };
}

function extractNoteToken(text: string): { notes?: string; stripped: string } {
  const m = /\s*(?:,|with\s+)?\bnotes?\s*[:=-]\s*(.+)$/i.exec(text);
  if (!m) return { stripped: text };
  const notes = m[1].trim();
  return {
    ...(notes ? { notes } : {}),
    stripped: text.slice(0, m.index).trim(),
  };
}

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY = '(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?)';
const DAY_NAME = '(?:sun|mon|tues|wednes|thurs|fri|satur)day';
const BETWEEN = '(?:\\s*,\\s*(?:and\\s+)?|\\s*&\\s*|\\s+and\\s+|\\s+)';
const daysIn = (said: string) => said.match(new RegExp(`\\b${DAY}`, 'gi'))!.map((d) => WEEK[weekdayIn(d)]);
const weekdayIn = (said: string) => WEEK.findIndex((d) => d.startsWith(said.toLowerCase().slice(0, 3)));

/** Ways people say a repeat, put into the words `parseRecurrence` knows. */
const REPEAT_SAID: readonly [RegExp, (m: RegExpExecArray) => string][] = [
  [new RegExp(`\\b(?:on\\s+)?(?:every|the)\\s+(first|1st|second|2nd|third|3rd|fourth|4th|last)\\s+(${DAY})\\s+of\\s+(?:the|every|each)\\s+month\\b`, 'i'), (m) => `every ${m[1]} ${m[2]}`],
  [/\b(?:on\s+)?(?:the\s+)?(\d{1,2}(?:st|nd|rd|th))\s+of\s+(?:the|every|each)\s+month\b/i, (m) => `every ${m[1]}`],
  [/\b(?:every|each)\s+month\s+on\s+the\s+(\d{1,2}(?:st|nd|rd|th))\b/i, (m) => `every ${m[1]}`],
  [new RegExp(`\\bevery\\s+(?:other|second)\\s+(${DAY})\\b`, 'i'), (m) => `every other ${m[1]}`],
  [new RegExp(`\\b(?:every|each)\\s+(${DAY})\\s*(?:-|–|to)\\s*(${DAY})\\b`, 'i'), (m) => {
    const [from, to] = [weekdayIn(m[1]), weekdayIn(m[2])];
    return `every ${Array.from({ length: ((to - from + 7) % 7) + 1 }, (_, i) => WEEK[(from + i) % 7]).join(', ')}`;
  }],
  [/\bmon\s*[-–]\s*fri\b/i, () => 'every monday, tuesday, wednesday, thursday, friday'],
  [new RegExp(`\\b(?:every|each)\\s+(${DAY}(?:${BETWEEN}${DAY})+)\\b`, 'i'), (m) => `every ${daysIn(m[1]).join(', ')}`],
  [new RegExp(`\\b(?:on\\s+)?(${DAY_NAME}s(?:${BETWEEN}${DAY_NAME}s)+)\\b`, 'i'), (m) => `every ${daysIn(m[1]).join(', ')}`],
  // "Gym mon wed fri" is a habit. "Party fri and sat", or three days in a row, is one long weekend.
  [new RegExp(`\\b(?:on\\s+)?(${DAY}(?:${BETWEEN}${DAY}){2,})\\b`, 'i'), (m) => {
    const days = daysIn(m[1]).map((d) => WEEK.indexOf(d));
    return days.every((d, i) => !i || d === (days[i - 1] + 1) % 7) ? '' : `every ${daysIn(m[1]).join(', ')}`;
  }],
  [/\b(?:on\s+)?(sun|mon|tues|wednes|thurs|fri|satur)days\b/i, (m) => `every ${m[1]}day`],
  [new RegExp(`\\beach\\s+(day|week|month|year|weekday|${DAY})\\b`, 'i'), (m) => `every ${m[1]}`],
];

const PART = '(morning|afternoon|evening|night)';
const PART_REPEAT = new RegExp(`\\b(?:every|each)\\s+(?:single\\s+)?((?:other\\s+)?(?:(?:${DAY}(?:${BETWEEN}${DAY})*|weekday)\\s+)?)${PART}\\b`, 'i');
/** "Until friday", "except sunday", "this week": a repeat can't hold these, so the words stay as they were typed. */
const REPEAT_LIMIT = /\b(?:until|till?|'til|except|not\s+(?:on|mon|tue|wed|thu|fri|sat|sun)[a-z]*|apart\s+from|unless|starting|beginning|from\s+(?:next|now|today|tonight|tomorrow|\d|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:this|next)\s+(?:week|month|year)|(?:this|next)\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|for\s+(?:a|an|the|one|two|three|four|five|six|seven|ten|\d+)\s+(?:next\s+|more\s+)?(?:couple\s+of\s+|few\s+)?(?:nights?|days?|weeks?|months?))\b/i;
const PARTS_LISTED = new RegExp(`\\b${PART}s?\\b\\s*,|\\bnoon\\s+and\\s+${PART}\\b`, 'i');
const HOUR_SAID = /\bat\s+(?:\d{1,2}(?:[:.]\d{2})?(?:\s*[ap]m\b)?|noon|midday|midnight)|\b\d{1,2}(?:[:.]\d{2})?\s*[ap]m\b|\b\d{1,2}:\d{2}\b|\b(?:at\s+half|half\s+past)\s+\d{1,2}/gi;

/** "Every night at 10", "each monday evening": the repeat in words the reader knows, with the hour in the right half of the day. Null when one repeat can't hold it. */
function plainParts(said: string): string | null {
  const text = said.replace(/\bnightly\b/gi, 'every night').replace(/\b(every|each)\s+single\s+day\b/gi, 'every day');
  const hit = PART_REPEAT.exec(text);
  if (!hit) return text;
  if (REPEAT_LIMIT.test(text) || PARTS_LISTED.test(text) || (text.match(HOUR_SAID)?.length ?? 0) > 1) return null;
  const part = hit[2].toLowerCase();
  const which = hit[1].trim().toLowerCase();
  // Several days are one phrase each way: "every tuesday and thursday night".
  const rule = !which ? 'every day' : which === 'other' ? 'every other day' : `every ${which}`;
  // "Every morning and evening": one a day is the nearest repeat, and both stay in its name.
  const both = new RegExp(`^\\s+and\\s+(?:every\\s+|each\\s+)?${PART}\\b`, 'i').exec(text.slice(hit.index + hit[0].length));
  if (!both && PART_REPEAT.test(text.slice(hit.index + hit[0].length))) return null;
  if (both) return text.replace(hit[0] + both[0], `${rule} ${part} and ${both[1].toLowerCase()}`);
  const half = text.replace(/\b(?:at\s+half\s+(?:past\s+)?|half\s+past\s+)(\d{1,2})\b/i, 'at $1:30');
  const timed = half.replace(/\bat\s+(\d{1,2})([:.]\d{2})?(?![\d:.]*\d|\s*[ap]m\b)/i, (all, h: string, min = '') => {
    const hour = Number(h);
    if (hour < 1 || hour > 12) return all;
    const morning = part === 'morning' ? hour < 12 : part === 'night' && (hour < 5 || hour === 12);
    return `at ${h}${min.replace('.', ':')}${morning ? 'am' : 'pm'}`;
  });
  if (timed.match(HOUR_SAID)) return timed.replace(hit[0], rule);
  // With no time, which part of the day it was stays in its name.
  return `${timed.replace(hit[0], ' ').replace(/[.!\s]+$/, '')} ${part === 'night' ? 'at night' : `in the ${part}`} ${rule}`;
}

function extractRecurrenceToken(
  text: string,
  todayIso: string,
): { recurrence?: Recurrence; nextDue?: string; dueTime?: string; stripped: string } {
  const everyRe =
    /\b(every!?\s+(?:other\s+(?:day|week|month|year)|\d+\s+(?:days?|weeks?|months?|years?)|(?:weekday|workday|weekend|day)|(?:(?:first|1st|second|2nd|third|3rd|fourth|4th|last)\s+)?(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?)(?:\s*(?:,|and)\s*(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?))*|\d{1,2}(?:st|nd|rd|th))(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)\b/i;
  for (const [said, phraseOf] of REPEAT_SAID) {
    const hit = said.exec(text);
    const phrase = hit && phraseOf(hit);
    const parsed = phrase && parseRecurrence(phrase, todayIso);
    if (parsed) {
      return {
        recurrence: parsed.rule,
        nextDue: nextOccurrence(parsed.rule, todayIso) ?? todayIso,
        stripped: text.replace(hit[0], '').replace(/\s+/g, ' ').trim(),
      };
    }
  }
  const m = everyRe.exec(text);
  if (m) {
    const parsed = parseRecurrence(m[1], todayIso);
    if (parsed) {
      return {
        recurrence: parsed.rule,
        nextDue: nextOccurrence(parsed.rule, todayIso) ?? todayIso,
        ...(parsed.dueTime ? { dueTime: parsed.dueTime } : {}),
        stripped: text.replace(m[0], '').replace(/\s+/g, ' ').trim(),
      };
    }
  }
  const freqWord = /\b(daily|weekly|monthly|yearly)\b/i.exec(text);
  if (freqWord) {
    const map: Record<string, string> = {
      daily: 'every day',
      weekly: 'every week',
      monthly: 'every month',
      yearly: 'every year',
    };
    const parsed = parseRecurrence(map[freqWord[1].toLowerCase()], todayIso);
    if (parsed) {
      return {
        recurrence: parsed.rule,
        nextDue: nextOccurrence(parsed.rule, todayIso) ?? todayIso,
        stripped: text.replace(freqWord[0], '').replace(/\s+/g, ' ').trim(),
      };
    }
  }
  return { stripped: text };
}

const DAY_WORDS = 'today|tonight|tomorrow|tmrw?|tmw|\\d{4}-\\d{2}-\\d{2}|(?:next\\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const SHORT_DAYS = '(?:next\\s+)?(?:mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)';
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NTH = '(\\d{1,2})(?:st|nd|rd|th)?';
const LEAD = '\\b(?:(?:due(?:\\s+on)?|on|by|for)\\s+)?';
/** Nothing after it but a time, so "march 5 km" and "sun cream" are not dates. */
const AT_END = '(?=[.!]*\\s*$|\\s+at\\b)';

/** The next time that day of the month comes round, or that very day when they say the year. */
function dayInMonth(day: string, month: string, year: string | undefined, todayIso: string): string | null {
  const m = /^\d/.test(month) ? Number(month) - 1 : MONTH_NAMES.findIndex((name) => name.startsWith(month.toLowerCase().slice(0, 3)));
  const from = Number(year ?? todayIso.slice(0, 4));
  for (let y = from; y <= (year ? from : from + 8); y += 1) {
    const date = new Date(Date.UTC(y, m, Number(day)));
    const iso = date.toISOString().slice(0, 10);
    if (date.getUTCMonth() === m && iso >= todayIso) return iso;
  }
  return null;
}

/** The next time the month has that day in it. */
function nextNth(nth: number, todayIso: string): string | null {
  if (nth < 1 || nth > 31) return null;
  let iso = todayIso;
  while (Number(iso.slice(8)) !== nth) iso = addDaysIso(iso, 1);
  return iso;
}

/** Each way of saying a day, surest first. A short name like "sat" or "sun" counts only where a day would go. */
const DAY_SAID: readonly [RegExp, (m: RegExpExecArray, todayIso: string) => string | null][] = [
  [new RegExp(`${LEAD}(?:the\\s+)?${NTH}\\s+(?:of\\s+)?${MONTH}(?:\\s+(\\d{4}))?\\b`, 'i'), (m, today) => dayInMonth(m[1], m[2], m[3], today)],
  [new RegExp(`${LEAD}${MONTH}\\s+${NTH}(?:,?\\s+(\\d{4}))?${AT_END}`, 'i'), (m, today) => dayInMonth(m[2], m[1], m[3], today)],
  [/\bin\s+(\d{1,2})\s+(day|week)s?\b/i, (m, today) => addDaysIso(today, Number(m[1]) * (m[2].toLowerCase() === 'week' ? 7 : 1))],
  [new RegExp(`${LEAD}(${DAY_WORDS})\\b(?:\\s+(?:morning|afternoon|evening|night)${AT_END})?`, 'i'), (m, today) => resolveRelativeDate(m[1], today)],
  [new RegExp(`\\b(?:due(?:\\s+on)?|on|by|for)\\s+(${SHORT_DAYS})\\b`, 'i'), (m, today) => resolveRelativeDate(m[1], today)],
  [new RegExp(`\\b(${SHORT_DAYS})\\b${AT_END}`, 'i'), (m, today) => resolveRelativeDate(m[1], today)],
  // "Pay rent on the 1st", "dentist on 4/1", "dentist 04/01/2027". Day first, as in the UK.
  [new RegExp(`\\b(?:due(?:\\s+on)?|on|by|for)\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)\\b${AT_END}`, 'i'), (m, today) => nextNth(Number(m[1]), today)],
  [/\b(?:(?:due(?:\s+on)?|on|by|for)\s+)?(\d{1,2})\/(\d{1,2})\/((?:20)?\d{2})\b/i, (m, today) => dayInMonth(m[1], m[2], m[3].length === 2 ? `20${m[3]}` : m[3], today)],
  [new RegExp(`\\b(?:due(?:\\s+on)?|on|by|for)\\s+(\\d{1,2})/(\\d{1,2})${AT_END}`, 'i'), (m, today) => dayInMonth(m[1], m[2], undefined, today)],
];

function extractDueDateToken(text: string, todayIso: string): { dueDate?: string; stripped: string } {
  for (const [said, dayOf] of DAY_SAID) {
    const m = said.exec(text);
    const dueDate = m && dayOf(m, todayIso);
    if (dueDate) return { dueDate, stripped: text.replace(m[0], '').replace(/\s+/g, ' ').trim() };
  }
  return { stripped: text };
}

/** The day `words` open with: "friday" and "the 2nd of jan", but not "see mum on friday". */
function dayFirst(start: string, todayIso: string): string | undefined {
  const words = start.replace(/^the\s+(?=\d)/i, 'on the ');
  for (const [said, dayOf] of DAY_SAID) {
    const m = said.exec(words);
    const day = m?.index === 0 && dayOf(m, todayIso);
    if (day) return day;
  }
  return undefined;
}

/** The day said in `words`, where a weekday counts from today: "from wednesday" said on a Wednesday is today. */
function dayNear(words: string, todayIso: string, way: 1 | -1): string | undefined {
  const m = new RegExp(`\\b(today|tonight|yesterday|tomorrow|\\d{4}-\\d{2}-\\d{2}|${DAY})\\b`, 'i').exec(words);
  if (!m) return undefined;
  const weekday = weekdayIn(m[1]);
  if (weekday < 0 || /^to/i.test(m[1])) return resolveRelativeDate(m[1], todayIso) ?? undefined;
  return addDaysIso(todayIso, way * ((way * (weekday - dayOfWeekFromIso(todayIso)) + 7) % 7));
}

/** The day in `words` that has already come, for something they did: "yesterday", "on monday", "on 21 december". */
function dayGone(words: string, todayIso: string): string | undefined {
  const near = new RegExp(`\\b(?:yesterday|today)\\b|\\b(?:on|last)\\s+(?:${DAY}|\\d{4}-\\d{2}-\\d{2})\\b|\\b${DAY}(?:\\s+(?:morning|afternoon|evening|night))?[.!\\s]*$`, 'i').exec(words);
  if (near) return dayNear(near[0], todayIso, -1);
  const year = Number(todayIso.slice(0, 4));
  for (const [said, dayOf] of DAY_SAID.slice(0, 2)) {
    const m = said.exec(words);
    // The same day this year, or last year when that is still to come.
    for (const y of m ? [year, year - 1] : []) {
      const day = dayOf(m!, `${y}-01-01`);
      if (day && day.startsWith(`${y}`) && day <= todayIso) return day;
    }
  }
  return undefined;
}

/** What they said around the Quest's own name, so "friday shop" and "sun cream order" say nothing about a day. */
function withoutName(words: string, quest: Quest): string {
  const name = quest.title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const whole = words.replace(new RegExp(`\\b${name.join('[^\\p{L}\\p{N}]+')}\\b`, 'iu'), ' ');
  if (whole !== words) return whole;
  return name.filter((w) => new RegExp(`^${DAY}$`, 'i').test(w)).reduce((left, w) => left.replace(new RegExp(`\\b${w}\\b`, 'i'), ' '), words);
}

/** What they ask for, without the reason they give: "missed gym, had to work today" is "missed gym". */
const withoutReason = (said: string) => said.replace(/,\s*(?=(?:at\s+|half\s+)?\d{1,2}(?:[:.]\d{2})?\s*(?:[ap]m\b|[.!]*$))/gi, ' ').split(/[,;]|\.\s|\b(?:because|cos|cause|coz|since|as i|so i|but|need to|needed to|had to|have to|got to)\b/i)[0].trim();

/** "Friday to sunday", "fri and sat": days one Quest lasts, so they stay in its name and it is due on the first. */
const SEVERAL_DAYS = new RegExp(`\\b(${DAY})(?:(?:\\s*(?:-|–|to)\\s*|${BETWEEN})${DAY})+\\b`, 'i');

const NEW_DAYS = new RegExp(`^(?:change|switch|move|set|make)\\b.*\\bto\\s+(?:every\\s+)?(?:${DAY}|${DAY_NAME}s)(?:${BETWEEN}(?:${DAY}|${DAY_NAME}s))+[.!\\s]*$`, 'i');

/** "27 dec to 3 jan", "5-7 jan": the same, with dates. */
const TWO_DATES = new RegExp(`\\b${NTH}(?:\\s+(?:of\\s+)?${MONTH})?\\s*(?:-|–|to|until|till)\\s*${NTH}\\s+(?:of\\s+)?${MONTH}\\b`, 'i');

/** "Remind me in 20 mins to check the oven", as the day and time that will be. */
function fromNow(clause: string, now: Date): string {
  if (!/^remind me\b/i.test(clause)) return clause;
  const said = /\s*\bin\s+(half\s+an|an?|one|\d{1,3})\s+(hour|hr|min(?:ute)?)s?\b/i.exec(clause);
  if (!said) return clause;
  const count = /^half/i.test(said[1]) ? 0.5 : Number(said[1]) || 1;
  const at = new Date(now.getTime() + count * (/^h/i.test(said[2]) ? 60 : 1) * 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  // Straight after "remind me", where a day is when to remind them, whatever other day they mention.
  return clause.replace(said[0], '').replace(/^remind me\b/i, `remind me on ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} at ${two(at.getHours())}:${two(at.getMinutes())}`);
}

/** "Remind me tomorrow to book a table for friday": the day after "remind me" is the day to be reminded. */
function readRemind(clause: string, todayIso: string): ReturnType<typeof parseQuestFields> | Cannot | null {
  const m = /^remind me (.+?) to (.+)$/i.exec(clause);
  if (!m || !WHEN.test(m[1])) return null;
  const when = parseQuestFields(m[1], todayIso);
  // "At 9" could be morning or evening, so ask rather than lose it.
  if (!when.dueTime && ODD_TIME.test(m[1])) return WHAT_TIME;
  if (!when.dueDate && !when.recurrence) return { ...parseQuestFields(m[2], todayIso), ...(when.dueTime ? { dueTime: when.dueTime } : {}) };
  const timed = !when.dueTime && /\bat\s+\d/i.test(m[2]) ? extractTimeToken(m[2]) : { stripped: m[2] };
  return { ...when, title: titleCaseFirst(timed.stripped), ...(timed.dueTime ? { dueTime: timed.dueTime } : {}) };
}

function parseQuestFields(
  rawText: string,
  todayIso: string,
  /** Only the day and time: notes and "p1" stay in the words. */
  onlyWhen = false,
): {
  title: string;
  priority?: 1 | 2 | 3 | 4;
  dueTime?: string;
  dueDate?: string;
  recurrence?: Recurrence;
  nextDue?: string;
  notes?: string;
} {
  const noteStep: ReturnType<typeof extractNoteToken> = onlyWhen ? { stripped: rawText } : extractNoteToken(rawText);
  const parts = plainParts(noteStep.stripped);
  const timed = parts === null ? noteStep.stripped : plainTimes(parts);
  const priStep: ReturnType<typeof extractPriorityToken> = onlyWhen ? { stripped: timed } : extractPriorityToken(timed);
  // "Every night until friday": with no way to hold it all, every word stays and none of it becomes a day or time.
  if (parts === null) return { title: titleCaseFirst(priStep.stripped), ...(priStep.priority ? { priority: priStep.priority } : {}), ...(noteStep.notes ? { notes: noteStep.notes } : {}) };
  const recStep = extractRecurrenceToken(priStep.stripped, todayIso);
  const timeStep = extractTimeToken(recStep.stripped);
  const several = recStep.recurrence ? null : SEVERAL_DAYS.exec(timeStep.stripped);
  const dates = recStep.recurrence ? null : TWO_DATES.exec(timeStep.stripped);
  const dateStep = several ? { dueDate: resolveRelativeDate(WEEK[weekdayIn(several[1])], todayIso) ?? undefined, stripped: timeStep.stripped } : dates ? { dueDate: dayInMonth(dates[1], dates[2] ?? dates[4], undefined, todayIso) ?? undefined, stripped: timeStep.stripped } : extractDueDateToken(timeStep.stripped, todayIso);
  // "Until friday", "not sunday", "starting 5 jan": the day belongs to those words, so they stay in its name together.
  const bound = /\b(until|till?|except|not|from|starting|beginning)(?:\s+on)?$/i.exec(dateStep.stripped)?.[1].toLowerCase();
  if (bound) {
    dateStep.stripped = timeStep.stripped;
    const starts = /^(?:from|starting|beginning)$/.test(bound);
    if (/^(?:except|not)$/.test(bound) || (recStep.recurrence && !starts)) dateStep.dueDate = undefined;
    if (recStep.recurrence && starts && dateStep.dueDate) dateStep.dueDate = nextOccurrence(recStep.recurrence, dateStep.dueDate) ?? dateStep.dueDate;
  }
  // "Before friday" is not "on friday", so those words stay in its name.
  if (/\bbefore$/i.test(dateStep.stripped)) dateStep.stripped = timeStep.stripped;
  const title = titleCaseFirst(
    dateStep.stripped
      .replace(/^["']|["']$/g, '')
      .replace(/\s+(?=[,.!])/g, '')
      .replace(/\s+(?:at|on|due|by)$|[,.]+$/gi, '')
      .trim(),
  );
  return {
    title,
    ...(priStep.priority ? { priority: priStep.priority } : {}),
    ...(timeStep.dueTime ?? recStep.dueTime ? { dueTime: timeStep.dueTime ?? recStep.dueTime } : {}),
    ...(dateStep.dueDate && !recStep.recurrence ? { dueDate: dateStep.dueDate } : {}),
    ...(recStep.recurrence
      ? { recurrence: recStep.recurrence, nextDue: dateStep.dueDate ?? recStep.nextDue ?? todayIso }
      : {}),
    ...(noteStep.notes ? { notes: noteStep.notes } : {}),
  };
}

export type QuestSaidFields = Pick<ReturnType<typeof parseQuestFields>, 'title' | 'dueTime' | 'dueDate' | 'recurrence' | 'nextDue'>;

const CLOCK = '(?:\\d{1,2}(?::\\d{2})?\\s*[ap]m|\\d{1,2}:\\d{2}|noon|midnight)\\b';
/** "9am to 5pm", "after 9pm", "8am and 8pm": more than one time, or one that is not when to do it. */
const NOT_ONE_TIME = new RegExp(`(?:\\b(?:and|or|after|before|until|till?|to|from|between|past)\\s+|[-–&]\\s*)${CLOCK}|\\b${CLOCK}\\s*(?:and|or|&)\\s+(?:at|in)\\b|\\b(?:twice|(?:two|three|four|[2-9])\\s+times)\\s+(?:a|every|each|per)\\s+day\\b`, 'i');

/** What typed words say about when, for a form where they only named a Quest. Null when they say nothing about it, or more than one Quest can hold. */
export function readQuestSaid(text: string, todayIso: string): QuestSaidFields | null {
  const { title, dueTime, dueDate, recurrence, nextDue } = parseQuestFields(text.trim(), todayIso, true);
  if (NOT_ONE_TIME.test(text) || new RegExp(`\\b${CLOCK}`, 'i').test(title)) return null;
  return title && (dueTime || dueDate || recurrence) ? { title, dueTime, dueDate, recurrence, nextDue } : null;
}

const MEASURE_ALIASES: Record<string, MeasureId> = {
  rest: 'rest',
  sleep: 'rest',
  move: 'move',
  movement: 'move',
  exercise: 'move',
  nourish: 'nourish',
  food: 'nourish',
  care: 'care',
  clarity: 'clarity',
  focus: 'clarity',
  energy: 'energy',
  health: 'health',
  mindset: 'health',
  mood: 'health',
  connection: 'connection',
  social: 'connection',
};

function titleCaseFirst(raw: string): string {
  const s = raw.trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** "New enemy: Doubt", "add enemy ghost": a stock creature by name or kind, else a custom one. */
export function parseNewEnemyLine(clause: string): SheetOperation | null {
  const m = /^(?:new|add|create)\s+enemy\b(.*)$/i.exec(clause.trim());
  const raw = m?.[1].replace(/^[\s:\-\u2013\u2014]+/, '').trim().replace(/^["']|["']$/g, '').trim();
  if (!raw) return null;
  const key = raw.toLowerCase().replace(/[\s_]+/g, '-');
  const core = CORE_BESTIARY.find((e) => e.name.toLowerCase() === raw.toLowerCase() || e.creatureKey === key);
  return core ? newEnemyOperation({ creatureKey: core.creatureKey, name: core.name }) : newEnemyOperation({ name: titleCaseFirst(raw) });
}

/** "Did the laundry", "I've done the laundry", "laundry done". Not "didn't", "nearly done", "get it done" or a question. */
function saysDone(clause: string): boolean {
  if (/\?\s*$|^(?:did|have) (?:i|you|we)\b|^(?:has|is|was)\b/i.test(clause)) return false;
  if (/\b(?:not|never|none|no(?! (?:problem|worries|longer)\b|,)|wish|wished|if only|(?:did|do|does|have|has|had|is|was|could|ca|wo)n['’]?t|nearly|almost|half|gets?|getting|hop(?:e|es|ed|ing)|done with|need|want|must|should|will|be|until|once|when|if|before)\b/i.test(clause)) return false;
  return /^(?:(?:i|we|i['’]?ve|we['’]?ve|have|just|finally|already)\s+)*(?:done|did|finished|completed?)\b/i.test(clause) || /\b(?:done|finished|completed)(?:\s+(?:today|yesterday|on\s+\w+day))?[.!\s]*$/i.test(clause);
}

/** A plain request that is left alone, and why. */
interface Cannot {
  cannot: string;
}
const WHAT_TIME: Cannot = { cannot: 'I’m not sure what time you mean, so I haven’t changed anything. Try “3pm” or “15:00”.' };
/** Words about a time that are still there once a readable one has been taken out. */
const ODD_TIME = /\bat\s+\d|\bhalf\b|\bquarter\b|o['’]?clock\b|\b\d{1,2}[.:]\d{2}\b/i;

/** "Did the gym, laundry and bins": every one of them, but only when each is a Quest's whole name. */
function severalDone(clause: string, quests: readonly Quest[]): Quest[] | null {
  const names = clause
    .replace(/^(?:(?:i|we|i['’]?ve|we['’]?ve|have|just|finally|already)\s+)*(?:done|did|finished|completed?)\b/i, '')
    .replace(/(?:\s+(?:are|both|all))*(?:\s+(?:done|finished|completed))?(?:\s+(?:today|yesterday|on\s+\w+))?[.!\s]*$/i, '')
    .split(/\s*(?:,|&|\band\b)\s*/i)
    .map((name) => normalizePhrase(name.replace(/^\s*(?:the|my)\s+/i, '')))
    .filter(Boolean);
  const found = names.map((name) => quests.find((q) => normalizePhrase(q.title) === name && !finishedOnce(q)));
  return names.length > 1 && found.every((q) => q) ? [...new Set(found as Quest[])] : null;
}

export class LocalDeterministicTriageAdapter implements AIAdapter {
  readonly id = 'local-deterministic';
  readonly label = 'Local Smart Triage';

  constructor(
    private readonly getTodayIso: () => string = () => localDay(new Date()),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async proposeSheetOperations(
    input: string,
    sheet: SheetV2,
  ): Promise<AIProposal> {
    return this.propose(input, sheet, false);
  }

  /**
   * CS-169: Inbox triage the player confirms with Apply. Adds roster lines ("New enemy: x") to the
   * sheet commands. Auto-triage and chat stay on proposeSheetOperations, so no row is ever created
   * without that click.
   */
  async proposeInboxOperations(input: string, sheet: SheetV2): Promise<AIProposal> {
    return this.propose(input, sheet, true);
  }

  private propose(input: string, sheet: SheetV2, withRoster: boolean): AIProposal {
    const urgent = helpFirst(input);
    if (urgent) return { summary: 'Kept as you wrote it.', operations: [], reply: urgent };
    const todayIso = this.getTodayIso();
    const clauses = input
      .split(/\n+|;\s*/)
      .map((c) => fromNow(c.trim(), this.now()))
      .filter(Boolean);

    const operations: SheetOperation[] = [];
    const summaries: string[] = [];
    const cannot: string[] = [];

    for (const clause of clauses) {
      const read = (withRoster ? parseNewEnemyLine(clause) : null) ?? this.parseClause(clause, sheet, todayIso);
      if (read && 'cannot' in read) cannot.push(read.cannot);
      else if (read) {
        const steps = keepPrivate([read].flat(), sheet);
        operations.push(...steps);
        summaries.push(...steps.map((step) => describeSheetOperation(step, sheet, todayIso)));
      }
    }

    if (operations.length === 0) {
      return {
        summary: 'No automatic sheet diff matched; kept in Inbox for review.',
        operations: [],
        ...(cannot.length && !soundsHeavy(input) ? { cannot: cannot.join(' ') } : {}),
        reply:
soundsHeavy(input) ? REAL_PEOPLE : cannot.length ? cannot.join(' ') : 'I’ve no AI, so I only understand sheet updates, like "add quest fix roof tomorrow at 09:00", "did laundry" or "rest 80, mindset 75".',
      };
    }

    const joined = summaries.join('; ');
    return {
      summary: joined,
      operations,
      ...(cannot.length && !soundsHeavy(input) ? { cannot: cannot.join(' ') } : {}),
      reply: `Prepared ${operations.length} update${operations.length > 1 ? 's' : ''}: ${joined}.`,
    };
  }

  private parseClause(
    clause: string,
    sheet: SheetV2,
    todayIso: string,
  ): SheetOperation | SheetOperation[] | Cannot | null {
    // 1. Main quest updates
    const mqNextMatch = /^(?:set|update|change)?\s*main\s+quest\s+next\s+step(?:\s+to|\s*[:=-])\s*(.+)$/i.exec(clause);
    if (mqNextMatch) {
      const nextStep = mqNextMatch[1].trim().replace(/^["']|["']$/g, '');
      if (nextStep) return { type: 'updateMainQuest', patch: { nextStep } };
    }
    const mqTitleMatch = /^(?:set|update|change)\s+main\s+quest(?:\s+to|\s*[:=-])\s*(.+)$/i.exec(clause);
    if (mqTitleMatch) {
      const title = mqTitleMatch[1].trim().replace(/^["']|["']$/g, '');
      if (title) return { type: 'updateMainQuest', patch: { title } };
    }

    // 2. Add quest: "add daily 08:15 vitamins" / "add [p1] [main|side|regular] quest <title> ..."
    const addDailyMatch =
      /^(?:add|new|create)\s+(daily|regular)\s+(?:quest[:\s-]+)?(.+)$/i.exec(clause);
    if (addDailyMatch) {
      const parsed = parseQuestFields(addDailyMatch[2], todayIso);
      if (!parsed.title) return null;
      const quest: NewQuestInput = {
        kind: 'regular',
        title: parsed.title,
        ...(parsed.priority ? { priority: parsed.priority } : {}),
        ...(parsed.dueTime ? { dueTime: parsed.dueTime } : {}),
        ...(parsed.dueDate ? { dueDate: parsed.dueDate } : {}),
        ...(parsed.recurrence ? { recurrence: parsed.recurrence, nextDue: parsed.nextDue } : {}),
        ...(parsed.notes ? { notes: parsed.notes } : {}),
      };
      return { type: 'addQuest', quest };
    }

    const addMatch =
      /^(?:(?:add|new|create|make)\s+(?:(p[1-4])\s+)?(?:(main|side|regular)\s+)?(?:quest|task|todo)|(?:remind\s+me\s+to|todo:|task:))[:\s-]+(.+)$/i.exec(
        clause,
      );
    const remind = readRemind(clause, todayIso);
    if (remind && 'cannot' in remind) return remind;
    if (addMatch || remind) {
      const leadingPri = addMatch?.[1] ? (Number(addMatch[1][1]) as 1 | 2 | 3 | 4) : undefined;
      const kind = (addMatch?.[2]?.toLowerCase() as QuestKind | undefined) ?? 'side';
      const parsed = remind ?? parseQuestFields(addMatch![3], todayIso);
      if (!parsed.title) return null;
      // CS-172: with no day given it goes under Now, or it would show nowhere.
      const priority = parsed.priority ?? leadingPri ?? (kind === 'side' && !parsed.dueDate && !parsed.recurrence ? 1 : undefined);
      const quest: NewQuestInput = {
        kind,
        title: parsed.title,
        ...(priority ? { priority } : {}),
        ...(parsed.dueTime ? { dueTime: parsed.dueTime } : {}),
        ...(parsed.dueDate ? { dueDate: parsed.dueDate } : {}),
        ...(parsed.recurrence ? { recurrence: recOr(parsed.recurrence), nextDue: parsed.nextDue } : {}),
        ...(parsed.notes ? { notes: parsed.notes } : {}),
      };
      return { type: 'addQuest', quest };
    }

    // 3. Delete quest: "delete quest Buy chalk" / "remove Buy chalk"
    const deleteMatch = /^(?:delete|remove|drop|cancel)\s+(?:quest\s+)?(.+)$/i.exec(clause);
    if (deleteMatch) {
      const targetText = deleteMatch[1].trim().replace(/^["']|["']$/g, '');
      const quest = findMatchingQuest(targetText, sheet.quests);
      if (quest) return { type: 'removeQuest', questId: quest.id };
    }

    // 4. Rename quest or add/set note on a quest
    const renameMatch = /^rename\s+(?:quest\s+)?(.+?)\s+(?:to|->)\s+(.+)$/i.exec(clause);
    if (renameMatch) {
      const quest = findMatchingQuest(renameMatch[1], sheet.quests);
      const nextTitle = renameMatch[2].trim().replace(/^["']|["']$/g, '');
      if (quest && nextTitle) {
        return { type: 'updateQuest', questId: quest.id, patch: { title: titleCaseFirst(nextTitle) } };
      }
    }

    const questNoteMatch =
      /^(?:(?:add|set|update)\s+)?notes?\s+(?:to|on|for)\s+(.+?)\s*[:=-]\s*(.+)$/i.exec(clause);
    if (questNoteMatch) {
      const quest = findMatchingQuest(questNoteMatch[1], sheet.quests);
      const notes = questNoteMatch[2].trim();
      if (quest && notes) {
        return { type: 'updateQuest', questId: quest.id, patch: { notes } };
      }
    }

    // 5. Pin / unpin quest, skill, or enemy
    const pinMatch = /^(?:un)?pin\s+(?:(quest|skill|enemy)\s+)?(.+)$/i.exec(clause);
    if (pinMatch) {
      const hint = pinMatch[1]?.toLowerCase();
      const target = pinMatch[2];
      if (!hint || hint === 'quest') {
        const q = findMatchingQuest(target, sheet.quests);
        if (q) return { type: 'togglePin', targetKind: 'quest', id: q.id };
      }
      if (!hint || hint === 'skill') {
        const s = findMatchingSkill(target, sheet.skills);
        if (s) return { type: 'togglePin', targetKind: 'skill', id: s.id };
      }
      if (!hint || hint === 'enemy') {
        const e = findMatchingEnemy(target, sheet.enemies);
        if (e) return { type: 'togglePin', targetKind: 'enemy', id: e.id };
      }
    }

    // 6. Skip or Shift quest occurrence
    const asked = withoutReason(clause);
    const noted = !!extractNoteToken(clause).notes;
    // "Change gym to tue, thu" gives it new days. It moves nothing.
    const newDays = NEW_DAYS.test(clause) && questDueField(findMatchingQuest(clause, sheet.quests) ?? ({ kind: 'side' } as Quest)) !== 'dueDate';
    const isMove = /\b(?:move|moved|shift|reschedule|postpone|delay|put off|push|put .+ back)\b/i.test(asked) || (/^(?:change|switch)\b/i.test(asked) && !extractRecurrenceToken(asked, todayIso).recurrence);
    const isSkip = /\bskip(?:ped|ping)?\b/i.test(asked);
    const isMissed = /\bmissed\b/i.test(asked);
    if (!noted && !newDays && (isMove || isSkip || isMissed)) {
      // "Move gym to friday and run to saturday": two moves, so both are offered or neither is.
      const each = isMove ? clause.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i) : [];
      const more = each.slice(1).filter((part) => [...part.matchAll(/\bto\s+/gi)].some((m) => dayFirst(part.slice(m.index + m[0].length), todayIso)));
      if (more.length && [...each[0].matchAll(/\bto\s+/gi)].some((m) => dayFirst(each[0].slice(m.index + m[0].length), todayIso))) {
        const all = [each[0], ...more.map((part) => `move ${part}`)].map((part) => this.parseClause(part, sheet, todayIso));
        const not = all.find((op): op is Cannot => !!op && 'cannot' in op);
        return not ?? (all.every((op) => op) ? all.flatMap((op) => (op && !('cannot' in op) ? op : [])) : null);
      }

      const quest = findMatchingQuest(asked, sheet.quests) ?? findMatchingQuest(clause, sheet.quests);
      if (quest) {
        const oneOff = questDueField(quest) === 'dueDate';
        const isOn = quest.nextDue ?? quest.dueDate ?? openDates(quest, todayIso, 14)[0] ?? todayIso;
        /** Moved from the day it is on now, unless they name another. Nothing when it is not on that day. */
        const from = (words: string): string | undefined => {
          const named = oneOff ? undefined : dayNear(words, todayIso, 1) ?? extractDueDateToken(words, todayIso).dueDate;
          // A habit with no days set can be done, or skipped, on any.
          return !named || questDueField(quest) === 'none' || openDates(quest, todayIso, 366).includes(named) ? (named ?? isOn) : undefined;
        };
        const words = withoutName(isMove ? asked : clause, quest);
        // "Change dentist from thursday 11am to friday 3pm": the time that counts is the one after the last "to".
        const lastTo = Math.max(0, ...[...words.matchAll(/\bto\s/gi)].map((m) => m.index));
        const { dueTime, stripped: end } = extractTimeToken(words.slice(lastTo));
        const untimed = `${lastTo ? `${extractTimeToken(words.slice(0, lastTo)).stripped} ` : ''}${end}`;
        /** Whether that weekday is one of its usual days. */
        const on = (day: string): boolean => {
          const weekday = dayOfWeekFromIso(day);
          return quest.recurrence ? openDates({ ...quest, dateOverrides: undefined }, todayIso, 366).some((d) => dayOfWeekFromIso(d) === weekday) : !!quest.daysOfWeek?.includes(weekday);
        };
        const justOne = (day: string): Cannot => {
          const name = `${WEEK[dayOfWeekFromIso(day)]}`;
          const Day = titleCaseFirst(name);
          return { cannot: `${quest.title} is already on ${Day}s, so I can’t change the time for just one. You can move the day, or change the time for every ${Day}.` };
        };
        const later = /\b(?:push|put|postpone|delay)\b.*?\b(?:back|by)\s+(?:by\s+)?(an?|one|two|\d{1,2})\s+(day|week)s?\b/i.exec(untimed);
        if (later) {
          const days = (/^two$/i.test(later[1]) ? 2 : Number(later[1]) || 1) * (/^w/i.test(later[2]) ? 7 : 1);
          return { type: 'shiftQuestOccurrence', questId: quest.id, fromDateIso: isOn, toDateIso: addDaysIso(isOn < todayIso ? todayIso : isOn, days) };
        }
        // "Move the talk to mum to friday": the last "to" with a day right after it is where it goes. A reason never is.
        const goes = [...untimed.matchAll(isMove ? /\b(?:going|to|for|until|instead\s+on)\s+/gi : /\b(?:going|instead\s+on)\s+/gi)].reverse();
        for (const { index, 0: lead } of goes) {
          const toDateIso = dayFirst(untimed.slice(index + lead.length).split(',')[0], todayIso);
          if (!toDateIso) continue;
          const fromDateIso = from(untimed.slice(0, index));
          if (!fromDateIso) {
            const named = dayNear(untimed.slice(0, index), todayIso, 1) ?? extractDueDateToken(untimed.slice(0, index), todayIso).dueDate;
            return named ? { cannot: `${quest.title} isn’t on ${dayName(named)}, so I haven’t moved it.` } : null;
          }
          if (!dueTime && ODD_TIME.test(untimed.slice(index))) return WHAT_TIME;
          const shift: SheetOperation = { type: 'shiftQuestOccurrence', questId: quest.id, fromDateIso, toDateIso };
          const weekday = dayOfWeekFromIso(toDateIso);
          if (!dueTime || dueTime === dueTimeForDate(quest, toDateIso)) return shift;
          if (oneOff) return { type: 'updateQuest', questId: quest.id, patch: { dueDate: toDateIso, dueTime } };
          // A time for one day of a repeat can only be kept on a weekday that is not its own. Otherwise it would change them all.
          return on(toDateIso) ? justOne(toDateIso) : [shift, { type: 'updateQuest', questId: quest.id, patch: { dueTimeByWeekday: { ...quest.dueTimeByWeekday, [weekday]: dueTime } } }];
        }
        if (isMove && dueTime && /\bto\s*$/i.test(untimed) && !oneOff) {
          const named = dayNear(untimed, todayIso, 1);
          if (named) return on(named) ? justOne(named) : { cannot: `${quest.title} isn’t on ${dayName(named)}, so I haven’t changed it.` };
        }
        if (isMove && dueTime && /\bto\s*$/i.test(untimed)) return { type: 'updateQuest', questId: quest.id, patch: { dueTime } };
        if (isSkip || /\bto\s+skip\b/i.test(asked)) {
          // A one-off has no next time, so there is nothing to skip to.
          const fromDateIso = from(withoutName(asked, quest));
          return oneOff || !fromDateIso ? null : { type: 'shiftQuestOccurrence', questId: quest.id, fromDateIso, toDateIso: 'skip' };
        }
        if (isMissed) {
          return { type: 'setQuestOutcome', questId: quest.id, outcome: 'missed', dateIso: dayGone(withoutName(asked.split(/\bto\b/i)[0], quest), todayIso) ?? todayIso };
        }
      }
    }

    // 7. Edit quest attributes or skill motto
    if (newDays || /^(?:edit|update|change|set|make)\b/i.test(clause)) {
      const mottoMatch = /\bmotto\s*[:=-]\s*(.+)$/i.exec(clause);
      if (mottoMatch) {
        const skill = findMatchingSkill(clause.slice(0, mottoMatch.index), sheet.skills) ?? findMatchingSkill(clause, sheet.skills);
        if (skill) {
          return { type: 'updateSkillInfo', skillId: skill.id, patch: { motto: mottoMatch[1].trim() } };
        }
      }
      const quest = findMatchingQuest(clause, sheet.quests);
      if (quest) {
        const repeats = questDueField(quest) !== 'dueDate';
        // For something that repeats, "to tue thu" is its new days, and one new date is a move, not a due date.
        // Their note is kept in their own words.
        const { notes, stripped } = extractNoteToken(clause);
        const parsed = { ...parseQuestFields(repeats ? stripped.replace(SEVERAL_DAYS, 'every $&').replace(/\bevery every\b/i, 'every') : stripped, todayIso), notes };
        const patch: Partial<Omit<Quest, 'id'>> = {};
        if (parsed.priority) patch.priority = parsed.priority;
        if (parsed.dueTime) patch.dueTime = parsed.dueTime;
        if (parsed.dueDate && !repeats) patch.dueDate = parsed.dueDate;
        if (parsed.recurrence) {
          patch.recurrence = parsed.recurrence;
          patch.nextDue = parsed.nextDue;
        }
        if (parsed.notes !== undefined) patch.notes = parsed.notes;
        if (Object.keys(patch).length > 0) {
          return { type: 'updateQuest', questId: quest.id, patch };
        }
      }
    }

    // 8. Complete / Uncomplete quest
    if (/^(?:uncheck|reopen|undo)\b/i.test(clause) || /\bnot\s+done\b/i.test(clause)) {
      const quest = findMatchingQuest(clause, sheet.quests, true);
      if (quest?.completedDates.includes(todayIso)) {
        return { type: 'setQuestDone', questId: quest.id, done: false, dateIso: todayIso };
      }
    }
    if (saysDone(clause)) {
      const many = severalDone(clause, sheet.quests);
      if (many) {
        const dateIso = dayGone(many.reduce(withoutName, clause), todayIso) ?? todayIso;
        return many.filter((q) => !q.completedDates.includes(dateIso)).map((q) => ({ type: 'setQuestDone', questId: q.id, done: true, dateIso }));
      }
      const quest = findMatchingQuest(clause, sheet.quests);
      if (quest) {
        const dateIso = dayGone(withoutName(clause, quest), todayIso) ?? todayIso;
        if (quest.completedDates.includes(dateIso) || finishedOnce(quest)) return null;
        // Never a toggle: said twice, or ticked before they tap this, it stays done.
        return { type: 'setQuestDone', questId: quest.id, done: true, dateIso };
      }
    }

    // 9. Skill mastery updates: "knight mastery 75%", "raise paladin by 5", "set monk to 60"
    const skillDeltaMatch = /\b(raise|increase|boost|train|lower|decrease|drop)\b.+?\b(\d{1,3})\b/i.exec(clause);
    if (skillDeltaMatch) {
      const skill = findMatchingSkill(clause, sheet.skills);
      if (skill) {
        const delta = Number(skillDeltaMatch[2]);
        const sign = /^(lower|decrease|drop)$/i.test(skillDeltaMatch[1]) ? -1 : 1;
        return {
          type: 'adjustSkillMastery',
          skillId: skill.id,
          mastery: Math.max(0, Math.min(100, skill.mastery + sign * delta)),
        };
      }
    }
    const skillSetMatch =
      /(?:mastery|\bto\b|\bis\b|[:=])\s*(\d{1,3})\s*%?/i.exec(clause);
    if (skillSetMatch && /\bmastery\b|\bskill\b|%/i.test(clause)) {
      const skill = findMatchingSkill(clause, sheet.skills);
      if (skill) {
        return {
          type: 'adjustSkillMastery',
          skillId: skill.id,
          mastery: Math.max(0, Math.min(100, Number(skillSetMatch[1]))),
        };
      }
    }

    // 10. Enemy damage / heal / set HP
    const enemySetMatch = /\b(?:hp|health)\s*(?:to|is|=|:)?\s*(\d{1,3})\b/i.exec(clause);
    if (enemySetMatch) {
      const enemy = findMatchingEnemy(clause, sheet.enemies);
      if (enemy) {
        const targetHp = Math.max(0, Math.min(100, Number(enemySetMatch[1])));
        return { type: 'hitEnemy', enemyId: enemy.id, deltaHp: targetHp - enemy.hp };
      }
    }
    const hitOrHealMatch = /\b(hit|strike|damage|attack|heal|mend)\b(?:\s+.+?)?(?:\s+(?:for|by)\s+)?(-?\d+)?\b/i.exec(clause);
    if (hitOrHealMatch && /\b(hit|strike|damage|attack|heal|mend)\b/i.test(clause)) {
      const enemy = findMatchingEnemy(clause, sheet.enemies);
      if (enemy) {
        const verb = hitOrHealMatch[1].toLowerCase();
        const trailingNum = /(-?\d+)\s*%?\s*$/i.exec(clause) ?? /(-?\d+)/.exec(clause.slice(hitOrHealMatch.index));
        const rawNum = trailingNum ? Number(trailingNum[1]) : 10;
        const isHeal = verb === 'heal' || verb === 'mend';
        const deltaHp = isHeal ? Math.abs(rawNum) : rawNum > 0 ? -rawNum : rawNum;
        return { type: 'hitEnemy', enemyId: enemy.id, deltaHp };
      }
    }

    // 11. Check-in measure updates: "rest 80, energy 65" or "mindset is 70%, sleep 85 note: solid day"
    const noteInCheckin = extractNoteToken(clause);
    const patch: Partial<Record<MeasureId, number>> = {};
    for (const [alias, measureId] of Object.entries(MEASURE_ALIASES)) {
      const re = new RegExp(`\\b${alias}\\s*(?:is|at|[:=])?\\s*(\\d{1,3}(?:\\.\\d+)?)(?:\\s*%|\\s*(?:/|out of)\\s*(\\d{1,3}))?(?!\\w|\\s*/\\s*\\d)`, 'i');
      const m = re.exec(noteInCheckin.stripped);
      if (m) {
        // "3/10" is 30 out of 100. "30/7" is no score.
        const [score, outOf] = [Number(m[1]), Number(m[2] ?? 100)];
        if (m[2] && score > outOf || !outOf) continue;
        patch[measureId] = Math.max(0, Math.min(100, Math.round((score / outOf) * 100)));
      }
    }
    if (Object.keys(patch).length > 0) {
      return {
        type: 'checkIn',
        only: true,
        patch,
        ...(noteInCheckin.notes ? { note: noteInCheckin.notes } : {}),
        dateIso: todayIso,
      };
    }

    return null;
  }
}

function recOr(r: Recurrence): Recurrence {
  return r;
}

/** Give it `sheetForAI(sheet)` for any model that is not on this device. */
function buildCompactSheetPrompt(input: string, sheet: SheetV2): string {
  const compactContext = {
    name: sheet.name,
    mainQuest: sheet.mainQuest.title,
    quests: sheet.quests.map((q) => ({
      id: q.id,
      kind: q.kind,
      title: q.title,
      daysOfWeek: q.daysOfWeek,
      dueTime: q.dueTime,
    })),
    skills: sheet.skills.map((s) => ({
      id: s.id,
      className: s.className,
      mastery: s.mastery,
    })),
    enemies: sheet.enemies.map((e) => ({
      id: e.id,
      name: e.name,
      rank: e.rank,
      hp: e.hp,
    })),
  };

  return [
    'Return ONLY valid JSON: { "summary": string, "reply": string, "operations": SheetOperation[] }.',
    'Supported operations: addQuest, shiftQuestOccurrence, toggleQuestDone, togglePin, checkIn, adjustSkillMastery, hitEnemy.',
    'Sheet context:',
    JSON.stringify(compactContext),
    'User message:',
    input,
  ].join('\n');
}

function parseProposalJson(rawText: string): AIProposal {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return toProposal(JSON.parse(cleaned || '{}'));
}

function toProposal(raw: unknown): AIProposal {
  const parsed = (raw ?? {}) as Partial<AIProposal>;
  return {
    summary: parsed.summary ?? 'Proposed updates',
    operations: modelOperations(parsed.operations),
    reply: honestReply(parsed.operations, parsed.reply ?? 'Prepared sheet updates.'),
  };
}

export interface GeminiAdapterOptions {
  apiKey: string;
}

export class ByoGeminiAdapter implements AIAdapter {
  readonly id = 'byo-gemini';
  readonly label = 'Gemini (BYO Key)';

  constructor(private readonly options: GeminiAdapterOptions) {}

  async proposeSheetOperations(input: string, sheet: SheetV2): Promise<AIProposal> {
    const key = this.options.apiKey.trim();
    if (!key) throw new Error('Add your Gemini key first.');
    return toProposal(await askGemini(key, 'You update a Character Sheet. Answer only in JSON.', [{ from: 'me', text: buildCompactSheetPrompt(input, sheetForAI(sheet)) }]));
  }
}

export interface ClaudeAdapterOptions {
  apiKey: string;
  model?: string;
}

export class ByoClaudeAdapter implements AIAdapter {
  readonly id = 'byo-claude';
  readonly label = 'Claude (BYO Key)';
  private readonly model: string;

  constructor(private readonly options: ClaudeAdapterOptions) {
    this.model = options.model ?? 'claude-sonnet-4-5';
  }

  async proposeSheetOperations(
    input: string,
    sheet: SheetV2,
    signal?: AbortSignal,
  ): Promise<AIProposal> {
    if (!this.options.apiKey.trim()) {
      throw new Error('Claude API key is required');
    }

    const prompt = buildCompactSheetPrompt(input, sheetForAI(sheet));
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.options.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      signal,
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Claude request failed (${res.status})`);
    }

    const payload = (await res.json()) as {
      content?: { type?: string; text?: string }[];
    };
    const text = payload.content?.find((c) => c.type === 'text')?.text ?? '{}';
    return parseProposalJson(text);
  }
}

export class LocalAgentBridgeAdapter implements AIAdapter {
  readonly id = 'local-agent-bridge';
  readonly label = 'Local Desktop Agent';

  constructor(private readonly endpoint = 'http://127.0.0.1:43110/cs-agent') {}

  async proposeSheetOperations(
    input: string,
    sheet: SheetV2,
    signal?: AbortSignal,
  ): Promise<AIProposal> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ input, sheet: sheetForEndpoint(sheet, this.endpoint) }),
    });
    if (!res.ok) {
      throw new Error(`Local agent bridge error (${res.status})`);
    }
    const parsed = (await res.json()) as Partial<AIProposal>;
    return {
      summary: parsed.summary ?? 'Local agent proposal',
      operations: modelOperations(parsed.operations),
      reply: honestReply(parsed.operations, parsed.reply ?? 'Done.'),
    };
  }
}

export type LocalLlmEndpointKind = 'ollama' | 'openai-compat';

export interface LocalLlmAdapterOptions {
  kind?: LocalLlmEndpointKind;
  baseUrl?: string;
  model?: string;
}

const DEFAULT_LOCAL_LLM_URLS: Record<LocalLlmEndpointKind, string> = {
  ollama: 'http://127.0.0.1:11434',
  'openai-compat': 'http://127.0.0.1:1234',
};

const DEFAULT_LOCAL_LLM_MODELS: Record<LocalLlmEndpointKind, string> = {
  ollama: 'qwen2.5:7b',
  'openai-compat': 'local-model',
};

function normalizeLocalLoopbackUrl(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:') return undefined;
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return undefined;
    if (u.username || u.password) return undefined;
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.origin}${path === '/' ? '' : path}`;
  } catch {
    return undefined;
  }
}

function resolveLocalLlmOptions(opts?: LocalLlmAdapterOptions): {
  kind: LocalLlmEndpointKind;
  baseUrl: string;
  model: string;
} {
  const kind: LocalLlmEndpointKind = opts?.kind === 'openai-compat' ? 'openai-compat' : 'ollama';
  const baseUrl = normalizeLocalLoopbackUrl(opts?.baseUrl) ?? DEFAULT_LOCAL_LLM_URLS[kind];
  const model = opts?.model?.trim() || DEFAULT_LOCAL_LLM_MODELS[kind];
  return { kind, baseUrl, model };
}

export async function probeLocalLlmClient(
  opts?: LocalLlmAdapterOptions,
): Promise<{ running: boolean; models: string[]; baseUrl: string; kind: LocalLlmEndpointKind; error?: string }> {
  const { kind, baseUrl } = resolveLocalLlmOptions(opts);
  const endpoint = kind === 'openai-compat' ? `${baseUrl}/v1/models` : `${baseUrl}/api/tags`;
  try {
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) {
      return { running: false, models: [], baseUrl, kind, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      models?: { name?: string }[];
      data?: { id?: string }[];
    };
    const models =
      kind === 'openai-compat'
        ? (data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id))
        : (data.models ?? []).map((m) => m.name).filter((name): name is string => Boolean(name));
    return { running: true, models, baseUrl, kind };
  } catch (err) {
    return {
      running: false,
      models: [],
      baseUrl,
      kind,
      error: err instanceof Error ? err.message : 'Not reachable',
    };
  }
}

export class LocalLlmAdapter implements AIAdapter {
  readonly id = 'local-llm';
  readonly label = 'Local LLM';
  private readonly kind: LocalLlmEndpointKind;
  private readonly baseUrl: string;
  private readonly model: string;

  constructor(options: LocalLlmAdapterOptions = {}) {
    const resolved = resolveLocalLlmOptions(options);
    this.kind = resolved.kind;
    this.baseUrl = resolved.baseUrl;
    this.model = resolved.model;
  }

  private async postMessages(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    opts: { json?: boolean; signal?: AbortSignal } = {},
  ): Promise<string> {
    const endpoint =
      this.kind === 'openai-compat'
        ? `${this.baseUrl}/v1/chat/completions`
        : `${this.baseUrl}/api/chat`;
    const body =
      this.kind === 'openai-compat'
        ? { model: this.model, messages, max_tokens: 1024 }
        : {
            model: this.model,
            messages,
            stream: false,
            ...(opts.json ? { format: 'json' } : {}),
            options: { num_ctx: 8192, num_predict: 1024 },
          };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: opts.signal ?? AbortSignal.timeout(120_000),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`${this.kind === 'ollama' ? 'Ollama' : 'Local LLM'} request failed (${res.status})`);
    }
    const data = (await res.json()) as {
      message?: { content?: string };
      choices?: { message?: { content?: string } }[];
    };
    const text =
      this.kind === 'openai-compat'
        ? String(data.choices?.[0]?.message?.content ?? '')
        : String(data.message?.content ?? '');
    if (!text.trim()) {
      throw new Error(`Local LLM (${this.model}) returned an empty reply.`);
    }
    return text;
  }

  async proposeSheetOperations(
    input: string,
    sheet: SheetV2,
    signal?: AbortSignal,
  ): Promise<AIProposal> {
    const prompt = buildCompactSheetPrompt(input, sheet);
    const text = await this.postMessages([{ role: 'user', content: prompt }], { json: true, signal });
    return parseProposalJson(text);
  }

  async chatTurn(
    history: { role: 'user' | 'ai'; text: string }[],
    sheet: SheetV2,
    opts?: { signal?: AbortSignal },
  ): Promise<{ reply: string; operations: SheetOperation[] }> {
    const safeSheet = toSyncPayload(sheet) as SheetV2;
    const system = [
      'You are a concise, grounded assistant for Character Sheet.',
      'When asked to update quests, check-in measures, skills, enemies, or main quest, respond with JSON: { "reply": string, "operations": SheetOperation[] }.',
      'Otherwise respond briefly in plain text.',
      `Sheet context: ${JSON.stringify({
        name: safeSheet.name,
        mainQuest: safeSheet.mainQuest.title,
        quests: safeSheet.quests.map((q) => ({ id: q.id, kind: q.kind, title: q.title, dueTime: q.dueTime })),
        skills: safeSheet.skills.map((s) => ({ id: s.id, className: s.className, mastery: s.mastery })),
        enemies: safeSheet.enemies.map((e) => ({ id: e.id, name: e.name, rank: e.rank, hp: e.hp })),
      })}`,
    ].join('\n');
    const chatMessages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
      { role: 'system', content: system },
      ...history.map((m) => ({
        role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.text,
      })),
    ];
    if (history.length === 0) {
      chatMessages.push({ role: 'user', content: 'Open with one brief, grounded question.' });
    } else if (history[history.length - 1].role === 'ai') {
      chatMessages.push({ role: 'user', content: 'Continue with one brief, grounded question.' });
    }
    const text = await this.postMessages(chatMessages, { signal: opts?.signal });
    try {
      const parsed = parseProposalJson(text);
      if (parsed.reply) {
        return { reply: parsed.reply, operations: parsed.operations };
      }
    } catch {
      // Plain text reply from local model
    }
    return { reply: text.trim(), operations: [] };
  }
}
