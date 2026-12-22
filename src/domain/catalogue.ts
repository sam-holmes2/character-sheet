// Edit shared archetypes here only. Sheet data owns progress, notes and individual examples.
// Definitions are verbatim from the December 2026 Character Sheet glossary (class:* and boss:*).
// Actions and mottos come from the stock classes with later roster decisions applied.
// Stable art keys survive renames. Golem has a supporting link only since Druid retired.
export const CORE_CLASSES = [
  {
    classArtKey: "knight",
    className: "Knight",
    trait: "Integrity",
    role: "Tank",
    name: "Stand by your principles",
    description: "Live by the values and principles you have chosen, bringing your actions into line with what you believe is right.",
    motto: "Live by the code"
  },
  {
    classArtKey: "guardian",
    className: "Guardian",
    trait: "Protection",
    role: "Tank",
    name: "Protect what matters",
    description: "Set and uphold boundaries, and take practical action to protect people’s safety, space and chosen commitments, including your own.",
    motto: "I've got you"
  },
  {
    classArtKey: "monk",
    className: "Monk",
    trait: "Patience",
    role: "Tank",
    name: "Stay with discomfort",
    description: "Give a moment, a feeling or a difficult process time to unfold without forcing an immediate resolution.",
    motto: "Stay with it"
  },
  {
    classArtKey: "paladin",
    className: "Paladin",
    trait: "Faith",
    role: "Tank",
    name: "Carry on from faith alone",
    description: "Give a worthwhile possibility a chance without requiring certainty that it will work out.",
    motto: "Faith is my shield"
  },
  {
    classArtKey: "hunter",
    className: "Hunter",
    trait: "Focus",
    role: "DPS",
    name: "Pursue the highest-value target",
    description: "Keep your attention and effort on a chosen aim, returning to it when distractions pull you away.",
    motto: "Stay on the trail"
  },
  {
    classArtKey: "barbarian",
    className: "Barbarian",
    trait: "Courage",
    role: "DPS",
    name: "Do the scary thing",
    description: "Face something that frightens you and take the difficult step despite that fear.",
    motto: "do the scary thing"
  },
  {
    classArtKey: "rogue",
    className: "Rogue",
    trait: "Autonomy",
    role: "DPS",
    name: "Trust what you want",
    description: "Make choices that reflect your own wants, even when self-judgment or pressure from others makes that uncomfortable.",
    motto: "Want what you want"
  },
  {
    classArtKey: "warlock",
    className: "Warlock",
    trait: "Discipline",
    role: "DPS",
    name: "Turn pain into power",
    description: "Accept difficulty now for something you believe will be worth it later.",
    motto: "Pain is fuel"
  },
  {
    classArtKey: "alchemist",
    className: "Alchemist",
    trait: "Transformation",
    role: "DPS",
    name: "Change the conditions",
    description: "Change the conditions around a problem so a different outcome becomes possible.",
    motto: "Change the formula"
  },
  {
    classArtKey: "wizard",
    className: "Wizard",
    trait: "Knowledge",
    role: "Lead",
    name: "Act on what you know",
    description: "Learn from information and explanations, connect ideas, and build a clearer understanding of how things work.",
    motto: "Knowing is for doing"
  },
  {
    classArtKey: "engineer",
    className: "Engineer",
    trait: "Ingenuity",
    role: "DPS",
    name: "Build and improve systems",
    description: "Build tools, methods and systems that solve a problem or make life work better.",
    motto: "If it works, it works"
  },
  {
    classArtKey: "artist",
    className: "Artist",
    trait: "Creativity",
    role: "DPS",
    name: "Express yourself honestly",
    description: "Give your imagination, feelings and perspective a form that can be experienced.",
    motto: "Let yourself be seen"
  },
  {
    classArtKey: "summoner",
    className: "Summoner",
    trait: "Collaboration",
    role: "Support",
    name: "Recruit support",
    description: "Ask for and receive help, bring people’s strengths together, and contribute to shared efforts.",
    motto: "Faster alone, further together"
  },
  {
    classArtKey: "healer",
    className: "Healer",
    trait: "Compassion",
    role: "Support",
    name: "Give someone what they need",
    description: "Listen for what someone needs and respond with care, including when that someone is you.",
    motto: "What do you need?"
  },
  {
    classArtKey: "bard",
    className: "Bard",
    trait: "Appreciation",
    role: "Support",
    name: "Celebrate what's good enough",
    description: "Notice what is already good, worthwhile or meaningful, and let it count.",
    motto: "Good enough is worth a song"
  },
  {
    classArtKey: "shaman",
    className: "Shaman",
    trait: "Wisdom",
    role: "Support",
    name: "Listen to understand",
    description: "Listen carefully to feelings and experience, your own or someone else’s, to understand what matters and what is needed.",
    motto: "Hear what matters"
  },
  {
    classArtKey: "pathfinder",
    className: "Pathfinder",
    trait: "Foresight",
    role: "Lead",
    name: "Plan the way ahead",
    description: "Turn an aim into a workable route, looking ahead to steps, obstacles and possible alternatives.",
    motto: "Chart the route"
  },
  {
    classArtKey: "mediator",
    className: "Herald",
    trait: "Diplomacy",
    role: "Lead",
    name: "Negotiate needs openly",
    description: "Bring needs and perspectives into the open and work toward an agreement people can understand.",
    motto: "Room for both"
  },
  {
    classArtKey: "captain",
    className: "Captain",
    trait: "Decisiveness",
    role: "Lead",
    name: "Make the call, even when uncertain",
    description: "Choose between available options, commit to a direction and take responsibility for the decision.",
    motto: "Take the helm"
  },
  {
    classArtKey: "illusionist",
    className: "Illusionist",
    trait: "Perspective",
    role: "Tank",
    name: "Reframe the situation",
    description: "Examine the meaning you give a situation and explore other ways to understand it.",
    motto: "See another way"
  },
  {
    classArtKey: "jester",
    className: "Jester",
    trait: "Playfulness",
    role: "Support",
    name: "Play freely",
    description: "Make room for harmless play, humour and experimentation without needing to impress or produce something useful.",
    motto: "Take it lightly"
  }
] as const;

