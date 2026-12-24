import { describe, expect, it, vi } from 'vitest';
import {
  ByoClaudeAdapter,
  LocalDeterministicTriageAdapter,
  describeSheetOperation,
} from '../adapters/ai';
import { playLevelDing, playXpBubble } from '../adapters/audio';
import { formatEventCountdown, matchQuestToCalendar } from '../adapters/calendar';
import { MemoryStorageAdapter } from '../adapters/storage';
import { mergeSheetWritingIntoDailyCounts } from '../adapters/wordCount';
import { aggregateWordSamples } from '../adapters/wordCountTypes';
import { parsePastedOutlineLines } from '../ui/workbench/InboxBar';
import {
  addJournalEntry,
  addQuest,
  addTimelineEvent,
  adjustSkillMastery,
  appendInboxEntry,
  applySheetOperations,
  equipHeaderScene,
  hitEnemy,
  logActivityChoice,
  recordCheckIn,
  removeInboxEntry,
  reorderInventoryItem,
  setQuestOutcome,
  shiftQuestOccurrence,
  submitInboxOutline,
  togglePinAlly,
  toggleQuestDoneToday,
  upsertAlly,
  upsertInventoryItem,
} from './actions';
import {
  DEFAULT_ACTIVITY_MENUS,
  getCurrentActivity,
  getRecommendedActivities,
  getWindowOccurrenceKey,
  isTimeInWindow,
} from './activityMenu';
import {
  BELT_TIERS,
  getBeltProgress,
  getBeltRank,
  getBeltStyle,
  getEnemyThreatScore,
  getScheduledQuestsForDate,
  getSkillFocusScore,
  getSkillImportanceTier,
  getXpSegments,
  sortEnemiesByThreatPriority,
  sortSkillsByFocusPriority,
} from './belts';
import { importV1ToV2, normalizeV2 } from './importV1';
import { createStarterSheet } from './seedSheet';
import type { XpLogEntry } from './types';

const TODAY = '2026-12-12'; // Saturday (dayOfWeek = 6)

describe('belts & XP segments', () => {
  it('maps mastery thresholds 0/20/45/70/90 to belt ranks and colours', () => {
    expect(getBeltRank(0)).toBe('white');
    expect(getBeltRank(19)).toBe('white');
    expect(getBeltRank(20)).toBe('blue');
    expect(getBeltRank(44)).toBe('blue');
    expect(getBeltRank(45)).toBe('purple');
    expect(getBeltRank(69)).toBe('purple');
    expect(getBeltRank(70)).toBe('brown');
    expect(getBeltRank(89)).toBe('brown');
    expect(getBeltRank(90)).toBe('black');
    expect(getBeltStyle(95).fill).toBe('#c0a040');
    expect(getBeltStyle(95).trim).toBe('#b82828');

    const blueProg = getBeltProgress(30); // 20..45 -> 10/25 = 40%
    expect(blueProg.pctInTier).toBe(40);
    expect(blueProg.toNextBelt).toBe(15);

    expect(getSkillImportanceTier(0)).toBe(1);
    expect(getSkillImportanceTier(20)).toBe(1);
    expect(getSkillImportanceTier(21)).toBe(2);
    expect(getSkillImportanceTier(40)).toBe(2);
    expect(getSkillImportanceTier(60)).toBe(3);
    expect(getSkillImportanceTier(80)).toBe(4);
    expect(getSkillImportanceTier(81)).toBe(5);
    expect(getSkillImportanceTier(100)).toBe(5);
  });

  it('sorts skills by Growth Map focus priority and enemies by Threat Map score', () => {
    const skills = [
      { id: 'a', name: 'Mastered High Imp', importance: 85, mastery: 92 }, // 97.75 + 5.2 = 102.95
      { id: 'b', name: 'Room To Grow', importance: 80, mastery: 20 },      // 92.0 + 52.0 = 144.0
      { id: 'c', name: 'Mid Focus', importance: 70, mastery: 40 },         // 80.5 + 39.0 = 119.5
    ];
    expect(getSkillFocusScore(skills[1])).toBeCloseTo(144);
    expect(sortSkillsByFocusPriority(skills).map((s) => s.id)).toEqual(['b', 'c', 'a']);

    const enemies = [
      { id: 'e1', name: 'Low', priority: 1, rank: 2 as const, hp: 60 },   // 10 + 12 + 15 = 37
      { id: 'e2', name: 'High', priority: 5, rank: 3 as const, hp: 80 },  // 50 + 18 + 20 = 88
      { id: 'e3', name: 'Mid', priority: 4, rank: 4 as const, hp: 40 },   // 40 + 24 + 10 = 74
    ];
    expect(getEnemyThreatScore(enemies[1])).toBeCloseTo(88);
    expect(sortEnemiesByThreatPriority(enemies).map((e) => e.id)).toEqual(['e2', 'e3', 'e1']);
  });

  it('computes earlier, thisWeek, and today XP segments accurately', () => {
    const xpLog: XpLogEntry[] = [
      { id: '1', date: '2026-11-20', amount: 150, reason: 'Old quest', sourceType: 'quest', sourceId: 'q1' },
      { id: '2', date: '2026-12-09', amount: 40, reason: 'Midweek', sourceType: 'quest', sourceId: 'q2' },
      { id: '3', date: TODAY, amount: 25, reason: 'Today quest', sourceType: 'quest', sourceId: 'q3' },
    ];

    const seg = getXpSegments(xpLog, 215, 500, TODAY);
    expect(seg.xpIntoLevel).toBe(215);
    expect(seg.levelSpan).toBe(500);
    expect(seg.today).toBe(25);
    expect(seg.thisWeek).toBe(40);
    expect(seg.earlier).toBe(150);
    expect(seg.pctToday).toBe(5);
    expect(seg.pctThisWeek).toBe(8);
    expect(seg.pctEarlier).toBe(30);
  });
});

