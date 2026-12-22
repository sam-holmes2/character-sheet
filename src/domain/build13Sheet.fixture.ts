/** One of everything v2.0.0-build.13 stored for a made-up player. Keep it as it is: installed phones hold this. */
export const build13Sheet = {
  "version": 2,
  "name": "Mira",
  "title": "Made-up tester",
  "level": 9,
  "xpTotal": 9598,
  "xpToNext": 2150,
  "mainQuest": {
    "title": "Get my evenings back while settling into the new job",
    "description": "Finish work at the agreed time on two ch",
    "whyItMatters": "Steve likes his new job and wants a life outside it too.",
    "doneWhen": "Keep two work-free evenings each week fo",
    "nextStep": "Agree the two evenings and the handover.",
    "progress": 25,
    "xpReward": 500,
    "deadline": "2026-10-11"
  },
  "headerConfig": {
    "sliderMode": 4,
    "showTimer": true,
    "showClass": true,
    "showAlly": false,
    "showEnemy": false,
    "showTitle": true,
    "checkInCadenceHours": 4,
    "backdropTheme": "forest",
    "avatarSkillId": "steve-skill-barbarian"
  },
  "lastCheckInAt": "2026-09-19T12:00:00.000Z",
  "checkIn": {
    "rest": 77,
    "move": 70,
    "nourish": 74,
    "care": 83,
    "clarity": 79,
    "energy": 54,
    "health": 39,
    "connection": 82
  },
  "checkInHistory": [
    {
      "date": "2026-09-13",
      "measures": {
        "rest": 44,
        "clarity": 43,
        "move": 76,
        "energy": 74,
        "nourish": 42,
        "health": 34,
        "care": 64,
        "connection": 81
      },
      "note": "I shared three photographs from the cour"
    }
  ],
  "skills": [
    {
      "id": "steve-skill-barbarian",
      "name": "Do the hard thing",
      "className": "Barbarian",
      "classArtKey": "barbarian",
      "role": "DPS",
      "mastery": 64,
      "importance": 79,
      "momentumDelta": 0,
      "description": "Take a worthwhile step towards something",
      "motto": "do the scary thing",
      "benefits": [
        "Taking a worthwhile uncomfortable step,"
      ],
      "dangers": [
        "When beginning feels worse than imaginin"
      ],
      "counterEnemyIds": [
        "cs-putting-off-the-difficult-conversation",
        "cs-keeping-the-unwelcome-fact-out-of-view"
      ],
      "pinned": true
    }
  ],
  "enemies": [
    {
      "id": "cs-reading-silence-as-a-bad-sign",
      "name": "COMPARING YOUR LIFE WITH OTHERS' HIGHLIGHTS",
      "creatureKey": "beholder",
      "element": "water",
      "rank": 3,
      "hp": 74,
      "priority": 5,
      "desc": "Other people's photos, trips or job titl",
      "counter": "Notice the comparison and name what you",
      "counterSkillIds": [
        "steve-skill-rogue"
      ],
      "pinned": true
    }
  ],
  "quests": [
    {
      "id": "walking",
      "kind": "regular",
      "title": "Walk",
      "priority": 4,
      "progress": 0,
      "xpReward": 1,
      "dueTime": "13:00",
      "completedDates": [
        "2026-03-24",
        "2026-03-26"
      ],
      "whyItMatters": "A walk helps Steve step away from his de",
      "recurrence": {
        "freq": "daily",
        "interval": 1,
        "anchor": "2026-03-25",
        "text": "every day"
      },
      "nextDue": "2026-12-22",
      "leadMinutes": 480,
      "completionStatus": {
        "2026-09-19": "missed"
      }
    }
  ],
  "calendarEvents": [],
  "inbox": [],
  "rawLog": [],
  "xpLog": [
    {
      "id": "xp-imp-6",
      "date": "2026-09-19",
      "amount": 30,
      "reason": "Adjusted Instead of Restarting achievement",
      "sourceType": "import",
      "sourceId": "short-session-restart"
    }
  ],
  "achievements": [
    {
      "id": "protected-free-evenings",
      "title": "Asked for the Evenings Back",
      "date": "2026-09-10",
      "description": "Agreed two work-free evenings with a cle",
      "importance": 84,
      "featured": true
    }
  ],
  "titles": [
    "Knight",
    "Guardian"
  ],
  "allies": [
    {
      "id": "steve-gratitude-library",
      "name": "A quiet corner",
      "kind": "scene",
      "artKey": "legacy-library-grounded-v5",
      "description": "I appreciate a calm place to read where",
      "meaningfulDate": "2026-09-13",
      "equippedScene": true,
      "claimedAt": "2026-09-13T12:00:00.000Z"
    }
  ],
  "inventory": [
    {
      "id": "essential-1",
      "kind": "essential",
      "name": "Time of My Own",
      "description": "Enough room outside work for health, interests and people.",
      "priority": 1,
      "alignment": 38
    }
  ],
  "story": {
    "journal": [
      {
        "id": "journal-daily-2026-09-13",
        "date": "2026-09-13",
        "text": "I shared three photographs from the cour",
        "kind": "reflection"
      }
    ],
    "timelineEvents": [
      {
        "id": "le-2026-09-10-1uek7ez",
        "date": "2026-09-10",
        "title": "Agreed earlier finishes",
        "category": "foundation",
        "lane": "Home",
        "description": "Agreed two work-free evenings and a clea"
      }
    ],
    "lifePeriods": [
      {
        "id": "lp-2019-03-01-1385bmj",
        "name": "Photography walks and local gigs",
        "startDate": "2019-03-01",
        "endDate": "2023-12-31",
        "category": "pursuits",
        "lane": "Hobbies",
        "description": "Steve took photographs on his phone and"
      }
    ]
  },
  "activityMenus": [
    {
      "id": "night-winddown",
      "title": "No-Screen Wind-Down",
      "subtitle": "After 10:30pm — step away from screens",
      "startTime": "22:30",
      "endTime": "04:00",
      "enabled": true,
      "autoPopup": true,
      "activities": [
        {
          "id": "act-painting",
          "title": "Sketching or Craft",
          "note": "Pencil, watercolour or hands-on craft",
          "durationMins": 25
        }
      ]
    }
  ],
  "modeLog": [
    {
      "mode": "Rest",
      "startedAt": "2026-09-19T11:45:00.000Z",
      "source": "auto",
      "gap": true
    }
  ],
  "workoutLog": [
    {
      "id": "steve-wo-3",
      "day": "pull",
      "date": "2026-08-29",
      "startedAt": "2026-08-29T18:10:00.000Z",
      "finishedAt": "2026-08-29T18:34:00.000Z",
      "entries": [
        {
          "key": "pull:backpack-rows",
          "name": "Backpack rows",
          "section": "main",
          "done": true,
          "weight": "10kg",
          "reps": "12, 10, 10"
        }
      ],
      "note": "Kept the session short and clean."
    }
  ]
};