// Retired stock class titles. Hidden from title choices once no active skill has that class;
// the saved titles list keeps them. Watcher folded into Monk.
export const RETIRED_STOCK_TITLES: readonly string[] = ["Watcher"];

export const CORE_BESTIARY = [
  {
    creatureKey: "zombie",
    name: "INATTENTION",
    desc: "Puts you on autopilot, so you miss what's happening or lose track of what you meant to do.",
    element: "air",
    counterClass: "monk",
    counterPriority: "main",
    counter: "Awareness can reveal a lapse so attention has somewhere to return."
  },
  {
    creatureKey: "ghost",
    name: "RUMINATION",
    desc: "Haunts you with the same thoughts about what happened or what might happen, without helping you understand or decide.",
    element: "air",
    counterClass: "monk",
    counterPriority: "main",
    counter: "Awareness can recognise a repeated thought without needing another replay."
  },
  {
    creatureKey: "gargoyle",
    name: "VIGILANCE",
    desc: "Keeps you watching for trouble and checking again, even when another check won't help.",
    element: "air",
    counterClass: "captain",
    counterPriority: "main",
    counter: "A decision can set a reasonable limit on further checking."
  },
  {
    creatureKey: "werewolf",
    name: "COMPULSION",
    desc: "Drives you to act on urges you wanted to resist, causing harm or regret.",
    element: "fire",
    counterClass: "warlock",
    counterPriority: "main",
    counter: "Discipline can support a chosen response through the discomfort of an urge."
  },
  {
    creatureKey: "wraith",
    name: "AVOIDANCE",
    desc: "Leaving a difficult step for later rather than engaging with it.",
    element: "fire",
    counterClass: "barbarian",
    counterPriority: "main",
    counter: "Courage can turn an avoided difficulty into an action worth attempting."
  },
  {
    creatureKey: "basilisk",
    name: "DECEPTION",
    desc: "Hides or twists the facts to give other people a false picture.",
    element: "fire",
    counterClass: "barbarian",
    counterPriority: "main",
    counter: "Honesty gives a concealed or distorted fact a clear place in the conversation."
  },
  {
    creatureKey: "vampire",
    name: "EXPLOITATION",
    desc: "Drains you or other people for what they can give, ignoring needs and limits.",
    element: "fire",
    counterClass: "healer",
    counterPriority: "main",
    counter: "Compassion brings the needs of the person being used back into view."
  },
  {
    creatureKey: "mind-flayer",
    name: "CONTROL",
    desc: "Trying to make people or uncertain outcomes obey a preferred script instead of allowing difference or uncertainty.",
    element: "fire",
    counterClass: "mediator",
    counterPriority: "main",
    counter: "Fairness makes room for agreement where one outcome has been imposed."
  },
  {
    creatureKey: "troll",
    name: "ANTAGONISM",
    desc: "Steering a disagreement toward provocation rather than addressing the issue.",
    element: "fire",
    counterClass: "monk",
    counterPriority: "main",
    counter: "Patience can interrupt the move from irritation to provocation."
  },
  {
    creatureKey: "hydra",
    name: "PERFECTIONISM",
    desc: "Finds fault in everything you do, demanding perfection and dismissing worthwhile effort or progress.",
    element: "earth",
    counterClass: "bard",
    counterPriority: "main",
    counter: "Appreciation gives a worthwhile result room to count before another condition appears."
  },
  {
    creatureKey: "lich",
    name: "DISTRUST",
    desc: "Uses cold cynicism to dismiss thoughts, feelings, wants or evidence before you've given them a fair hearing.",
    element: "earth",
    counterClass: "paladin",
    counterPriority: "main",
    counter: "Faith can give a sincere possibility a fair chance without demanding proof first."
  },
  {
    creatureKey: "skeleton",
    name: "DENIAL",
    desc: "Keeps an unwelcome truth buried so you don't have to face it or what it means.",
    element: "earth",
    counterClass: "barbarian",
    counterPriority: "main",
    counter: "Honesty makes an unwelcome fact available for a response."
  },
  {
    creatureKey: "demon",
    name: "CONTEMPT",
    desc: "Reducing a person's worth to a flaw or difference, whether aimed inward or outward.",
    element: "earth",
    counterClass: "healer",
    counterPriority: "main",
    counter: "Compassion keeps a flaw from becoming a verdict against a person’s worth."
  },
  {
    creatureKey: "golem",
    name: "RIGIDITY",
    desc: "Locks you into repeating a familiar response, even when it no longer helps.",
    element: "earth",
    counterClass: "illusionist",
    counterPriority: "supporting",
    counter: "Perspective can loosen one fixed interpretation without dropping the facts."
  },
  {
    creatureKey: "dragon",
    name: "GREED",
    desc: "Has an insatiable appetite for money, resources or proof, insisting you need more to be safe.",
    element: "water",
    counterClass: "bard",
    counterPriority: "main",
    counter: "Appreciation can make existing value visible when the next acquisition takes over."
  },
  {
    creatureKey: "beholder",
    name: "ENVY",
    desc: "Fixating on someone else's advantages as evidence that one's own life is lacking.",
    element: "water",
    counterClass: "bard",
    counterPriority: "main",
    counter: "Appreciation brings attention back to what is valuable in the life at hand."
  },
  {
    creatureKey: "mimic",
    name: "APPROVAL-SEEKING",
    desc: "Makes you trade your own choices for approval, becoming what you think other people want.",
    element: "water",
    counterClass: "rogue",
    counterPriority: "main",
    counter: "Autonomy gives a preference standing even when approval might be lost."
  },
  {
    creatureKey: "siren",
    name: "TEMPTATION",
    desc: "Makes unhealthy things alluring and keeps you craving them.",
    element: "water",
    counterClass: "hunter",
    counterPriority: "main",
    counter: "Focus can return attention to an intention that still matters."
  }
] as const;
