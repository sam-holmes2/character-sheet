import { ALLY_ART } from '../assets/allyArt';
import { DEFAULT_ACTIVITY_MENUS } from './activityMenu';
import { cumulativeXpForLevel } from './belts';
import {
  DEFAULT_HEADER_CONFIG,
  createDefaultCheckIn,
  type Achievement,
  type AllyEntry,
  type AllyKind,
  type CheckInReading,
  type ElementId,
  type Enemy,
  type EnemyRank,
  type InboxEntry,
  type InventoryItem,
  type InventoryKind,
  type JournalEntry,
  type LifePeriod,
  type MainQuestSummary,
  type MeasureId,
  type Quest,
  type RoleId,
  type SheetV2,
  type SkillMastery,
  type StoryData,
  type TimelineCategory,
  type TimelineEvent,
  type XpLogEntry,
  type XpSourceType,
} from './types';

type AnyRec = Record<string, unknown>;

function asRecord(val: unknown): AnyRec | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as AnyRec) : null;
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeIsoDate(raw: unknown): string {
  const s = asStr(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return new Date().toISOString().slice(0, 10);
}

function normalizeElement(raw: unknown): ElementId {
  const s = asStr(raw, 'earth').trim().toLowerCase();
  if (s === 'air' || s === 'fire' || s === 'earth' || s === 'water') return s;
  return 'earth';
}

function normalizeRole(raw: unknown): RoleId {
  const s = asStr(raw, 'Lead').trim().toLowerCase();
  if (s === 'lead') return 'Lead';
  if (s === 'dps') return 'DPS';
  if (s === 'tank') return 'Tank';
  if (s === 'support') return 'Support';
  return 'Lead';
}

function normalizePriority(raw: unknown): 1 | 2 | 3 | 4 | 5 {
  const n = clamp(asNum(raw, 3), 1, 5);
  return n as 1 | 2 | 3 | 4 | 5;
}

/** v1 class ids whose art lives under a different v2 manifest key. */
const CLASS_ART_ALIASES: Record<string, string> = {
  strategist: 'hunter',
  architect: 'engineer',
  scientist: 'seeker',
  herald: 'mediator',
};

function slugifyKey(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/^(mastery-|the-)/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return CLASS_ART_ALIASES[slug] ?? slug;
}

/** Fill fields added after a v2 doc was saved, so older saves keep loading. */
export function normalizeV2(raw: AnyRec): SheetV2 {
  const sheet = structuredClone(raw) as unknown as SheetV2;
  const rawStory = asRecord(raw.story);
  const story: StoryData = {
    journal: Array.isArray(rawStory?.journal) ? (rawStory.journal as JournalEntry[]) : [],
    timelineEvents: Array.isArray(rawStory?.timelineEvents)
      ? (rawStory.timelineEvents as TimelineEvent[])
      : [],
    lifePeriods: Array.isArray(rawStory?.lifePeriods) ? (rawStory.lifePeriods as LifePeriod[]) : [],
  };
  return {
    ...sheet,
    headerConfig: { ...DEFAULT_HEADER_CONFIG, ...(sheet.headerConfig ?? {}) },
    checkInHistory: Array.isArray(sheet.checkInHistory) ? sheet.checkInHistory : [],
    calendarEvents: Array.isArray(sheet.calendarEvents) ? sheet.calendarEvents : [],
    inbox: Array.isArray(sheet.inbox) ? sheet.inbox : [],
    rawLog: Array.isArray(sheet.rawLog) ? sheet.rawLog : [],
    xpLog: Array.isArray(sheet.xpLog) ? sheet.xpLog : [],
    achievements: Array.isArray(sheet.achievements) ? sheet.achievements : [],
    titles: Array.isArray(sheet.titles) ? sheet.titles : sheet.title ? [sheet.title] : [],
    allies: Array.isArray(sheet.allies) ? sheet.allies : [],
    inventory: Array.isArray(sheet.inventory) ? sheet.inventory : [],
    story,
    activityMenus: Array.isArray(sheet.activityMenus)
      ? sheet.activityMenus
      : structuredClone(DEFAULT_ACTIVITY_MENUS),
  };
}

const ALLY_ART_LOWER_MAP = new Map<string, string>(
  Object.keys(ALLY_ART).map((k) => [k.toLowerCase().replace(/[^a-z0-9]/g, ''), k]),
);

const SCENE_ART_KEYS = new Set(
  Object.entries(ALLY_ART)
    .filter(([, entry]) => Boolean(entry.thumbnail) && !entry.portrait)
    .map(([key]) => key),
);

function findAllyArtKey(candidates: readonly (string | undefined)[]): string | undefined {
  for (const raw of candidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (ALLY_ART[trimmed]) return trimmed;
    const norm = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
    const match = ALLY_ART_LOWER_MAP.get(norm);
    if (match) return match;
  }
  return undefined;
}

function resolveAllyArtKey(rec: AnyRec, kind: AllyKind): string {
  const direct = findAllyArtKey([asStr(rec.artKey), asStr(rec.artId)]);
  if (direct) return direct;

  const stockId = asStr(rec.stockId).trim();
  const variantId = asStr(rec.variantId).trim();
  if (stockId) {
    if (variantId) {
      const exact = Object.entries(ALLY_ART).find(
        ([, entry]) => entry.stockId === stockId && entry.variantId === variantId,
      );
      if (exact) return exact[0];
    }
    const byStock = Object.entries(ALLY_ART).find(([, entry]) => entry.stockId === stockId);
    if (byStock) return byStock[0];
  }

  const bySlug = findAllyArtKey([asStr(rec.id), asStr(rec.name), asStr(rec.creatureKey)]);
  if (bySlug) return bySlug;

  return kind === 'scene' ? 'moonlit-observatory' : 'FoxRed';
}

function collectRecords(val: unknown): { keyHint?: string; rec: AnyRec }[] {
  if (Array.isArray(val)) {
    const out: { keyHint?: string; rec: AnyRec }[] = [];
    for (const item of val) {
      const rec = asRecord(item);
      if (rec) out.push({ rec });
    }
    return out;
  }
  const obj = asRecord(val);
  if (!obj) return [];
  const out: { keyHint?: string; rec: AnyRec }[] = [];
  for (const [keyHint, item] of Object.entries(obj)) {
    const rec = asRecord(item);
    if (rec) out.push({ keyHint, rec });
  }
  return out;
}

function normalizeTimelineCategory(raw: unknown): TimelineCategory {
  const s = asStr(raw, 'pursuits').trim().toLowerCase();
  if (s === 'air' || s === 'health' || s === 'wellbeing') return 'air';
  if (s === 'work' || s === 'career' || s === 'craft') return 'work';
  if (s === 'foundation' || s === 'home' || s === 'relationships') return 'foundation';
  return 'pursuits';
}

export function importInventoryGroup(
  rawGroup: unknown,
  kind: InventoryKind,
  prefix: string,
): InventoryItem[] {
  return collectRecords(rawGroup).map(({ keyHint, rec }, idx): InventoryItem => {
    const id = asStr(rec.id) || keyHint || `${prefix}-${idx + 1}`;
    const name = asStr(rec.name ?? rec.title, `${kind === 'loot' ? 'Value' : 'Essential'} ${idx + 1}`);
    const description = asStr(rec.description ?? rec.desc);
    const priority = Math.max(1, Math.round(asNum(rec.priority, idx + 1)));
    const rawAlign = Number(rec.alignment);
    const alignment =
      rec.alignment !== undefined && Number.isFinite(rawAlign) ? clamp(rawAlign, 0, 100) : undefined;
    const pcRec = asRecord(rec.personalContext);
    const personalContext =
      typeof rec.personalContext === 'string'
        ? rec.personalContext.trim() || undefined
        : asStr(pcRec?.text).trim() || undefined;
    const linkedIds = asArray(rec.linkedIds).map((x) => asStr(x)).filter(Boolean);

    return {
      id,
      kind,
      name,
      description,
      priority,
      ...(alignment !== undefined ? { alignment } : {}),
      ...(personalContext ? { personalContext } : {}),
      ...(linkedIds.length > 0 ? { linkedIds } : {}),
    };
  });
}

function mapXpSourceType(raw: unknown): XpSourceType {
  const s = asStr(raw).toLowerCase();
  if (s === 'checkin' || s === 'check-in' || s === 'vitals') return 'checkin';
  if (s === 'quest' || s === 'activity') return 'quest';
  if (s === 'skill' || s === 'class') return 'skill';
  if (s === 'enemy' || s === 'boss') return 'enemy';
  if (s === 'manual') return 'manual';
  return 'import';
}

export function importV1ToV2(raw: unknown): SheetV2 {
  const doc = asRecord(raw);
  if (!doc) {
    throw new Error('Invalid character sheet JSON: expected an object');
  }

  if (doc.version === 2) {
    return normalizeV2(doc);
  }

  // Canonical Drive file wraps the v1 state under storage-key names.
  const wrappedState = asRecord(doc['cs-state-v1']);
  if (wrappedState) {
    return importV1ToV2({
      ...wrappedState,
      _xpLog: wrappedState._xpLog ?? doc['cs-xplog-v1'],
      _featuredClassIds: doc['cs-featured-cls-v1'],
      _featuredAchievementIds: doc['cs-featured-ach-v1'],
    });
  }

  const level = Math.max(1, Math.round(asNum(doc.level, 1)));
  const xpIntoLevel = Math.max(0, Math.round(asNum(doc.xp, 0)));
  const xpToNext = Math.max(1, Math.round(asNum(doc.xpToNext, 500)));
  const xpTotal = cumulativeXpForLevel(level) + xpIntoLevel;

  const coreSkills = asRecord(doc.coreSkills);
  const statusSliders = asRecord(doc.statusSliders);
  const airObj = asRecord(doc.air);
  const fireObj = asRecord(doc.fire);
  const earthObj = asRecord(doc.earth);
  const waterObj = asRecord(doc.water);

  const checkIn: Record<MeasureId, number> = {
    ...createDefaultCheckIn(),
    rest: clamp(asNum(asRecord(coreSkills?.rest)?.score ?? airObj?.score, 50), 0, 100),
    move: clamp(asNum(asRecord(coreSkills?.movement)?.score ?? fireObj?.score, 50), 0, 100),
    nourish: clamp(asNum(asRecord(coreSkills?.nutrition)?.score ?? earthObj?.score, 50), 0, 100),
    care: clamp(asNum(statusSliders?.interest ?? statusSliders?.aliveness ?? waterObj?.score, 50), 0, 100),
    clarity: clamp(asNum(statusSliders?.focus ?? airObj?.score, 50), 0, 100),
    energy: clamp(asNum(statusSliders?.energy ?? fireObj?.score, 50), 0, 100),
    health: clamp(asNum(statusSliders?.purpose ?? statusSliders?.agency ?? earthObj?.score, 50), 0, 100),
    connection: clamp(asNum(asRecord(coreSkills?.connection)?.score ?? waterObj?.score, 50), 0, 100),
  };

  const dailyLog = asRecord(doc.dailyLog) ?? {};
  const checkInHistory: CheckInReading[] = asArray(doc.harmonyHistory)
    .map((item): CheckInReading | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const date = normalizeIsoDate(rec.date);
      const air = clamp(asNum(rec.air, 50), 0, 100);
      const fire = clamp(asNum(rec.fire, 50), 0, 100);
      const earth = clamp(asNum(rec.earth, 50), 0, 100);
      const water = clamp(asNum(rec.water, 50), 0, 100);
      const note = asStr(dailyLog[date]).trim() || undefined;
      return {
        date,
        measures: {
          rest: air,
          clarity: air,
          move: fire,
          energy: fire,
          nourish: earth,
          health: earth,
          care: water,
          connection: water,
        },
        ...(note ? { note } : {}),
      };
    })
    .filter((entry): entry is CheckInReading => entry !== null);

  const classesById = new Map<string, AnyRec>();
  const classesBySkillId = new Map<string, AnyRec>();
  for (const rawCls of asArray(doc.classes)) {
    const cls = asRecord(rawCls);
    if (!cls) continue;
    const cid = asStr(cls.id);
    const sid = asStr(cls.skillId);
    if (cid) classesById.set(cid, cls);
    if (sid) classesBySkillId.set(sid, cls);
  }

  const rawXpLog = asArray(doc._xpLog ?? doc.xpLog);
  const xpLog: XpLogEntry[] = rawXpLog
    .map((item, idx): XpLogEntry | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      return {
        id: asStr(rec.id) || `xp-imp-${idx + 1}`,
        date: normalizeIsoDate(rec.sourceDate ?? rec.date),
        amount: Math.round(asNum(rec.amount, 0)),
        reason: asStr(rec.reason, 'Imported XP'),
        sourceType: mapXpSourceType(rec.type ?? rec.sourceType),
        sourceId: asStr(rec.sourceId, 'import'),
      };
    })
    .filter((e): e is XpLogEntry => e !== null);

  const completedByQuestId = new Map<string, Set<string>>();
  for (const entry of xpLog) {
    if (entry.sourceType === 'quest' && entry.sourceId) {
      let set = completedByQuestId.get(entry.sourceId);
      if (!set) {
        set = new Set<string>();
        completedByQuestId.set(entry.sourceId, set);
      }
      set.add(entry.date);
    }
  }

  const skills: SkillMastery[] = asArray(doc.skills)
    .map((rawSkill, idx): SkillMastery | null => {
      const sk = asRecord(rawSkill);
      if (!sk) return null;
      const id = asStr(sk.id) || `skill-${idx + 1}`;
      const classIds = asArray(sk.classIds).map((c) => asStr(c));
      const matchedCls =
        classesBySkillId.get(id) ??
        (classIds[0] ? classesById.get(classIds[0]) : undefined);

      const className = asStr(matchedCls?.name) || asStr(sk.className) || asStr(sk.name, 'Adventurer');
      const artCandidate = slugifyKey(asStr(matchedCls?.id) || className);
      const benefits = [
        ...asArray(sk.benefits).map((b) => asStr(b)).filter(Boolean),
        ...(asStr(sk.whyItMatters) ? [asStr(sk.whyItMatters)] : []),
      ];
      const dangers = [
        ...asArray(sk.dangers).map((d) => asStr(d)).filter(Boolean),
        ...(asStr(sk.hardestWhen) ? [asStr(sk.hardestWhen)] : []),
      ];

      return {
        id,
        name: asStr(sk.name, className),
        className,
        classArtKey: artCandidate || 'knight',
        role: normalizeRole(sk.role ?? matchedCls?.role),
        mastery: clamp(asNum(sk.mastery, 0), 0, 100),
        importance: clamp(asNum(sk.importance, 50), 0, 100),
        momentumDelta: 0,
        description: asStr(sk.description) || asStr(matchedCls?.description),
        motto: asStr(matchedCls?.motto),
        benefits: [...new Set(benefits)],
        dangers: [...new Set(dangers)],
        counterEnemyIds: asArray(sk.counterEnemyIds).map((e) => asStr(e)).filter(Boolean),
      };
    })
    .filter((s): s is SkillMastery => s !== null);

  const skillByName = new Map(skills.map((s) => [s.name.toLowerCase(), s.id]));
  const enemiesObj = asRecord(doc.enemies);
  const rawBosses = asArray(enemiesObj?.bosses ?? enemiesObj?.current);
  const enemies: Enemy[] = rawBosses
    .map((rawBoss, idx): Enemy | null => {
      const boss = asRecord(rawBoss);
      if (!boss) return null;
      const creature = asRecord(boss.creature);
      const creatureKey = slugifyKey(asStr(creature?.name) || asStr(boss.creatureKey) || 'zombie');
      const counterSkillName = asStr(boss.counterSkill).toLowerCase();
      const counterSkillId = counterSkillName ? skillByName.get(counterSkillName) : undefined;
      const counterSkillIds = [
        ...asArray(boss.counterSkillIds).map((id) => asStr(id)).filter(Boolean),
        ...(counterSkillId ? [counterSkillId] : []),
      ];

      return {
        id: asStr(boss.id) || `enemy-${idx + 1}`,
        name: asStr(boss.name, `Enemy ${idx + 1}`),
        creatureKey,
        element: normalizeElement(boss.element),
        rank: clamp(asNum(boss.threatRank ?? boss.rank, 2), 1, 5) as EnemyRank,
        hp: clamp(asNum(boss.hp, 50), 0, 100),
        priority: Math.max(1, Math.round(asNum(boss.priority, 3))),
        desc: asStr(boss.desc) || asStr(boss.whyBoss),
        counter: asStr(boss.counter),
        counterSkillIds: [...new Set(counterSkillIds)],
      };
    })
    .filter((e): e is Enemy => e !== null);

  // Backfill counterEnemyIds on skills when enemy references a skill.
  const skillCounterMap = new Map<string, Set<string>>();
  for (const enemy of enemies) {
    for (const sid of enemy.counterSkillIds) {
      let set = skillCounterMap.get(sid);
      if (!set) {
        set = new Set<string>();
        skillCounterMap.set(sid, set);
      }
      set.add(enemy.id);
    }
  }
  for (const skill of skills) {
    const linked = skillCounterMap.get(skill.id);
    if (linked) {
      skill.counterEnemyIds = [...new Set([...skill.counterEnemyIds, ...linked])];
    }
  }

  const rawMain = asRecord(doc.mainQuest);
  const firstNextStep = asRecord(asArray(rawMain?.nextSteps)[0]);
  const mainQuest: MainQuestSummary = {
    title: asStr(rawMain?.title, 'Set your Main Quest'),
    description: asStr(rawMain?.description) || undefined,
    whyItMatters: asStr(rawMain?.whyItMatters) || undefined,
    doneWhen: asStr(rawMain?.doneWhen) || undefined,
    nextStep: asStr(rawMain?.nextStep) || asStr(firstNextStep?.text) || undefined,
    progress: clamp(asNum(rawMain?.progress, 0), 0, 100),
    xpReward: Math.max(0, Math.round(asNum(rawMain?.xpReward, 200))),
    deadline: rawMain?.deadline ? normalizeIsoDate(rawMain.deadline) : undefined,
  };

  const quests: Quest[] = [];
  if (rawMain && mainQuest.title) {
    quests.push({
      id: 'main-quest',
      kind: 'main',
      title: mainQuest.title,
      priority: 1,
      progress: mainQuest.progress,
      xpReward: mainQuest.xpReward,
      completedDates: [],
      nextStep: mainQuest.nextStep,
      doneWhen: mainQuest.doneWhen,
      whyItMatters: mainQuest.whyItMatters,
    });
  }

  for (const [idx, rawSq] of asArray(doc.sideQuests).entries()) {
    const sq = asRecord(rawSq);
    if (!sq) continue;
    const id = asStr(sq.id) || `side-${idx + 1}`;
    const completed = completedByQuestId.get(id);
    quests.push({
      id,
      kind: 'side',
      title: asStr(sq.title, `Side Quest ${idx + 1}`),
      priority: normalizePriority(sq.priority),
      progress: clamp(asNum(sq.progress, 0), 0, 100),
      xpReward: Math.max(0, Math.round(asNum(sq.xpReward, 50))),
      dueTime: asStr(sq.dueTime) || undefined,
      gcalKeyword: asStr(sq.gcalKeyword) || undefined,
      completedDates: completed ? [...completed].sort() : [],
      nextStep: asStr(sq.nextStep) || undefined,
      doneWhen: asStr(sq.doneWhen) || undefined,
      whyItMatters: asStr(sq.whyItMatters) || undefined,
    });
  }

  for (const [idx, rawAct] of asArray(doc.activities).entries()) {
    const act = asRecord(rawAct);
    if (!act) continue;
    const id = asStr(act.id) || `regular-${idx + 1}`;
    const dates = new Set<string>(completedByQuestId.get(id) ?? []);
    for (const d of asArray(act.completedDates)) {
      dates.add(normalizeIsoDate(d));
    }
    const histObj = asRecord(act.history);
    if (histObj) {
      for (const [k, v] of Object.entries(histObj)) {
        if (v) dates.add(normalizeIsoDate(k));
      }
    }

    quests.push({
      id,
      kind: 'regular',
      title: asStr(act.name ?? act.title, `Habit ${idx + 1}`),
      priority: normalizePriority(act.priority),
      progress: 0,
      xpReward: Math.max(0, Math.round(asNum(act.xpPerUnit ?? act.xpReward, 20))),
      dueTime: asStr(act.dueTime) || undefined,
      daysOfWeek: Array.isArray(act.daysOfWeek)
        ? act.daysOfWeek.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6)
        : undefined,
      gcalKeyword: asStr(act.gcalKeyword) || undefined,
      completedDates: [...dates].sort(),
      whyItMatters: asStr(act.whyItMatters) || undefined,
    });
  }

  const inbox: InboxEntry[] = asArray(doc.inbox)
    .map((item, idx): InboxEntry | null => {
      if (typeof item === 'string') {
        return {
          id: `inbox-imp-${idx + 1}`,
          at: new Date().toISOString(),
          text: item,
          status: 'pending',
        };
      }
      const rec = asRecord(item);
      if (!rec) return null;
      return {
        id: asStr(rec.id) || `inbox-imp-${idx + 1}`,
        at: asStr(rec.at) || new Date().toISOString(),
        text: asStr(rec.text),
        ...(asStr(rec.parentId) ? { parentId: asStr(rec.parentId) } : {}),
        status: rec.status === 'triaged' || rec.status === 'chatted' ? rec.status : 'pending',
        ...(asStr(rec.resolutionNote) ? { resolutionNote: asStr(rec.resolutionNote) } : {}),
      };
    })
    .filter((e): e is InboxEntry => e !== null && e.text.length > 0);

  const profile = asRecord(doc.profile);
  const lastSessionRaw = asStr(doc.lastCheckInAt || doc.lastSession).trim();
  const lastCheckInAt = lastSessionRaw
    ? (/^\d{4}-\d{2}-\d{2}$/.test(lastSessionRaw) ? `${lastSessionRaw}T12:00:00.000Z` : lastSessionRaw)
    : undefined;

  const featuredAch = new Set(asArray(doc._featuredAchievementIds).map((x) => asStr(x)));
  const achievements: Achievement[] = asArray(doc.achievements)
    .map((item, idx): Achievement | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const title = asStr(rec.title ?? rec.name).trim();
      if (!title) return null;
      const id = asStr(rec.id) || `ach-${idx + 1}`;
      const dateRaw = asStr(rec.dateUnlocked ?? rec.date);
      const importance = asNum(rec.importance, NaN);
      return {
        id,
        title,
        ...(dateRaw ? { date: normalizeIsoDate(dateRaw) } : {}),
        ...(asStr(rec.description) ? { description: asStr(rec.description) } : {}),
        ...(Number.isFinite(importance) ? { importance } : {}),
        ...(featuredAch.has(id) ? { featured: true } : {}),
      };
    })
    .filter((a): a is Achievement => a !== null);

  const featuredClassIds = asArray(doc._featuredClassIds).map((x) => asStr(x));
  const featuredClassName = featuredClassIds
    .map((cid) => asStr(classesById.get(cid)?.name))
    .find(Boolean);
  const titles = [...new Set(skills.map((s) => s.className).filter(Boolean))];
  const activeTitle = featuredClassName || asStr(doc.subtitle) || asStr(profile?.title);

  // Allies & Familiars (gratitude.entries + allies + gratitude.legacyAllies)
  const gratitudeRec = asRecord(doc.gratitude);
  const equippedRec = asRecord(gratitudeRec?.equipped);
  const headerAlliesSet = new Set(
    asArray(equippedRec?.headerAllies).map((x) => asStr(x)).filter(Boolean),
  );
  const equippedSceneId = asStr(equippedRec?.scene).trim();
  const alliesContainer = asRecord(doc.allies);

  const rawAllies = [
    ...collectRecords(gratitudeRec?.entries),
    ...collectRecords(Array.isArray(doc.allies) ? doc.allies : alliesContainer?.entries ?? doc.allies),
    ...collectRecords(gratitudeRec?.legacyAllies),
  ];

  const alliesMap = new Map<string, AllyEntry>();
  rawAllies.forEach(({ keyHint, rec }, idx) => {
    const id = asStr(rec.id) || keyHint || `ally-${idx + 1}`;
    const rawKind = asStr(rec.kind).trim().toLowerCase();
    const initialKind: AllyKind =
      rawKind === 'scene' || (equippedSceneId !== '' && id === equippedSceneId)
        ? 'scene'
        : rawKind === 'ally' || rawKind === 'person' || rawKind === 'mentor'
          ? 'ally'
          : 'familiar';
    const artKey = resolveAllyArtKey(rec, initialKind);
    const kind: AllyKind =
      rawKind === 'scene' || SCENE_ART_KEYS.has(artKey) || (equippedSceneId !== '' && id === equippedSceneId)
        ? 'scene'
        : initialKind;
    const meaningfulRaw = rec.meaningfulDate ?? rec.date;
    const entry: AllyEntry = {
      id,
      name: asStr(rec.name ?? rec.title ?? rec.label, `Companion ${idx + 1}`),
      kind,
      artKey,
      description: asStr(rec.description ?? rec.note ?? rec.reason ?? rec.story),
      ...(meaningfulRaw ? { meaningfulDate: normalizeIsoDate(meaningfulRaw) } : {}),
      ...(Boolean(rec.pinnedToHeader) || headerAlliesSet.has(id) ? { pinnedToHeader: true } : {}),
      ...(Boolean(rec.equippedScene) || (equippedSceneId !== '' && id === equippedSceneId)
        ? { equippedScene: true }
        : {}),
      ...(asStr(rec.claimedAt) ? { claimedAt: asStr(rec.claimedAt) } : {}),
    };
    if (!alliesMap.has(id)) {
      alliesMap.set(id, entry);
    }
  });
  const allies = [...alliesMap.values()];

  // Inventory (values -> loot, needs -> essential)
  const inventory: InventoryItem[] = [
    ...importInventoryGroup(doc.values, 'loot', 'loot'),
    ...importInventoryGroup(doc.needs, 'essential', 'essential'),
  ];

  // Story (dailyLog + experienceLedger -> journal; lifeKeyEvents -> timelineEvents; journalPeriods -> lifePeriods)
  const journal: JournalEntry[] = [];
  for (const [dateKey, textVal] of Object.entries(dailyLog)) {
    const text = asStr(textVal).trim();
    if (!text) continue;
    const date = normalizeIsoDate(dateKey);
    journal.push({
      id: `journal-daily-${date}`,
      date,
      text,
      kind: 'reflection',
    });
  }
  const ledgerRec = asRecord(doc.experienceLedger);
  const rawLedger = asArray(ledgerRec?.records ?? doc.experienceLedger);
  rawLedger.forEach((item, idx) => {
    const rec = asRecord(item);
    if (!rec) return;
    const text = asStr(rec.text ?? rec.summary ?? rec.title ?? rec.description).trim();
    if (!text) return;
    const rawKind = asStr(rec.kind).trim().toLowerCase();
    const kind: JournalEntry['kind'] =
      rawKind === 'combat' || rawKind === 'combat-log'
        ? 'combat-log'
        : rawKind === 'reflection'
          ? 'reflection'
          : 'experience';
    const chapter = asStr(rec.chapter).trim() || undefined;
    journal.push({
      id: asStr(rec.id) || `journal-exp-${idx + 1}`,
      date: normalizeIsoDate(rec.date ?? rec.at),
      text,
      kind,
      ...(chapter ? { chapter } : {}),
    });
  });
  journal.sort((a, b) => b.date.localeCompare(a.date));

  const rawTimelineEvents = asArray(doc.lifeKeyEvents ?? doc.journalKeyEvents);
  const timelineEvents: TimelineEvent[] = rawTimelineEvents
    .map((item, idx): TimelineEvent | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const title = asStr(rec.title ?? rec.name).trim();
      if (!title) return null;
      const imp = Number(rec.importance);
      return {
        id: asStr(rec.id) || `tl-${idx + 1}`,
        date: normalizeIsoDate(rec.date ?? rec.startDate),
        ...(rec.endDate ? { endDate: normalizeIsoDate(rec.endDate) } : {}),
        title,
        category: normalizeTimelineCategory(rec.category),
        ...(asStr(rec.description ?? rec.desc) ? { description: asStr(rec.description ?? rec.desc) } : {}),
        ...(rec.importance !== undefined && Number.isFinite(imp) ? { importance: imp } : {}),
      };
    })
    .filter((ev): ev is TimelineEvent => ev !== null);

  const rawLifePeriods = asArray(doc.journalPeriods ?? doc.lifePeriods);
  const lifePeriods: LifePeriod[] = rawLifePeriods
    .map((item, idx): LifePeriod | null => {
      const rec = asRecord(item);
      if (!rec) return null;
      const name = asStr(rec.name ?? rec.title).trim();
      if (!name) return null;
      return {
        id: asStr(rec.id) || `period-${idx + 1}`,
        name,
        startDate: normalizeIsoDate(rec.startDate ?? rec.date),
        ...(rec.endDate ? { endDate: normalizeIsoDate(rec.endDate) } : {}),
        category: normalizeTimelineCategory(rec.category),
        ...(asStr(rec.description ?? rec.desc) ? { description: asStr(rec.description ?? rec.desc) } : {}),
      };
    })
    .filter((p): p is LifePeriod => p !== null);

  return {
    version: 2,
    name: asStr(doc.name, 'Adventurer'),
    title: activeTitle,
    level,
    xpTotal,
    xpToNext,
    mainQuest,
    headerConfig: { ...DEFAULT_HEADER_CONFIG },
    ...(lastCheckInAt ? { lastCheckInAt } : {}),
    checkIn,
    checkInHistory,
    skills,
    enemies,
    quests,
    calendarEvents: [],
    inbox,
    rawLog: inbox.map((e) => ({ ...e })),
    xpLog,
    achievements,
    titles,
    allies,
    inventory,
    story: {
      journal,
      timelineEvents,
      lifePeriods,
    },
    activityMenus: structuredClone(DEFAULT_ACTIVITY_MENUS),
  };
}
