import type { Recurrence } from './recurrence';
import type { RestKind, RestSession } from './restTimers';
import type { ModeEntry, ModeId } from './modeInference';
import type { WorkoutPlan, WorkoutSession } from './workout';
export type ElementId = 'air' | 'fire' | 'earth' | 'water';
export type RoleId = 'Lead' | 'DPS' | 'Tank' | 'Support';
export type BeltRank = 'white' | 'blue' | 'purple' | 'brown' | 'black';

export type MeasureId =
  | 'rest'
  | 'move'
  | 'nourish'
  | 'care'
  | 'clarity'
  | 'energy'
  | 'health'
  | 'connection';

export type MeasureGroup = 'gameplay' | 'vitals';

export interface MeasureMeta {
  id: MeasureId;
  label: string;
  element: ElementId;
  role: RoleId;
  group: MeasureGroup;
  lowLabel: string;
  highLabel: string;
  lowLabel2?: string;
  highLabel2?: string;
  definition: string;
}

export const MEASURE_META: readonly MeasureMeta[] = [
  {
    id: 'rest',
    label: 'Rest',
    element: 'air',
    role: 'Lead',
    group: 'gameplay',
    lowLabel: 'Overworked',
    highLabel: 'Recharged',
    definition: 'Sleep, breaks, downtime and recovery.',
  },
  {
    id: 'clarity',
    label: 'Clarity',
    element: 'air',
    role: 'Lead',
    group: 'vitals',
    lowLabel: 'Noisy',
    highLabel: 'Clear',
    lowLabel2: 'Scattered',
    highLabel2: 'Present',
    definition: 'Awareness, clarity and decisiveness',
  },
  {
    id: 'move',
    label: 'Move',
    element: 'fire',
    role: 'DPS',
    group: 'gameplay',
    lowLabel: 'Still',
    highLabel: 'Active',
    definition: 'Everyday movement, including supported movement.',
  },
  {
    id: 'energy',
    label: 'Energy',
    element: 'fire',
    role: 'DPS',
    group: 'vitals',
    lowLabel: 'Autopilot',
    highLabel: 'Deliberate',
    lowLabel2: 'Drained',
    highLabel2: 'Energised',
    definition: 'Energy, deliberate drive and stamina',
  },
  {
    id: 'nourish',
    label: 'Nourish',
    element: 'earth',
    role: 'Tank',
    group: 'gameplay',
    lowLabel: 'Poisoned',
    highLabel: 'Fuelled',
    definition: 'Food, water and physical nourishment.',
  },
  {
    id: 'health',
    label: 'Mindset',
    element: 'earth',
    role: 'Tank',
    group: 'vitals',
    lowLabel: 'Shaky',
    highLabel: 'Grounded',
    lowLabel2: 'Pessimistic',
    highLabel2: 'Optimistic',
    definition: 'Mindset, framing and strength',
  },
  {
    id: 'care',
    label: 'Care',
    element: 'water',
    role: 'Support',
    group: 'gameplay',
    lowLabel: 'Hollow',
    highLabel: 'Heartfelt',
    definition: 'Connection-supporting practice, with yourself, others or the world.',
  },
  {
    id: 'connection',
    label: 'Connection',
    element: 'water',
    role: 'Support',
    group: 'vitals',
    lowLabel: 'Isolated',
    highLabel: 'Connected',
    lowLabel2: 'Hollow',
    highLabel2: 'Heartfelt',
    definition: 'Connection, community and flow',
  },
] as const;

// Gameplay measures remain in the history schema only.
export const CHECKIN_MEASURES = MEASURE_META.filter((m) => m.group === 'vitals');

export const MEASURE_IDS: readonly MeasureId[] = MEASURE_META.map((m) => m.id);

/** One name per bar across CS: the 4 Check-in bars go by their class role; Gameplay keeps its label. */
export const measureName = (m: Pick<MeasureMeta, 'group' | 'label' | 'role'>): string => (m.group === 'vitals' ? m.role : m.label);

export interface CheckInReading {
  date: string;
  /** Only measures actually recorded that day; unknowns stay absent, never 50 or 0. */
  measures: Partial<Record<MeasureId, number>>;
  note?: string;
}