describe('domain actions & undo', () => {
  it('awards flat 5 XP once per local day for check-in', () => {
    const sheet = createStarterSheet(TODAY);
    // Starter sheet already has a checkin xp event on TODAY; test on a fresh date.
    const freshDate = '2026-12-13';
    const first = recordCheckIn(sheet, { rest: 82, clarity: 78 }, freshDate, 'Slept well', '2026-12-13T09:15:00.000Z');
    expect(first.xpGained).toBe(5);
    expect(first.sheet.lastCheckInAt).toBe('2026-12-13T09:15:00.000Z');
    expect(first.sheet.checkIn.rest).toBe(82);
    expect(first.sheet.checkInHistory.find((r) => r.date === freshDate)?.note).toBe('Slept well');

    const second = recordCheckIn(first.sheet, { rest: 60 }, freshDate);
    expect(second.xpGained).toBe(0);
    expect(second.sheet.xpTotal).toBe(first.sheet.xpTotal);
    expect(second.sheet.checkIn.rest).toBe(60);
  });

  it('CS-5: a back-dated check-in lands on its date without moving the current bars', () => {
    const sheet = recordCheckIn(createStarterSheet(TODAY), { rest: 70 }, TODAY, undefined, '2026-12-12T09:00:00.000Z').sheet;
    const past = recordCheckIn(sheet, { clarity: 22 }, '2025-06-04', 'Rough day', '2026-12-12T10:00:00.000Z');
    const reading = past.sheet.checkInHistory.find((r) => r.date === '2025-06-04');
    expect(reading?.measures).toEqual({ clarity: 22 });
    expect(reading?.note).toBe('Rough day');
    expect(past.sheet.checkIn).toEqual(sheet.checkIn);
    expect(past.sheet.lastCheckInAt).toBe(sheet.lastCheckInAt);
    expect(past.sheet.checkInHistory.map((r) => r.date)).toEqual([...past.sheet.checkInHistory.map((r) => r.date)].sort());
  });

  it('enforces 1 occurrence = max 1 XP event when toggling quest completion', () => {
    const sheet = createStarterSheet(TODAY);
    const done1 = toggleQuestDoneToday(sheet, 'quest-choir', TODAY);
    expect(done1.xpGained).toBe(25);
    expect(done1.sheet.quests.find((q) => q.id === 'quest-choir')?.completedDates).toContain(TODAY);

    const undone = toggleQuestDoneToday(done1.sheet, 'quest-choir', TODAY);
    expect(undone.xpGained).toBe(0);
    expect(undone.sheet.quests.find((q) => q.id === 'quest-choir')?.completedDates).not.toContain(TODAY);

    const done2 = toggleQuestDoneToday(undone.sheet, 'quest-choir', TODAY);
    expect(done2.xpGained).toBe(0);
    expect(done2.sheet.xpTotal).toBe(done1.sheet.xpTotal);
  });

  it('restores exact state from undoSnapshot', () => {
    const sheet = createStarterSheet(TODAY);
    const added = addQuest(sheet, { kind: 'side', title: 'Pack garden kit', priority: 2 });
    const boosted = adjustSkillMastery(added.sheet, 'skill-alchemist', 50);

    expect(boosted.sheet.quests.some((q) => q.title === 'Pack garden kit')).toBe(true);
    expect(boosted.sheet.skills.find((s) => s.id === 'skill-alchemist')?.mastery).toBe(50);

    // Undo second action restores added state; undo first restores initial sheet.
    expect(boosted.undoSnapshot).toEqual(added.sheet);
    expect(added.undoSnapshot).toEqual(sheet);
  });

  it('drops enemy rank II -> I and refills HP to 100 once; I/0 stays I/0', () => {
    const sheet = createStarterSheet(TODAY);
    // enemy-zombie starts at rank 2, hp 65
    const drop = hitEnemy(sheet, 'enemy-zombie', -80);
    const zombieAfterDrop = drop.sheet.enemies.find((e) => e.id === 'enemy-zombie')!;
    expect(zombieAfterDrop.rank).toBe(1);
    expect(zombieAfterDrop.hp).toBe(100);

    const defeat = hitEnemy(drop.sheet, 'enemy-zombie', -150);
    const zombieAtFloor = defeat.sheet.enemies.find((e) => e.id === 'enemy-zombie')!;
    expect(zombieAtFloor.rank).toBe(1);
    expect(zombieAtFloor.hp).toBe(0);

    const stayZero = hitEnemy(defeat.sheet, 'enemy-zombie', -20);
    const zombieStillZero = stayZero.sheet.enemies.find((e) => e.id === 'enemy-zombie')!;
    expect(zombieStillZero.rank).toBe(1);
    expect(zombieStillZero.hp).toBe(0);
  });

  it('appends immutable rawLog entries alongside inbox and supports triage status updates', () => {
    const sheet = createStarterSheet(TODAY);
    const res1 = appendInboxEntry(sheet, 'Missed choir today, going tomorrow');
    expect(res1.sheet.inbox).toHaveLength(sheet.inbox.length + 1);
    expect(res1.sheet.rawLog).toHaveLength(sheet.rawLog.length + 1);

    const addedId = res1.sheet.inbox[res1.sheet.inbox.length - 1].id;
    const triaged = applySheetOperations(
      res1.sheet,
      [{ type: 'markInboxStatus', entryId: addedId, status: 'triaged', resolutionNote: 'Shifted to Sunday' }],
      TODAY,
    );

    expect(triaged.sheet.inbox.find((e) => e.id === addedId)?.status).toBe('triaged');
    // rawLog entry remains immutable with original pending state and exact text.
    const rawEntry = triaged.sheet.rawLog.find((e) => e.id === addedId);
    expect(rawEntry?.status).toBe('pending');
    expect(rawEntry?.text).toBe('Missed choir today, going tomorrow');
  });

  it('toggles pin-to-sheet across quests, skills, and enemies and surfaces pinned first', () => {
    const sheet = createStarterSheet(TODAY);
    const pinned = applySheetOperations(
      sheet,
      [
        { type: 'togglePin', targetKind: 'quest', id: 'quest-seed-order' },
        { type: 'togglePin', targetKind: 'skill', id: 'skill-bard' },
        { type: 'togglePin', targetKind: 'enemy', id: 'enemy-gargoyle' },
      ],
      TODAY,
    );

    const quests = getScheduledQuestsForDate(pinned.sheet.quests, TODAY, [], 'priority');
    const skills = sortSkillsByFocusPriority(pinned.sheet.skills);
    const enemies = sortEnemiesByThreatPriority(pinned.sheet.enemies);

    expect(quests[0].id).toBe('quest-seed-order');
    expect(skills[0].id).toBe('skill-bard');
    expect(enemies[0].id).toBe('enemy-gargoyle');
    expect(pinned.undoSnapshot).toEqual(sheet);
  });

  it('removes an inbox item while preserving immutable rawLog and supports Undo', () => {
    const sheet = createStarterSheet(TODAY);
    const added = appendInboxEntry(sheet, 'Old pending note');
    const addedId = added.sheet.inbox[added.sheet.inbox.length - 1].id;

    const removed = removeInboxEntry(added.sheet, addedId);
    expect(removed.sheet.inbox.some((e) => e.id === addedId)).toBe(false);
    expect(removed.sheet.rawLog.some((e) => e.id === addedId)).toBe(true);
    expect(removed.undoSnapshot).toEqual(added.sheet);
  });

  it('sets featured achievement and tracks per-measure check-in timestamps', () => {
    const sheet = createStarterSheet(TODAY);
    const achId = sheet.achievements[0].id;
    const feat = applySheetOperations(
      sheet,
      [{ type: 'setFeaturedAchievement', achievementId: achId }],
      TODAY,
    );
    expect(feat.sheet.title).toBe(sheet.achievements[0].title);
    expect(feat.sheet.achievements.find((a) => a.id === achId)?.featured).toBe(true);

    const partial = recordCheckIn(feat.sheet, { clarity: 72 }, '2026-12-13', undefined, '2026-12-13T10:00:00.000Z');
    expect(partial.sheet.measureUpdatedAt?.clarity).toBe('2026-12-13T10:00:00.000Z');
    expect(partial.sheet.measureUpdatedAt?.rest).toBe(feat.sheet.lastCheckInAt);
  });
});

