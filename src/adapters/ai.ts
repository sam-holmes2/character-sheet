import { AT_RISK_REPLY, REAL_PEOPLE, soundsAtRisk } from '../domain/atRisk';
import { sheetForAI, sheetForEndpoint, toSyncPayload } from '../domain/egress';
import { askGemini } from './gemini';
import { addDaysIso, dayOfWeekFromIso } from '../domain/belts';
import { nextOccurrence, parseRecurrence, type Recurrence } from '../domain/recurrence';
import { newEnemyOperation } from '../domain/actions';
import { CORE_BESTIARY } from '../domain/bestiary';
import {
  type Enemy,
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

export function modelOperations(raw: unknown): SheetOperation[] {
  return Array.isArray(raw) ? (raw as SheetOperation[]).filter((op) => !PLAYER_ONLY_OPS.has(op?.type)) : [];
}

export function describeSheetOperation(op: SheetOperation, sheet: SheetV2): string {
  switch (op.type) {
    case 'addQuest': {
      const timeSuffix = op.quest.dueTime ? ` at ${op.quest.dueTime}` : '';
      return `Add ${op.quest.kind} quest "${op.quest.title}"${timeSuffix}`;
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
      return `Remove "${q?.title ?? op.questId}"`;
    }
    case 'shiftQuestOccurrence': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      const label = q?.title ?? op.questId;
      return op.toDateIso === 'skip'
        ? `Skip "${label}" on ${op.fromDateIso}`
        : `Shift "${label}" from ${op.fromDateIso} to ${op.toDateIso}`;
    }
    case 'toggleQuestDone': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `Mark "${q?.title ?? op.questId}" complete`;
    }
    case 'setQuestDone': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `Mark "${q?.title ?? op.questId}" ${op.done ? 'complete' : 'not done'}`;
    }
    case 'revert':
      return 'Undo a change';
    case 'appendInboxEntry':
      return `Add to Inbox: "${op.text}"`;
    case 'submitInboxOutline':
      return `Submit ${op.nodes.length} Inbox bullets`;
    case 'setQuestOutcome': {
      const q = sheet.quests.find((item) => item.id === op.questId);
      return `Log "${q?.title ?? op.questId}" as ${op.outcome.replace('_', ' ')}`;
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
      if (op.patch.dueDate) changes.push(`due ${op.patch.dueDate}`);
      if (op.patch.dueTime) changes.push(`at ${op.patch.dueTime}`);
      if (op.patch.recurrence?.text) changes.push(op.patch.recurrence.text);
      if (op.patch.notes !== undefined) changes.push('note');
      const suffix = changes.length > 0 ? ` (${changes.join(', ')})` : '';
      return `Update quest "${op.patch.title ?? q?.title ?? op.questId}"${suffix}`;
    }
    case 'checkIn': {
      const pairs = Object.entries(op.patch)
        .filter(([, v]) => typeof v === 'number')
        .map(([k, v]) => `${k} ${v}`);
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
      return `Toggle sensitive on "${list.find((x) => x.id === op.id)?.n ?? op.id}"`;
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
      return `${op.session.finishedAt ? 'Log' : 'Save'} ${op.session.day} workout on ${op.session.date}`;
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
  thursday: 4, thu: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

function normalizePhrase(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function resolveRelativeDate(token: string, todayIso: string): string | null {
  const clean = token.trim().toLowerCase().replace(/^next\s+/, '');
  if (clean === 'today' || clean === 'tonight') return todayIso;
  if (clean === 'tomorrow') return addDaysIso(todayIso, 1);
  if (clean === 'yesterday') return addDaysIso(todayIso, -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;

  const wd = WEEKDAY_MAP[clean];
  if (wd !== undefined) {
    const todayWd = dayOfWeekFromIso(todayIso);
    const delta = (wd - todayWd + 7) % 7 || 7;
    return addDaysIso(todayIso, delta);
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

function findMatchingQuest(text: string, quests: readonly Quest[]): Quest | undefined {
  return findBestMatch(text, quests, (q) => [q.title, q.gcalKeyword]);
}

function findMatchingSkill(text: string, skills: readonly SkillMastery[]): SkillMastery | undefined {
  return findBestMatch(text, skills, (s) => [s.className, s.name, s.id]);
}

function findMatchingEnemy(text: string, enemies: readonly Enemy[]): Enemy | undefined {
  return findBestMatch(text, enemies, (e) => [e.name, e.creatureKey, e.id]);
}

function extractTimeToken(text: string): { dueTime?: string; stripped: string } {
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

function extractRecurrenceToken(
  text: string,
  todayIso: string,
): { recurrence?: Recurrence; nextDue?: string; dueTime?: string; stripped: string } {
  const everyRe =
    /\b(every!?\s+(?:other\s+(?:day|week|month|year)|\d+\s+(?:days?|weeks?|months?|years?)|(?:weekday|workday|weekend|day)|(?:(?:first|1st|second|2nd|third|3rd|fourth|4th|last)\s+)?(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?)(?:\s*(?:,|and)\s*(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?))*|\d{1,2}(?:st|nd|rd|th))(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)\b/i;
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

function extractDueDateToken(text: string, todayIso: string): { dueDate?: string; stripped: string } {
  const re =
    /\b(?:(?:due(?:\s+on)?|on|by|for)\s+)?(today|tonight|tomorrow|\d{4}-\d{2}-\d{2}|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thurs|fri|sat|sun))\b/i;
  const m = re.exec(text);
  if (!m) return { stripped: text };
  const resolved = resolveRelativeDate(m[1], todayIso);
  if (!resolved) return { stripped: text };
  return {
    dueDate: resolved,
    stripped: text.replace(m[0], '').replace(/\s+/g, ' ').trim(),
  };
}

function parseQuestFields(
  rawText: string,
  todayIso: string,
): {
  title: string;
  priority?: 1 | 2 | 3 | 4;
  dueTime?: string;
  dueDate?: string;
  recurrence?: Recurrence;
  nextDue?: string;
  notes?: string;
} {
  const noteStep = extractNoteToken(rawText);
  const priStep = extractPriorityToken(noteStep.stripped);
  const recStep = extractRecurrenceToken(priStep.stripped, todayIso);
  const timeStep = extractTimeToken(recStep.stripped);
  const dateStep = extractDueDateToken(timeStep.stripped, todayIso);
  const title = titleCaseFirst(
    dateStep.stripped
      .replace(/^["']|["']$/g, '')
      .replace(/\s+(?:at|on|due|by)$/i, '')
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

export class LocalDeterministicTriageAdapter implements AIAdapter {
  readonly id = 'local-deterministic';
  readonly label = 'Local Smart Triage';

  constructor(private readonly getTodayIso: () => string = () => new Date().toISOString().slice(0, 10)) {}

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
    if (soundsAtRisk(input)) return { summary: 'Kept as you wrote it.', operations: [], reply: AT_RISK_REPLY };
    const todayIso = this.getTodayIso();
    const clauses = input
      .split(/\n+|;\s*/)
      .map((c) => c.trim())
      .filter(Boolean);

    const operations: SheetOperation[] = [];
    const summaries: string[] = [];

    for (const clause of clauses) {
      const op = (withRoster ? parseNewEnemyLine(clause) : null) ?? this.parseClause(clause, sheet, todayIso);
      if (op) {
        operations.push(op);
        summaries.push(describeSheetOperation(op, sheet));
      }
    }

    if (operations.length === 0) {
      return {
        summary: 'No automatic sheet diff matched; kept in Inbox for review.',
        operations: [],
        reply:
`I’ve no AI, so I only understand sheet updates, like "add quest fix roof tomorrow at 09:00", "delete quest fix roof", "did laundry", "hit temptation -25" or "rest 80, mindset 75". ${REAL_PEOPLE}`,
      };
    }

    const joined = summaries.join('; ');
    return {
      summary: joined,
      operations,
      reply: `Prepared ${operations.length} update${operations.length > 1 ? 's' : ''}: ${joined}.`,
    };
  }

  private parseClause(
    clause: string,
    sheet: SheetV2,
    todayIso: string,
  ): SheetOperation | null {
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
    if (addMatch) {
      const leadingPri = addMatch[1] ? (Number(addMatch[1][1]) as 1 | 2 | 3 | 4) : undefined;
      const kind = (addMatch[2]?.toLowerCase() as QuestKind | undefined) ?? 'side';
      const parsed = parseQuestFields(addMatch[3], todayIso);
      if (!parsed.title) return null;
      const priority = parsed.priority ?? leadingPri;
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
        return { type: 'updateQuest', questId: quest.id, patch: { title: nextTitle } };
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
    const shiftOrSkip =
      /\b(?:missed|move|moved|shift|reschedule|skip|skipped|push)\b/i.test(clause);
    if (shiftOrSkip) {
      const quest = findMatchingQuest(clause, sheet.quests);
      if (quest) {
        const isSkip =
          /\bskip(?:ped)?\b/i.test(clause) &&
          !/\b(?:to|going)\s+(?!skip\b)/i.test(clause);

        const dateTokenRe =
          /\b(today|tonight|yesterday|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/i;
        const fromMatch = dateTokenRe.exec(clause);
        const fromDateIso =
          (fromMatch && resolveRelativeDate(fromMatch[1], todayIso)) || todayIso;

        if (isSkip) {
          return {
            type: 'shiftQuestOccurrence',
            questId: quest.id,
            fromDateIso,
            toDateIso: 'skip',
          };
        }

        const targetMatch =
          /\b(?:going|to|moved\s+to|instead\s+on)\s+(today|tonight|tomorrow|skip|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/i.exec(
            clause,
          );
        const rawTarget = targetMatch?.[1];
        const toDateIso =
          rawTarget === 'skip'
            ? 'skip'
            : rawTarget
              ? resolveRelativeDate(rawTarget, todayIso)
              : null;

        if (toDateIso) {
          return {
            type: 'shiftQuestOccurrence',
            questId: quest.id,
            fromDateIso,
            toDateIso,
          };
        }

        if (/\bmissed\b/i.test(clause)) {
          return { type: 'setQuestOutcome', questId: quest.id, outcome: 'missed', dateIso: fromDateIso };
        }
      }
    }

    // 7. Edit quest attributes or skill motto
    if (/^(?:edit|update|change|set|make)\b/i.test(clause)) {
      const mottoMatch = /\bmotto\s*[:=-]\s*(.+)$/i.exec(clause);
      if (mottoMatch) {
        const skill = findMatchingSkill(clause.slice(0, mottoMatch.index), sheet.skills) ?? findMatchingSkill(clause, sheet.skills);
        if (skill) {
          return { type: 'updateSkillInfo', skillId: skill.id, patch: { motto: mottoMatch[1].trim() } };
        }
      }
      const quest = findMatchingQuest(clause, sheet.quests);
      if (quest) {
        const parsed = parseQuestFields(clause, todayIso);
        const patch: Partial<Omit<Quest, 'id'>> = {};
        if (parsed.priority) patch.priority = parsed.priority;
        if (parsed.dueTime) patch.dueTime = parsed.dueTime;
        if (parsed.dueDate) patch.dueDate = parsed.dueDate;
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
      const quest = findMatchingQuest(clause, sheet.quests);
      if (quest) {
        return { type: 'setQuestDone', questId: quest.id, done: false, dateIso: todayIso };
      }
    }
    if (/^(?:done|did|finished|completed|complete)\b/i.test(clause)) {
      const quest = findMatchingQuest(clause, sheet.quests);
      if (quest) {
        return { type: 'toggleQuestDone', questId: quest.id, dateIso: todayIso };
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
      const re = new RegExp(`\\b${alias}\\s*(?:is|at|[:=])?\\s*(\\d{1,3})(?:\\s*%|\\s*/\\s*100)?\\b`, 'i');
      const m = re.exec(noteInCheckin.stripped);
      if (m) {
        patch[measureId] = Math.max(0, Math.min(100, Number(m[1])));
      }
    }
    if (Object.keys(patch).length > 0) {
      return {
        type: 'checkIn',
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
    reply: parsed.reply ?? 'Prepared sheet updates.',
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
      reply: parsed.reply ?? 'Done.',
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