export interface SkillMastery {
  id: string;
  name: string;
  className: string;
  classArtKey: string;
  role: RoleId;
  mastery: number;
  importance: number;
  momentumDelta: number;
  description: string;
  motto: string;
  benefits: string[];
  dangers: string[];
  counterEnemyIds: string[];
  pinned?: boolean;
  /** CS-166: marked in its pop-out; blurred while the app is Hiding sensitive. */
  sensitive?: boolean;
  /** CS-230: the player's own name and description, shown over the shared glossary text. */
  playerText?: PlayerText;
  /** CS-231: added by an approved replay; mastery is a placeholder until the player sets it. */
  unplaced?: true;
}

/** CS-230: words the player chose for a row. The CS-219 glossary stays untouched beside them. */
export interface PlayerText { name?: string; description?: string }

/** CS-230: a new Skill, from scratch or a stock class. No score: mastery starts at 0. */
export interface NewSkillInput { id?: string; classArtKey?: string; name: string; description?: string; unplaced?: true }
/** CS-230: a new Enemy, from scratch or a chosen stock creature. No score: rank starts at 1. */
export interface NewEnemyInput { id?: string; creatureKey?: string; artKey?: string; name: string; description?: string; unplaced?: true }

/** What a card answer may change: the words. Mastery, HP, rank and importance stay the user's to move. */
export type SkillInfoPatch = Partial<Pick<SkillMastery, 'description' | 'motto' | 'benefits' | 'dangers'>>;
export type EnemyInfoPatch = Partial<Pick<Enemy, 'desc' | 'counter'>>;

export type EnemyRank = 1 | 2 | 3 | 4 | 5;

export interface SkillScore { skillId: string; mastery?: number; importance?: number }
export interface EnemyScore { enemyId: string; rank: EnemyRank }

/** One real way a boss shows up for this player, in their own words. */
export interface Minion {
  id: string;
  name: string;
  /** Blurred while Hiding sensitive, and never sent to an AI. */
  sensitive?: boolean;
}

/** Words only, for rows that hold more than words. A field left out keeps what is there now. */
export interface DetailsPatch { name?: string; description?: string; date?: string }
export type DetailsKind = 'ally' | 'item' | 'achievement' | 'event' | 'period';
export type RemovableKind = 'skill' | 'enemy' | 'achievement' | 'title';

export interface Enemy {
  id: string;
  name: string;
  creatureKey: string;
  element: ElementId;
  rank: EnemyRank;
  hp: number;
  priority: number;
  desc: string;
  counter: string;
  counterSkillIds: string[];
  minions?: Minion[];
  /** Custom enemies only: the stock creature whose picture it borrows. */
  artKey?: string;
  pinned?: boolean;
  /** CS-166: marked in its pop-out; blurred while the app is Hiding sensitive. */
  sensitive?: boolean;
  /** CS-230: the player's own name and description, shown over the shared glossary text. */
  playerText?: PlayerText;
  /** CS-231: added by an approved replay; rank is a placeholder until the player sets it. */
  unplaced?: true;
}

export type QuestKind = 'main' | 'side' | 'regular';
/**
 * Who picks an item up (CS-99). Mirrored by the local harness queue script.
 * Absent on a Quest means the user (`sam`).
 */
export const HARNESSES = ['claude-app', 'claude-code', 'antigravity', 'codex', 'sam'] as const;
export type Harness = (typeof HARNESSES)[number];
export const isHarness = (v: unknown): v is Harness => (HARNESSES as readonly unknown[]).includes(v);
export type QuestOutcome = 'on_time' | 'late' | 'missed';
export type BackdropTheme = 'forest' | 'tavern' | 'library' | 'castle';

