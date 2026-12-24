import { BASE_LEVEL_XP } from './belts';
import { createDefaultCheckIn, DEFAULT_HEADER_CONFIG, type SheetV2 } from './types';

/** Clean blank-slate starter sheet for new installs before Drive sync or JSON import. */
export function createBlankSheet(_todayIso?: string): SheetV2 {
  return {
    version: 2,
    name: 'Adventurer',
    title: '',
    level: 1,
    xpTotal: 0,
    xpToNext: BASE_LEVEL_XP,
    mainQuest: {
      title: '',
      description: '',
      whyItMatters: '',
      doneWhen: '',
      nextStep: '',
      progress: 0,
      xpReward: 100,
    },
    headerConfig: { ...DEFAULT_HEADER_CONFIG },
    checkIn: createDefaultCheckIn(),
    checkInHistory: [],
    skills: [],
    enemies: [],
    quests: [],
    calendarEvents: [],
    inbox: [],
    rawLog: [],
    xpLog: [],
    achievements: [],
    titles: [],
    allies: [],
    inventory: [],
    story: {
      journal: [],
      timelineEvents: [],
      lifePeriods: [],
    },
    activityMenus: [],
  };
}

/** True only for an unmodified blank Adventurer starter sheet (safe to swap for a demo boot). */
export function isUntouchedBlankSheet(s: SheetV2): boolean {
  return (
    s.name === 'Adventurer' &&
    !s.title.trim() &&
    s.level === 1 &&
    s.xpTotal === 0 &&
    !s.lastCheckInAt &&
    !s.mainQuest.title.trim() &&
    !s.mainQuest.description?.trim() &&
    !s.mainQuest.nextStep?.trim() &&
    s.checkInHistory.length === 0 &&
    !s.retiredSkills?.length &&
    s.skills.length === 0 &&
    s.enemies.length === 0 &&
    s.quests.length === 0 &&
    s.inbox.length === 0 &&
    s.rawLog.length === 0 &&
    s.xpLog.length === 0 &&
    s.achievements.length === 0 &&
    s.allies.length === 0 &&
    s.inventory.length === 0 &&
    s.story.journal.length === 0 &&
    s.story.timelineEvents.length === 0 &&
    s.story.lifePeriods.length === 0 &&
    // At night the app logs Sleep by itself, which is nothing they did.
    !s.modeLog?.some((m) => m.source === 'manual') &&
    !(s.restLog?.length) &&
    !(s.workoutLog?.length) &&
    !(s.workoutPlan?.workouts?.length) &&
    Object.values(s.checkIn).every((v) => v === 50)
  );
}