describe('schedule-aware quests & occurrence shifting', () => {
  it('sorts Day Order chronologically and Priority by urgency + GCal boost', () => {
    const sheet = createStarterSheet(TODAY); // Saturday -> includes Mon/Sat choir (17:00, P2, GCal match)
    const dayOrder = getScheduledQuestsForDate(sheet.quests, TODAY, sheet.calendarEvents, 'dayOrder');
    const timed = dayOrder.filter((q) => q.effectiveDueTime);
    expect(timed.map((q) => q.id)).toEqual([
      'quest-planting-plan', // 10:30
      'quest-seedlings',  // 13:00
      'quest-choir',  // 17:00
      'quest-packed-lunch', // 19:30
    ]);

    const priorityOrder = getScheduledQuestsForDate(sheet.quests, TODAY, sheet.calendarEvents, 'priority');
    // P1 with dueTime urgency ranks ahead of undated P1.
    expect(priorityOrder[0].id).toBe('quest-planting-plan');
    expect(priorityOrder[1].id).toBe('main-quest');
    // Choir (P2 + GCal match) ranks ahead of the packed lunch (P2 without GCal).
    const choirIdx = priorityOrder.findIndex((q) => q.id === 'quest-choir');
    const lunchIdx = priorityOrder.findIndex((q) => q.id === 'quest-packed-lunch');
    expect(choirIdx).toBeLessThan(lunchIdx);
  });

  it('shifts a scheduled quest occurrence from today to tomorrow', () => {
    const sheet = createStarterSheet(TODAY);
    const tomorrow = '2026-12-13'; // Sunday (normally NOT in [1,6])

    const shifted = shiftQuestOccurrence(sheet, 'quest-choir', TODAY, tomorrow);
    const todayList = getScheduledQuestsForDate(shifted.sheet.quests, TODAY, [], 'priority');
    const tomorrowList = getScheduledQuestsForDate(shifted.sheet.quests, tomorrow, [], 'priority');

    expect(todayList.some((q) => q.id === 'quest-choir')).toBe(false);
    expect(tomorrowList.some((q) => q.id === 'quest-choir')).toBe(true);
  });
});