export interface Quest {
  id: string;
  kind: QuestKind;
  title: string;
  priority: 1 | 2 | 3 | 4 | 5;
  progress: number;
  xpReward: number;
  dueTime?: string;
  /** Per-weekday due times (`0` = Sun .. `6` = Sat, `HH:MM`), overriding `dueTime` on those days. */
  dueTimeByWeekday?: Partial<Record<number, string>>;
  daysOfWeek?: number[];
  gcalKeyword?: string;
  dateOverrides?: Record<string, string | 'skip'>;
  completedDates: string[];
  completionStatus?: Record<string, QuestOutcome>;
  notifyReminder?: boolean;
  nextStep?: string;
  doneWhen?: string;
  whyItMatters?: string;
  /** One genuinely motivational dashboard line, grounded in TELOS. */
  why?: string;
  /** Small concrete steps, edited in the quest pop-out. */
  steps?: QuestStep[];
  pinned?: boolean;
  /** CS-166: marked in its pop-out; blurred while the app is Hiding sensitive. */
  sensitive?: boolean;
  todoistId?: string;
  /** CS-28: repeat rule; with `nextDue` it replaces `daysOfWeek` for imported quests. */
  recurrence?: Recurrence;
  /** CS-28: the one open occurrence of a recurring quest (Todoist model). */
  nextDue?: string;
  /** The day a repeat was still due when it was last ticked late, so unticking puts it back there. */
  lateTick?: { on: string; due: string };
  /** CS-28: due date of a one-off quest (`YYYY-MM-DD`). */
  dueDate?: string;
  /** CS-28: long free-text notes (Todoist description). */
  notes?: string;
  /** CS-28: cross-project domains such as Home, Money, Health. */
  labels?: string[];
  /** CS-28: subtask of another quest. */
  parentId?: string;
  /** CS-28: tracked habit; streak shown. */
  tracked?: boolean;
  /** CS-29: show this many minutes before the due time (default set by `defaultLeadMinutes`). */
  leadMinutes?: number;
  /** Import batch tag so a bulk import can be undone. */
  importBatch?: string;
  /** CS-99: the harness that picks this Quest up; absent = `sam`. */
  owner?: Harness;
  /** CS-110: where the Quest gets done (https only), e.g. the manage-subscription page. */
  links?: QuestLink[];
}

export interface QuestLink {
  url: string;
  label: string;
}

/** CS-110: https (or http on this Mac's loopback, e.g. Treasury), at most 5, labels <= 60 chars; anything else is dropped. */
export function sanitizeQuestLinks(raw: unknown): QuestLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: QuestLink[] = [];
  for (const item of raw) {
    const r = (item ?? {}) as Record<string, unknown>;
    if (typeof r.url !== 'string' || typeof r.label !== 'string') continue;
    const label = r.label.trim();
    if (!label || label.length > 60 || r.url.length > 500) continue;
    let url: URL;
    try { url = new URL(r.url.trim()); } catch { continue; }
    // Chrome takes "https://not a link" and escapes the spaces, so the address is checked too.
    if (/%|\s/.test(url.hostname) || (!url.hostname.includes('.') && url.hostname !== 'localhost')) continue;
    const loopback = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
    if ((url.protocol !== 'https:' && !loopback) || url.username || url.password) continue;
    out.push({ url: url.href, label });
    if (out.length === 5) break;
  }
  return out.length ? out : undefined;
}

export interface QuestStep {
  id: string;
  text: string;
  done: boolean;
}

export interface CalendarEvent {
  id: string;
  title: string;
  startIso: string;
  endIso: string;
  location?: string;
}

export interface InboxEntry {
  id: string;
  at: string;
  text: string;
  parentId?: string;
  status: 'pending' | 'triaged' | 'chatted';
  resolutionNote?: string;
}

export interface Achievement {
  id: string;
  title: string;
  date?: string;
  description?: string;
  /** 1 (most important) upward; judged on effort & courage, never outcome. */
  importance?: number;
  featured?: boolean;
}

export type AllyKind = 'familiar' | 'scene' | 'ally';

export interface AllyEntry {
  id: string;
  name: string;
  kind: AllyKind;
  artKey: string;
  description: string;
  meaningfulDate?: string;
  pinnedToHeader?: boolean;
  equippedScene?: boolean;
  claimedAt?: string;
}

export type InventoryKind = 'loot' | 'essential';

/** A game-style title the player has earned (e.g. "the Unyielding"), worn under their name. */
export interface EarnedTitle {
  id: string;
  name: string;
  why: string;
  source: string;
  earnedAt: string;
}

export interface InventoryItem {
  /** Optional armoury icon key, legacy axe/plate, or none. Omit for automatic matching. */
  gearArt?: string;
  id: string;
  kind: InventoryKind;
  name: string;
  description: string;
  priority: number;
  alignment?: number;
  personalContext?: string;
  linkedIds?: string[];
}

export interface JournalEntry {
  id: string;
  date: string;
  text: string;
  kind: 'experience' | 'combat-log' | 'reflection';
  chapter?: string;
  /** Activity Menu choices: when the user switched to this activity, and its planned length. */
  activity?: { title: string; startedAt: string; durationMins?: number };
}

export type TimelineCategory = 'air' | 'work' | 'foundation' | 'pursuits';

export interface TimelineEvent {
  id: string;
  date: string;
  endDate?: string;
  title: string;
  category: TimelineCategory;
  /** Life lane (People, Home, Sport...); falls back to the category's lane. */
  lane?: string;
  description?: string;
  importance?: number;
}

export interface LifePeriod {
  id: string;
  name: string;
  startDate: string;
  endDate?: string;
  category: TimelineCategory;
  lane?: string;
  description?: string;
  /** 4+ marks a flagged, key period. */
  importance?: number;
}

export interface StoryData {
  journal: JournalEntry[];
  timelineEvents: TimelineEvent[];
  lifePeriods: LifePeriod[];
}

export interface ActivityMenuItem {
  id: string;
  title: string;
  note?: string;
  durationMins?: number;
}

export interface ActivityMenuWindow {
  id: string;
  title: string;
  subtitle?: string;
  startTime: string;
  endTime: string;
  daysOfWeek?: number[];
  enabled: boolean;
  autoPopup: boolean;
  activities: ActivityMenuItem[];
}

/** One editable bullet in the always-ready Inbox outliner draft. */
export interface OutlineNode {
  id: string;
  text: string;
  depth: number;
}

/** `growth`: AI-judged award for a hard, scary step toward the ideal state. */
export type XpSourceType = 'checkin' | 'quest' | 'skill' | 'enemy' | 'manual' | 'import' | 'mode' | 'growth';

export interface XpLogEntry {
  id: string;
  date: string;
  amount: number;
  reason: string;
  sourceType: XpSourceType;
  sourceId: string;
}

export interface HeaderConfig {
  sliderMode: 8 | 4 | 0;
  showTimer: boolean;
  showClass: boolean;
  showAlly: boolean;
  showEnemy: boolean;
  showTitle: boolean;
  checkInCadenceHours?: number;
  backdropTheme?: BackdropTheme;
  /** Skill whose class animal is the header avatar; unset = most-focused skill. */
  avatarSkillId?: string;
  headerEnemyId?: string;
  headerItemId?: string;
  /** Work after this local time (HH:MM) on weekdays, or any time at weekends, is out of hours. */
  workdayEnd?: string;
  /** Section tabs scroll the dashboard (default) or show one section per page. */
  navMode?: 'scroll' | 'pages';
}

export interface MainQuestSummary {
  title: string;
  description?: string;
  whyItMatters?: string;
  doneWhen?: string;
  nextStep?: string;
  progress: number;
  xpReward: number;
  deadline?: string;
}

/** CS-66: a removed Quest and the sub-quests that went with it, kept so it can be restored. */
export interface BinnedQuest {
  /** The Quest's own id. */
  id: string;
  /** The day it was removed. */
  removedAt: string;
  quest: Quest;
  children: Quest[];
}

export interface SheetV2 {
  version: 2;
  name: string;
  title: string;
  level: number;
  xpTotal: number;
  xpToNext: number;
  /** Fresh starts: the XP log stays; level counts only XP earned after the latest reset. */
  /** Earned game-style titles; the worn one shows under the player's name. */
  earnedTitles?: EarnedTitle[];
  wornTitleId?: string;
  levelResets?: { date: string; xpTotalBefore: number; levelBefore: number }[];
  mainQuest: MainQuestSummary;
  headerConfig: HeaderConfig;
  lastCheckInAt?: string;
  measureUpdatedAt?: Partial<Record<MeasureId, string>>;
  checkIn: Record<MeasureId, number>;
  checkInHistory: CheckInReading[];
  skills: SkillMastery[];
  /** Skills a roster change set aside, kept so nothing a player built is lost. */
  retiredSkills?: SkillMastery[];
  enemies: Enemy[];
  quests: Quest[];
  /** CS-66: removed Quests, newest last, until restored. */
  questBin?: BinnedQuest[];
  calendarEvents: CalendarEvent[];
  inbox: InboxEntry[];
  rawLog: InboxEntry[];
  xpLog: XpLogEntry[];
  achievements: Achievement[];
  /** Earned titles the player can wear; `title` is the one currently shown. */
  titles: string[];
  allies: AllyEntry[];
  inventory: InventoryItem[];
  story: StoryData;
  activityMenus: ActivityMenuWindow[];
  /** CS-33 mode transitions. Allowlisted `{ mode, startedAt, source }` only; never raw signals. */
  modeLog?: ModeEntry[];
  /** Timed meditation, yin and naps; separate from overnight sleep. */
  restLog?: RestSession[];
  /** CS-51 logged workout sessions (warm-up, lift, cooldown). */
  workoutLog?: WorkoutSession[];
  /** CS-51 PT targets, cues and weekly training targets. */
  workoutPlan?: WorkoutPlan;
}