describe('importV1ToV2', () => {
  it('converts a synthetic v1 sheet cleanly into canonical SheetV2', () => {
    const syntheticV1 = {
      name: 'Taylor',
      subtitle: 'Learning woodworking & steady mornings',
      level: 3,
      xp: 120,
      xpToNext: 720,
      coreSkills: {
        rest: { score: 70 },
        movement: { score: 62 },
        nutrition: { score: 66 },
        connection: { score: 74 },
      },
      statusSliders: {
        focus: 68,
        energy: 64,
        interest: 72,
        purpose: 75,
      },
      harmonyHistory: [
        { date: '2026-12-01', air: 65, fire: 60, earth: 68, water: 70 },
      ],
      dailyLog: {
        '2026-12-01': 'Built the workbench frame.',
      },
      classes: [
        {
          id: 'mastery-knight',
          name: 'Knight',
          role: 'Tank',
          motto: 'Hold the line',
          skillId: 'sk-knight',
          description: 'Steady boundaries.',
        },
      ],
      skills: [
        {
          id: 'sk-knight',
          name: 'Hold boundaries',
          role: 'Tank',
          classIds: ['mastery-knight'],
          mastery: 48,
          importance: 80,
          whyItMatters: 'Protects evening rest.',
          hardestWhen: 'Saying no to late requests.',
        },
      ],
      enemies: {
        bosses: [
          {
            id: 'boss-drift',
            name: 'LATE NIGHT SCROLLING',
            desc: 'Staying on phone past midnight.',
            creature: { name: 'Mind Flayer' },
            element: 'Fire',
            threatRank: 3,
            hp: 55,
            priority: 1,
            counter: 'Leave charger in kitchen.',
            counterSkill: 'Hold boundaries',
          },
        ],
      },
      mainQuest: {
        title: 'Build Cedar Bookcase',
        description: 'Finish joinery without rushing.',
        whyItMatters: 'Clear living space.',
        doneWhen: 'Oiled and mounted.',
        nextSteps: [{ text: 'Plane side boards' }],
        xpReward: 250,
        progress: 40,
        deadline: '31/12/2026',
      },
      sideQuests: [
        {
          id: 'sq-chisels',
          title: 'Sharpen bench chisels',
          priority: 2,
          progress: 25,
          xpReward: 40,
        },
      ],
      activities: [
        {
          id: 'act-sketch',
          name: 'Morning Sketch',
          priority: 2,
          xpPerUnit: 15,
          daysOfWeek: [1, 3, 5],
        },
      ],
      _xpLog: [
        {
          date: '10/12/2026',
          amount: 15,
          reason: 'Morning Sketch',
          type: 'quest',
          sourceId: 'act-sketch',
          sourceDate: '2026-12-10',
        },
      ],
      inbox: ['Buy linseed oil'],
    };

    const v2 = importV1ToV2(syntheticV1);

    expect(v2.version).toBe(2);
    expect(v2.name).toBe('Taylor');
    expect(v2.title).toBe('Learning woodworking & steady mornings');
    expect(v2.level).toBe(3);
    expect(v2.xpTotal).toBe(500 + 600 + 120);
    expect(v2.xpToNext).toBe(720);
    expect(v2.checkIn.rest).toBe(70);
    expect(v2.checkIn.move).toBe(62);
    expect(v2.checkIn.clarity).toBe(68);
    expect(v2.checkInHistory[0].note).toBe('Built the workbench frame.');
    expect(v2.skills[0]).toMatchObject({
      id: 'sk-knight',
      className: 'Knight',
      classArtKey: 'knight',
      mastery: 48,
      counterEnemyIds: ['boss-drift'],
    });
    expect(v2.enemies[0]).toMatchObject({
      id: 'boss-drift',
      creatureKey: 'mind-flayer',
      element: 'fire',
      rank: 3,
      hp: 55,
      counterSkillIds: ['sk-knight'],
    });
    expect(v2.mainQuest.deadline).toBe('2026-12-31');
    expect(v2.quests.find((q) => q.id === 'act-sketch')?.completedDates).toEqual(['2026-12-10']);
    expect(v2.xpLog[0].date).toBe('2026-12-10');
    expect(v2.rawLog[0].text).toBe('Buy linseed oil');
  });
});