export interface NewQuestInput {
  id?: string;
  sensitive?: boolean;
  kind: QuestKind;
  title: string;
  priority?: 1 | 2 | 3 | 4 | 5;
  progress?: number;
  xpReward?: number;
  dueTime?: string;
  dueTimeByWeekday?: Partial<Record<number, string>>;
  daysOfWeek?: number[];
  gcalKeyword?: string;
  notifyReminder?: boolean;
  nextStep?: string;
  doneWhen?: string;
  whyItMatters?: string;
  todoistId?: string;
  why?: string;
  steps?: QuestStep[];
  recurrence?: Recurrence;
  nextDue?: string;
  dueDate?: string;
  notes?: string;
  labels?: string[];
  parentId?: string;
  tracked?: boolean;
  leadMinutes?: number;
  importBatch?: string;
  owner?: Harness;
  links?: QuestLink[];
}

export type SheetOperation =
  /** `only`: save just what is in `patch`. Without it (older records) the day also gets every other bar, as it did then. */
  | { type: 'checkIn'; patch: Partial<Record<MeasureId, number>>; note?: string; dateIso?: string; only?: boolean }
  | { type: 'toggleQuestDone'; questId: string; dateIso?: string }
  | { type: 'setQuestDone'; questId: string; dateIso?: string; done: boolean }
  | { type: 'appendInboxEntry'; text: string; parentId?: string }
  /**
   * `change` is the real change, when this one only spells it out for v2.0.4: this version makes the change instead, so it
   * merges with what others did. `copyOnly` adds nothing here: it lets a part v2.0.4 left out be worked out again.
   */
  | { type: 'revert'; patches: import('./revert').RevertPatch[]; change?: SheetOperation; copyOnly?: true }
  | { type: 'submitInboxOutline'; nodes: OutlineNode[]; atIso?: string }
  | { type: 'setQuestOutcome'; questId: string; dateIso?: string; outcome: QuestOutcome | 'clear' }
  /** Idempotent historical habit backfill: merges dates without awarding XP or advancing `nextDue`. */
  | { type: 'backfillQuestHistory'; questId: string; dates: string[]; outcome?: QuestOutcome }
  | { type: 'addQuest'; quest: NewQuestInput }
  | { type: 'importQuests'; batch: string; quests: NewQuestInput[] }
  | { type: 'removeImportBatch'; batch: string }
  | { type: 'mergeQuests'; targetId: string; sourceIds: string[] }
  | { type: 'removeQuest'; questId: string }
  /** CS-66: put a removed Quest (and its sub-quests) back from the bin. */
  | { type: 'restoreQuest'; questId: string }
  | { type: 'updateQuest'; questId: string; patch: Partial<Omit<Quest, 'id'>> }
  | { type: 'shiftQuestOccurrence'; questId: string; fromDateIso: string; toDateIso: string | 'skip' }
  | { type: 'toggleQuestReminder'; questId: string; enabled: boolean }
  | { type: 'adjustSkillMastery'; skillId: string; mastery: number }
  | { type: 'updateSkillInfo'; skillId: string; patch: SkillInfoPatch }
  | { type: 'updateEnemyInfo'; enemyId: string; patch: EnemyInfoPatch }
  | { type: 'addSkill'; skill: NewSkillInput }
  | { type: 'addEnemy'; enemy: NewEnemyInput }
  /** Idempotent by minion id: adds one, or rewords it. */
  | { type: 'upsertMinion'; enemyId: string; minion: Minion }
  | { type: 'removeMinion'; enemyId: string; minionId: string }
  /** Takes a whole skill, boss, achievement or title off, with everything saved on it. */
  | { type: 'removeRow'; targetKind: RemovableKind; id: string }
  | { type: 'editDetails'; targetKind: DetailsKind; id: string; patch: DetailsPatch }
  | { type: 'editRosterText'; targetKind: 'skill' | 'enemy'; id: string; text: PlayerText }
  /** User-approved score recalibration (CS-86): absolute values, so replaying is a no-op. */
  | { type: 'setScores'; skills: SkillScore[]; enemies: EnemyScore[] }
  | { type: 'hitEnemy'; enemyId: string; deltaHp: number }
  | { type: 'updateMainQuest'; patch: Partial<MainQuestSummary> }
  | { type: 'updateHeaderConfig'; patch: Partial<HeaderConfig> }
  | { type: 'resetLevel'; date: string }
  | { type: 'setTitle'; title: string }
  | { type: 'upsertTitle'; title: EarnedTitle }
  | { type: 'wearTitle'; titleId: string | null }
  /** `on` sets it outright, and is filled in when logged: an answer read late, or two devices doing the same thing, cannot turn it the wrong way. */
  | { type: 'togglePin'; targetKind: 'quest' | 'skill' | 'enemy'; id: string; on?: boolean }
  | { type: 'toggleSensitive'; targetKind: 'quest' | 'skill' | 'enemy'; id: string; on?: boolean }
  | { type: 'markInboxStatus'; entryId: string; status: InboxEntry['status']; resolutionNote?: string }
  | { type: 'removeInboxEntry'; entryId: string }
  | { type: 'setFeaturedAchievement'; achievementId: string }
  /** Idempotent by id: adds or rewords an achievement, never touching which one is featured. */
  | { type: 'upsertAchievement'; achievement: Omit<Achievement, 'featured'> }
  | { type: 'upsertAlly'; ally: Omit<AllyEntry, 'id'> & { id?: string } }
  | { type: 'removeAlly'; allyId: string }
  | { type: 'togglePinAlly'; allyId: string; on?: boolean }
  /** Idempotent: pin the ally named `name` (created from `fallback` if missing) and unpin every other. */
  | { type: 'pinHeaderAlly'; name: string; fallback?: { id: string; kind: Exclude<AllyKind, 'scene'>; artKey: string; description: string } }
  | { type: 'equipHeaderScene'; allyId: string | null }
  | { type: 'upsertInventoryItem'; item: Omit<InventoryItem, 'id'> & { id?: string } }
  | { type: 'removeInventoryItem'; itemId: string }
  | { type: 'reorderInventoryItem'; itemId: string; direction: 'up' | 'down' }
  | { type: 'addJournalEntry'; entry: Omit<JournalEntry, 'id'> & { id?: string } }
  | { type: 'upsertJournalEntry'; entry: JournalEntry }
  | { type: 'removeJournalEntry'; entryId: string }
  | { type: 'addTimelineEvent'; event: Omit<TimelineEvent, 'id'> & { id?: string } }
  | { type: 'upsertActivityMenu'; menu: ActivityMenuWindow }
  | { type: 'removeActivityMenu'; menuId: string }
  | { type: 'logActivityChoice'; windowId: string; activityTitle: string; dateIso?: string }
  | { type: 'logMode'; entry: ModeEntry }
  | { type: 'setModeSpan'; fromMs: number; toMs: number; mode: ModeId }
  /**
   * Tops up (never reduces) the day's time-in-mode XP to `total`. The total is worked out on the
   * device that holds the mode log, because that log never leaves it and other devices replay this op.
   */
  | { type: 'setModeXp'; dateIso: string; total: number }
  /** Idempotent by `awardId`: Claude awards XP with a visible reason (CS-69). */
  | { type: 'grantXp'; awardId: string; date: string; amount: number; reason: string }
  /** CS-28: missed recurring quests log Didn't do and move on. Idempotent per day. */
  | { type: 'rollForwardQuests'; todayIso: string }
  | { type: 'saveWorkout'; session: WorkoutSession }
  | { type: 'discardWorkout'; sessionId: string }
  | { type: 'setWorkoutPlan'; patch: Partial<WorkoutPlan> }
  | { type: 'startRest'; kind: RestKind; at: string }
  | { type: 'stopRest'; at: string }
  | { type: 'logRest'; kind: RestKind; date: string; minutes: number }
  | { type: 'logActivity'; title: string; date: string; minutes?: number }
  | { type: 'upsertTimelineEvent'; event: TimelineEvent }
  | { type: 'removeTimelineEvent'; eventId: string }
  | { type: 'upsertLifePeriod'; period: LifePeriod }
  | { type: 'removeLifePeriod'; periodId: string };

export const DEFAULT_HEADER_CONFIG: HeaderConfig = {
  sliderMode: 4,
  showTimer: true,
  showClass: true,
  showAlly: false,
  showEnemy: false,
  showTitle: true,
  checkInCadenceHours: 4,
  backdropTheme: 'forest',
};

export function createDefaultCheckIn(): Record<MeasureId, number> {
  return {
    rest: 50,
    move: 50,
    nourish: 50,
    care: 50,
    clarity: 50,
    energy: 50,
    health: 50,
    connection: 50,
  };
}