describe('adapters & local triage', () => {
  it('parses natural language triage into schedule shifts and new quests', async () => {
    const sheet = createStarterSheet(TODAY);
    const ai = new LocalDeterministicTriageAdapter(() => TODAY);

    const proposal = await ai.proposeSheetOperations(
      'missed choir today, going tomorrow; add quest Buy twine at 19:45',
      sheet,
    );

    expect(proposal.operations).toHaveLength(2);
    expect(proposal.operations[0]).toEqual({
      type: 'shiftQuestOccurrence',
      questId: 'quest-choir',
      fromDateIso: TODAY,
      toDateIso: '2026-12-13',
    });
    expect(proposal.operations[1]).toMatchObject({
      type: 'addQuest',
      quest: { kind: 'side', title: 'Buy twine', dueTime: '19:45' },
    });

    const applied = applySheetOperations(sheet, proposal.operations, TODAY);
    const tomorrowList = getScheduledQuestsForDate(applied.sheet.quests, '2026-12-13', [], 'dayOrder');
    expect(tomorrowList.some((q) => q.id === 'quest-choir')).toBe(true);
    expect(tomorrowList.some((q) => q.title === 'Buy twine' && q.dueTime === '19:45')).toBe(true);
  });

  it('formats calendar countdowns and supports memory storage & non-browser audio no-ops', async () => {
    const sheet = createStarterSheet(TODAY);
    const event = matchQuestToCalendar(sheet.quests[2], sheet.calendarEvents, TODAY)!;
    expect(event.id).toBe('ev-choir-today');
    expect(formatEventCountdown(event, new Date(`${TODAY}T15:45:00`))).toBe('in 1h 15m');

    const mem = new MemoryStorageAdapter(sheet);
    await mem.incrementPendingEdits();
    expect(await mem.getPendingEditsCount()).toBe(1);
    const loaded = await mem.loadSheet();
    expect(loaded?.name).toBe('Juniper');

    expect(() => {
      playXpBubble();
      playLevelDing();
    }).not.toThrow();
  });

  it('parses skip, daily timed quest, completion, and formats plain-English diffs', async () => {
    const sheet = createStarterSheet(TODAY);
    const ai = new LocalDeterministicTriageAdapter(() => TODAY);

    const proposal = await ai.proposeSheetOperations(
      'skip packed lunch tonight; add daily 20:15 piano; did water seedlings',
      sheet,
    );

    expect(proposal.operations).toHaveLength(3);
    expect(proposal.operations[0]).toEqual({
      type: 'shiftQuestOccurrence',
      questId: 'quest-packed-lunch',
      fromDateIso: TODAY,
      toDateIso: 'skip',
    });
    expect(proposal.operations[1]).toEqual({
      type: 'addQuest',
      quest: { kind: 'regular', title: 'Piano', dueTime: '20:15' },
    });
    expect(proposal.operations[2]).toEqual({
      type: 'setQuestDone',
      done: true,
      questId: 'quest-seedlings',
      dateIso: TODAY,
    });

    expect(describeSheetOperation(proposal.operations[0], sheet)).toEqual(
      expect.stringMatching(/^Skip "Pack tomorrow’s lunch" on [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2,3}$/),
    );
    expect(describeSheetOperation(proposal.operations[1], sheet)).toBe(
      'Add regular quest "Piano" at 20:15',
    );
    expect(describeSheetOperation(proposal.operations[2], sheet)).toBe(
      'Mark "Water the seedlings" complete',
    );

    const applied = applySheetOperations(sheet, proposal.operations, TODAY);
    const todayScheduled = getScheduledQuestsForDate(applied.sheet.quests, TODAY, [], 'dayOrder');
    expect(todayScheduled.some((q) => q.id === 'quest-packed-lunch')).toBe(false);
    expect(todayScheduled.some((q) => q.title === 'Piano' && q.dueTime === '20:15')).toBe(true);
    expect(todayScheduled.find((q) => q.id === 'quest-seedlings')?.doneToday).toBe(true);
  });

  it('parses ByoClaudeAdapter JSON proposal cleanly', async () => {
    const sheet = createStarterSheet(TODAY);
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: [
          {
            type: 'text',
            text: '```json\n{"summary":"Add morning walk","reply":"Added.","operations":[{"type":"addQuest","quest":{"kind":"regular","title":"Morning Walk","dueTime":"07:30"}}]}\n```',
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fakeFetch);

    try {
      const claude = new ByoClaudeAdapter({ apiKey: 'test-key-placeholder' });
      const proposal = await claude.proposeSheetOperations('add morning walk at 7:30', sheet);
      expect(proposal.operations).toHaveLength(1);
      expect(describeSheetOperation(proposal.operations[0], sheet)).toBe(
        'Add regular quest "Morning Walk" at 07:30',
      );
      expect(fakeFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('submits nested Inbox outline as a whole with parentId hierarchy and immutable rawLog snapshots', () => {
    const sheet = createStarterSheet(TODAY);
    const stamp = '2026-12-12T21:10:00.000Z';
    const submitted = submitInboxOutline(
      sheet,
      [
        { id: 'ol-1', text: 'Sport notes', depth: 0 },
        { id: 'ol-2', text: '  ', depth: 1 },
        { id: 'ol-3', text: 'Missed choir today, going tomorrow instead', depth: 1 },
        { id: 'ol-4', text: 'Print lyrics', depth: 2 },
        { id: 'ol-5', text: 'Buy twine', depth: 0 },
      ],
      stamp,
    );

    expect(submitted.entries).toHaveLength(4);
    expect(submitted.entries[0].parentId).toBeUndefined();
    expect(submitted.entries[1].parentId).toBe(submitted.entries[0].id);
    expect(submitted.entries[2].parentId).toBe(submitted.entries[1].id);
    expect(submitted.entries[3].parentId).toBeUndefined();
    expect(submitted.entries.every((e) => e.at === stamp)).toBe(true);

    const nextSheet = submitted.result.sheet;
    expect(nextSheet.inbox.slice(-4)).toEqual(submitted.entries);
    expect(nextSheet.rawLog.slice(-4)).toEqual(submitted.entries);
    expect(nextSheet.rawLog.slice(-4)[0]).not.toBe(nextSheet.inbox.slice(-4)[0]);
  });

  it('applies setTitle and backfills achievements/titles via normalizeV2 and canonical Drive wrapper', () => {
    const starter = createStarterSheet(TODAY);
    const titled = applySheetOperations(starter, [{ type: 'setTitle', title: 'Guardian' }], TODAY);
    expect(titled.sheet.title).toBe('Guardian');

    const legacyV2 = structuredClone(starter) as unknown as Record<string, unknown>;
    delete legacyV2.achievements;
    delete legacyV2.titles;
    const normalized = normalizeV2(legacyV2);
    expect(normalized.achievements).toEqual([]);
    expect(normalized.titles).toContain(starter.title);

    const wrapped = {
      'cs-state-v1': {
        name: 'Test Player',
        level: 4,
        xp: 120,
        xpToNext: 864,
        classes: [{ id: 'the-warlock', name: 'Warlock', skillId: 'sk-1', role: 'DPS' }],
        skills: [{ id: 'sk-1', name: 'Turn pain into power', mastery: 65, importance: 70 }],
        achievements: [{ id: 'ach-1', title: 'First Step', dateUnlocked: '2026-10-10', importance: 1 }],
      },
      'cs-featured-cls-v1': ['the-warlock'],
      'cs-featured-ach-v1': ['ach-1'],
      'cs-xplog-v1': [{ date: '2026-10-10', amount: 50, reason: 'Quest', type: 'quest' }],
    };

    const imported = importV1ToV2(wrapped);
    expect(imported.name).toBe('Test Player');
    expect(imported.title).toBe('Warlock');
    expect(imported.titles).toEqual(['Warlock']);
    expect(imported.achievements).toHaveLength(1);
    expect(imported.achievements[0].featured).toBe(true);
    expect(imported.skills[0].classArtKey).toBe('warlock');
  });
});

describe('CS-22 cross-harness daily word counts', () => {
  it('aggregates daily word samples and merges sheet writing counts', () => {
    const series = aggregateWordSamples(
      {
        antigravity: [{ date: TODAY, words: 4 }],
        claude: [{ date: TODAY, words: 3 }],
        codex: [{ date: TODAY, words: 5 }],
        journal: [{ date: TODAY, words: 6 }],
      },
      ['2026-12-11', TODAY],
    );

    expect(series[0].total).toBe(0);
    expect(series[1].byHarness.antigravity).toBe(4);
    expect(series[1].byHarness.claude).toBe(3);
    expect(series[1].byHarness.codex).toBe(5);
    expect(series[1].byHarness.journal).toBe(6);
    expect(series[1].total).toBe(18);

    const starter = createStarterSheet(TODAY);
    const merged = mergeSheetWritingIntoDailyCounts(series, starter);
    expect(merged[1].total).toBeGreaterThanOrEqual(18);
  });
});

describe('CS-23 Iteration 6 UX & word-count boilerplate filters', () => {
  it('maps belts I-V consistently and logs 3-state quest outcomes without duplicate XP', () => {
    expect(BELT_TIERS.map((b) => b.roman)).toEqual(['I', 'II', 'III', 'IV', 'V']);

    const sheet = createStarterSheet(TODAY);
    const lateRes = setQuestOutcome(sheet, 'quest-choir', TODAY, 'late');
    expect(lateRes.xpGained).toBe(25);
    expect(lateRes.sheet.quests.find((q) => q.id === 'quest-choir')?.completionStatus?.[TODAY]).toBe('late');

    const missedRes = setQuestOutcome(lateRes.sheet, 'quest-choir', TODAY, 'missed');
    expect(missedRes.xpGained).toBe(0);
    const missedQuest = missedRes.sheet.quests.find((q) => q.id === 'quest-choir')!;
    expect(missedQuest.completedDates).not.toContain(TODAY);
    expect(missedQuest.completionStatus?.[TODAY]).toBe('missed');

    const backOnTime = setQuestOutcome(missedRes.sheet, 'quest-choir', TODAY, 'on_time');
    expect(backOnTime.xpGained).toBe(0); // XP already awarded once for TODAY
    expect(backOnTime.sheet.quests.find((q) => q.id === 'quest-choir')?.completedDates).toContain(TODAY);
  });

  it('parses multi-line Dynalist/Markdown pastes into nested Inbox bullets', () => {
    const single = parsePastedOutlineLines('Single line only', 0);
    expect(single).toBeNull();

    const pasted = parsePastedOutlineLines('- Parent thought\n  - Child detail\n    - Grandchild\n- Second root', 0);
    expect(pasted).toEqual([
      { text: 'Parent thought', depth: 0 },
      { text: 'Child detail', depth: 1 },
      { text: 'Grandchild', depth: 2 },
      { text: 'Second root', depth: 0 },
    ]);
  });
});

describe('CS-24 Allies, Inventory, Story & v1 migration preservation', () => {
  it('supports ally upserts, header pinning, and exclusive header scene equipping', () => {
    const starter = createStarterSheet(TODAY);
    const addedFamiliar = upsertAlly(starter, {
      id: 'ally-owl',
      name: 'Barn Owl',
      kind: 'familiar',
      artKey: 'OwlBarn',
      description: 'Night watch companion.',
    });
    expect(addedFamiliar.sheet.allies.some((a) => a.id === 'ally-owl')).toBe(true);

    const updatedFamiliar = upsertAlly(addedFamiliar.sheet, {
      id: 'ally-owl',
      name: 'Barn Owl (Bonded)',
      kind: 'familiar',
      artKey: 'OwlBarn',
      description: 'Updated description.',
    });
    expect(updatedFamiliar.sheet.allies.find((a) => a.id === 'ally-owl')?.name).toBe(
      'Barn Owl (Bonded)',
    );

    const pinned = togglePinAlly(updatedFamiliar.sheet, 'ally-owl');
    expect(pinned.sheet.allies.find((a) => a.id === 'ally-owl')?.pinnedToHeader).toBe(true);
    const unpinned = togglePinAlly(pinned.sheet, 'ally-owl');
    expect(unpinned.sheet.allies.find((a) => a.id === 'ally-owl')?.pinnedToHeader).toBe(false);

    const withScenes = upsertAlly(
      upsertAlly(unpinned.sheet, {
        id: 'scene-obs',
        name: 'Moonlit Observatory',
        kind: 'scene',
        artKey: 'moonlit-observatory',
        description: 'Quiet desk under glass dome.',
      }).sheet,
      {
        id: 'scene-hearth',
        name: 'Hearth Tavern',
        kind: 'scene',
        artKey: 'hearth-tavern',
        description: 'Warm firelight.',
      },
    ).sheet;

    const eq1 = equipHeaderScene(withScenes, 'scene-obs');
    expect(eq1.sheet.allies.find((a) => a.id === 'scene-obs')?.equippedScene).toBe(true);

    const eq2 = equipHeaderScene(eq1.sheet, 'scene-hearth');
    expect(eq2.sheet.allies.find((a) => a.id === 'scene-obs')?.equippedScene).toBe(false);
    expect(eq2.sheet.allies.find((a) => a.id === 'scene-hearth')?.equippedScene).toBe(true);

    const cleared = equipHeaderScene(eq2.sheet, null);
    expect(cleared.sheet.allies.some((a) => a.equippedScene)).toBe(false);
  });

  it('upserts and reorders inventory items within kind and logs journal & timeline events', () => {
    const starter = { ...createStarterSheet(TODAY), inventory: [] };
    const inv1 = upsertInventoryItem(starter, {
      id: 'loot-a',
      kind: 'loot',
      name: 'Honesty',
      description: 'Speak plainly.',
      priority: 1,
      alignment: 120, // clamps to 100
    });
    const inv2 = upsertInventoryItem(inv1.sheet, {
      id: 'loot-b',
      kind: 'loot',
      name: 'Playfulness',
      description: 'Keep things light.',
      priority: 2,
      alignment: 72,
    });
    expect(inv2.sheet.inventory.find((i) => i.id === 'loot-a')?.alignment).toBe(100);

    const reordered = reorderInventoryItem(inv2.sheet, 'loot-b', 'up');
    const lootsAfter = reordered.sheet.inventory
      .filter((i) => i.kind === 'loot')
      .sort((a, b) => a.priority - b.priority);
    expect(lootsAfter.map((i) => i.id)).toEqual(['loot-b', 'loot-a']);

    const withJournal = addJournalEntry(reordered.sheet, {
      date: TODAY,
      text: 'Held boundaries after training.',
      kind: 'reflection',
      chapter: 'Winter Arc',
    });
    expect(withJournal.sheet.story.journal.at(-1)).toMatchObject({
      date: TODAY,
      text: 'Held boundaries after training.',
      kind: 'reflection',
      chapter: 'Winter Arc',
    });

    const withTimeline = addTimelineEvent(withJournal.sheet, {
      date: '2026-10-01',
      title: 'Started Character Sheet v2',
      category: 'pursuits',
      importance: 2,
    });
    expect(withTimeline.sheet.story.timelineEvents.at(-1)).toMatchObject({
      date: '2026-10-01',
      title: 'Started Character Sheet v2',
      category: 'pursuits',
    });
  });

  it('preserves legacy gratitude.entries, values, needs, dailyLog, lifeKeyEvents, and journalPeriods in importV1ToV2', () => {
    const v1 = {
      name: 'Alex',
      level: 2,
      xp: 50,
      xpToNext: 600,
      gratitude: {
        entries: [
          {
            id: 'fox-1',
            name: 'Red Fox',
            artKey: 'FoxRed',
            note: 'Spotted on early walk.',
            date: '2026-11-04',
          },
          {
            id: 'obs-1',
            name: 'Moonlit Observatory',
            kind: 'scene',
            artKey: 'moonlit-observatory',
            description: 'Calm study room.',
          },
        ],
        equipped: {
          headerAllies: ['fox-1'],
          scene: 'obs-1',
        },
      },
      values: [
        { id: 'val-1', name: 'Craftsmanship', description: 'Care in the details', priority: 1, alignment: 84 },
      ],
      needs: [
        { id: 'need-1', name: 'Deep Sleep', description: '8 hours dark room', priority: 1 },
      ],
      dailyLog: {
        '2026-12-05': 'Good singing and a long lunch.',
      },
      lifeKeyEvents: [
        { id: 'ke-1', date: '2025-05-01', title: 'Moved flat', category: 'foundation', importance: 1 },
      ],
      journalPeriods: [
        { id: 'jp-1', name: 'London Build Era', startDate: '2025-05-01', endDate: '2026-12-12', category: 'work' },
      ],
    };

    const v2 = importV1ToV2(v1);
    expect(v2.allies.find((a) => a.id === 'fox-1')).toMatchObject({
      kind: 'familiar',
      pinnedToHeader: true,
      meaningfulDate: '2026-11-04',
    });
    expect(v2.allies.find((a) => a.id === 'obs-1')).toMatchObject({
      kind: 'scene',
      equippedScene: true,
    });
    expect(v2.inventory.find((i) => i.id === 'val-1')).toMatchObject({
      kind: 'loot',
      alignment: 84,
    });
    expect(v2.inventory.find((i) => i.id === 'need-1')).toMatchObject({
      kind: 'essential',
    });
    expect(v2.story.journal).toContainEqual({
      id: 'journal-daily-2026-12-05',
      date: '2026-12-05',
      text: 'Good singing and a long lunch.',
      kind: 'reflection',
    });
    expect(v2.story.timelineEvents).toContainEqual({
      id: 'ke-1',
      date: '2025-05-01',
      title: 'Moved flat',
      category: 'foundation',
      importance: 1,
    });
    expect(v2.story.lifePeriods).toContainEqual({
      id: 'jp-1',
      name: 'London Build Era',
      startDate: '2025-05-01',
      endDate: '2026-12-12',
      category: 'work',
    });
  });
});

describe('CS-25 Activity Menu windows & zero-XP choice logging', () => {
  it('handles overnight wrap windows and daysOfWeek across midnight', () => {
    const sat2315 = new Date(2026, 11, 12, 23, 15); // Saturday 23:15
    const sun0130 = new Date(2026, 11, 13, 1, 30); // Sunday 01:30 (Saturday overnight leg)
    const sat1400 = new Date(2026, 11, 12, 14, 0); // Saturday 14:00
    const sun2315 = new Date(2026, 11, 13, 23, 15); // Sunday 23:15
    const mon0130 = new Date(2026, 11, 14, 1, 30); // Monday 01:30 (Sunday overnight leg)

    expect(isTimeInWindow(sat2315, '22:30', '04:00')).toBe(true);
    expect(isTimeInWindow(sun0130, '22:30', '04:00')).toBe(true);
    expect(isTimeInWindow(sat1400, '22:30', '04:00')).toBe(false);

    // Constrained to Saturday night (day 6): active Sat 23:15 and Sun 01:30, inactive Sun 23:15 and Mon 01:30.
    expect(isTimeInWindow(sat2315, '22:30', '04:00', [6])).toBe(true);
    expect(isTimeInWindow(sun0130, '22:30', '04:00', [6])).toBe(true);
    expect(isTimeInWindow(sun2315, '22:30', '04:00', [6])).toBe(false);
    expect(isTimeInWindow(mon0130, '22:30', '04:00', [6])).toBe(false);
  });

  it('keys an overnight window occurrence by the night it opened, so dismissals survive midnight', () => {
    const win = { id: 'night-winddown', startTime: '22:30', endTime: '04:00' };
    expect(getWindowOccurrenceKey(win, new Date(2026, 11, 12, 22, 35))).toBe('night-winddown-2026-12-12');
    expect(getWindowOccurrenceKey(win, new Date(2026, 11, 13, 0, 5))).toBe('night-winddown-2026-12-12');
    expect(getWindowOccurrenceKey(win, new Date(2026, 11, 13, 22, 31))).toBe('night-winddown-2026-12-13');
    const day = { id: 'lunch', startTime: '12:00', endTime: '13:00' };
    expect(getWindowOccurrenceKey(day, new Date(2026, 11, 13, 12, 30))).toBe('lunch-2026-12-13');
  });

  it('tracks the current activity until its planned time runs out, and recommends open-window picks', () => {
    const starter = createStarterSheet(TODAY);
    const sheet = { ...starter, activityMenus: DEFAULT_ACTIVITY_MENUS };
    const at2040 = new Date(2026, 11, 12, 20, 40);
    const res = logActivityChoice(sheet, 'night-winddown', 'Read something', TODAY, at2040);

    const at2045 = new Date(2026, 11, 12, 20, 45);
    const cur = getCurrentActivity(res.sheet.story.journal, at2045);
    expect(cur?.title).toBe('Read something');
    expect(cur?.remainingFraction).toBeCloseTo(15 / 20, 5); // planned for 20m
    expect(getCurrentActivity(res.sheet.story.journal, new Date(2026, 11, 12, 21, 0))).toBeNull();

    expect(getRecommendedActivities(sheet.activityMenus, at2045).map((r) => r.item.title)).toContain('Read something');
    expect(getRecommendedActivities(sheet.activityMenus, new Date(2026, 11, 12, 14, 0))).toEqual([]);
  });

  it('logs an activity menu choice into story.journal with 0 XP', () => {
    const starter = createStarterSheet(TODAY);
    const res = logActivityChoice(starter, 'night-winddown', 'Read something', TODAY);
    expect(res.xpGained).toBe(0);
    expect(res.sheet.xpTotal).toBe(starter.xpTotal);
    expect(res.sheet.story.journal.at(-1)).toMatchObject({
      date: TODAY,
      text: 'Evening ideas: Read something',
    });
  });
});

describe('CS-70 upgraded LocalDeterministicTriageAdapter', () => {
  const adapter = new LocalDeterministicTriageAdapter(() => TODAY);

  it('creates quests with priority, dueDate, dueTime, recurrence, and notes', async () => {
    const sheet = createStarterSheet(TODAY);
    const res1 = await adapter.proposeSheetOperations(
      'add p1 quest Fix roof tomorrow at 09:00 note: check flashing',
      sheet,
    );
    expect(res1.operations).toEqual([
      {
        type: 'addQuest',
        quest: {
          kind: 'side',
          title: 'Fix roof',
          priority: 1,
          dueDate: '2026-12-13',
          dueTime: '09:00',
          notes: 'check flashing',
        },
      },
    ]);

    const res2 = await adapter.proposeSheetOperations(
      'add quest Stretch routine every weekday at 08:30 p2',
      sheet,
    );
    expect(res2.operations[0]).toMatchObject({
      type: 'addQuest',
      quest: {
        kind: 'side',
        title: 'Stretch routine',
        priority: 2,
        dueTime: '08:30',
        recurrence: { freq: 'weekly', weekdays: [1, 2, 3, 4, 5] },
      },
    });
  });

  it('supports quest edit, rename, note, delete, pin, and uncomplete', async () => {
    const starter = createStarterSheet(TODAY);
    const sheet = { ...starter, quests: starter.quests.map((q) => (q.id === 'quest-packed-lunch' ? { ...q, completedDates: [TODAY] } : q)) };
    const editRes = await adapter.proposeSheetOperations(
      'edit Draft planting plan p2 tomorrow at 14:00 note: start with beans',
      sheet,
    );
    expect(editRes.operations).toEqual([
      {
        type: 'updateQuest',
        questId: 'quest-planting-plan',
        patch: {
          priority: 2,
          dueDate: '2026-12-13',
          dueTime: '14:00',
          notes: 'start with beans',
        },
      },
    ]);

    const renameRes = await adapter.proposeSheetOperations(
      'rename quest Draft planting plan to Finish planting plan',
      sheet,
    );
    expect(renameRes.operations).toEqual([
      { type: 'updateQuest', questId: 'quest-planting-plan', patch: { title: 'Finish planting plan' } },
    ]);

    const delRes = await adapter.proposeSheetOperations('delete quest Draft planting plan', sheet);
    expect(delRes.operations).toEqual([{ type: 'removeQuest', questId: 'quest-planting-plan' }]);

    const pinRes = await adapter.proposeSheetOperations('pin skill knight', sheet);
    expect(pinRes.operations).toEqual([{ type: 'togglePin', targetKind: 'skill', id: 'skill-knight' }]);

    const uncheckRes = await adapter.proposeSheetOperations('uncheck Pack tomorrow’s lunch', sheet);
    expect(uncheckRes.operations).toEqual([
      { type: 'setQuestDone', questId: 'quest-packed-lunch', done: false, dateIso: TODAY },
    ]);
  });

  it('supports skill mastery, skill motto, enemy hit/heal/set HP, and check-in aliases', async () => {
    const sheet = createStarterSheet(TODAY);
    const skillSet = await adapter.proposeSheetOperations('knight mastery 70%', sheet);
    expect(skillSet.operations).toEqual([
      { type: 'adjustSkillMastery', skillId: 'skill-knight', mastery: 70 },
    ]);

    const skillBoost = await adapter.proposeSheetOperations('raise pathfinder by 5', sheet);
    expect(skillBoost.operations).toEqual([
      { type: 'adjustSkillMastery', skillId: 'skill-pathfinder', mastery: 79 },
    ]);

    const mottoRes = await adapter.proposeSheetOperations('set knight motto: Hold the line', sheet);
    expect(mottoRes.operations).toEqual([
      { type: 'updateSkillInfo', skillId: 'skill-knight', patch: { motto: 'Hold the line' } },
    ]);

    const enemyRes = await adapter.proposeSheetOperations(
      'hit seed catalogue -25; heal lost afternoons 15; perfect rows hp to 40',
      sheet,
    );
    expect(enemyRes.operations).toEqual([
      { type: 'hitEnemy', enemyId: 'enemy-werewolf', deltaHp: -25 },
      { type: 'hitEnemy', enemyId: 'enemy-zombie', deltaHp: 15 },
      { type: 'hitEnemy', enemyId: 'enemy-hydra', deltaHp: -40 },
    ]);

    const checkInRes = await adapter.proposeSheetOperations(
      'sleep 80, movement 65, food 60, focus 85, mindset 75, social 55 note: solid day',
      sheet,
    );
    expect(checkInRes.operations).toEqual([
      {
        type: 'checkIn',
        only: true,
        patch: {
          rest: 80,
          move: 65,
          nourish: 60,
          clarity: 85,
          health: 75,
          connection: 55,
        },
        note: 'solid day',
        dateIso: TODAY,
      },
    ]);
  });
});

