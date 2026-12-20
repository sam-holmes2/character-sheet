import type { ElementId, Enemy } from './types';

/**
 * The common-core bestiary: one everyday pattern per creature, written so it fits most people.
 * Like the skill classes, these are shared content; a sheet's own enemies add rank, HP and links.
 * Never put a real person's notes here: personal detail lives in that person's own sheet data.
 */
export interface CoreEnemy {
  creatureKey: string;
  name: string;
  desc: string;
  counter: string;
  element: ElementId;
  /** The skill class that usually counters it (a classArtKey). */
  counterClass: string;
}

export const CORE_BESTIARY: readonly CoreEnemy[] = [
  {
    creatureKey: 'zombie',
    name: 'LOSING TRACK OF WHAT YOU MEANT TO DO',
    desc: 'Notifications and small interruptions pull attention away until the plan for the evening quietly disappears.',
    counter: 'Put the phone aside and choose one thing to attend to.',
    element: 'air',
    counterClass: 'watcher',
  },
  {
    creatureKey: 'ghost',
    name: 'REPLAYING CONVERSATIONS',
    desc: 'Going back over what was said, again and again, without finding a new fact or a useful next step.',
    counter: 'Notice the replay, write down any real next step once, and come back to the present.',
    element: 'air',
    counterClass: 'watcher',
  },
  {
    creatureKey: 'gargoyle',
    name: 'CHECKING AFTER IT IS DONE',
    desc: 'Checking a finished job one more time for a problem that another look is unlikely to prevent.',
    counter: 'Make one agreed final check, then let the work stand.',
    element: 'air',
    counterClass: 'guardian',
  },
  {
    creatureKey: 'werewolf',
    name: 'SCROLLING PAST BEDTIME',
    desc: 'Meaning to sleep but following the next video, even knowing how the tired morning will feel.',
    counter: 'Stop at the bedtime alarm and charge the phone away from the bed.',
    element: 'fire',
    counterClass: 'monk',
  },
  {
    creatureKey: 'wraith',
    name: 'PUTTING OFF DIFFICULT STEPS',
    desc: 'Postponing an awkward request or conversation, so the plans that depend on it stay stuck.',
    counter: 'Take the small direct step: open the message or ask the clear question.',
    element: 'fire',
    counterClass: 'conjurer',
  },
  {
    creatureKey: 'basilisk',
    name: 'MAKING IT SOUND MORE FINISHED',
    desc: 'Describing unfinished work as almost done, which hides what still needs attention.',
    counter: 'Say what is finished and what remains in the same update.',
    element: 'fire',
    counterClass: 'knight',
  },
  {
    creatureKey: 'vampire',
    name: 'TAKING MORE THAN YOUR SHARE',
    desc: 'Holding on to shared time, things or help past the point that was agreed, at someone else\'s cost.',
    counter: 'Give it back on time, or agree an extension before keeping it.',
    element: 'fire',
    counterClass: 'guardian',
  },
  {
    creatureKey: 'mind-flayer',
    name: "DECIDING EVERYONE'S PART OF THE PLAN",
    desc: 'Steering a group towards your own preferred plan instead of leaving others their own choices.',
    counter: 'Ask what each person wants and leave the choices open.',
    element: 'fire',
    counterClass: 'shaman',
  },
  {
    creatureKey: 'troll',
    name: 'KEEPING A SMALL ARGUMENT GOING',
    desc: 'Turning a settled point into another sarcastic comment instead of moving on.',
    counter: 'Answer the actual point and let the finished disagreement end.',
    element: 'fire',
    counterClass: 'monk',
  },
  {
    creatureKey: 'hydra',
    name: 'MOVING THE FINISH LINE',
    desc: 'Adding another condition whenever a result is nearly good enough, so finishing never feels finished.',
    counter: 'Use the standard chosen beforehand and let the finished result count.',
    element: 'earth',
    counterClass: 'bard',
  },
  {
    creatureKey: 'lich',
    name: 'DISMISSING AN IDEA BEFORE TRYING IT',
    desc: 'Writing off a simple exercise or a sincere suggestion as pointless before giving it a fair try.',
    counter: 'Try the specific suggestion once before judging what it offers.',
    element: 'earth',
    counterClass: 'paladin',
  },
  {
    creatureKey: 'skeleton',
    name: 'NOT ACKNOWLEDGING A KNOWN CLASH',
    desc: 'Knowing two plans overlap, or that spending has gone past the limit, and leaving that fact out of the plan.',
    counter: 'Name the fact plainly, then choose the practical change.',
    element: 'earth',
    counterClass: 'conjurer',
  },
  {
    creatureKey: 'demon',
    name: 'TURNING A MISTAKE INTO A VERDICT',
    desc: 'Letting one bad result become a judgement on your whole worth, rather than something to learn from.',
    counter: 'Describe the particular mistake without turning it into a judgement of yourself.',
    element: 'earth',
    counterClass: 'healer',
  },
  {
    creatureKey: 'golem',
    name: 'INSISTING ON THE OLD PLAN',
    desc: 'Treating the first plan as the only right way, even after things change and give good reasons to reconsider.',
    counter: 'Keep the intention and change the method to fit today.',
    element: 'earth',
    counterClass: 'druid',
  },
  {
    creatureKey: 'dragon',
    name: 'ADDING MORE TO A FULL WEEK',
    desc: 'Letting one good opportunity become a reason to add another, until the time and enjoyment wanted from the first is gone.',
    counter: 'Enjoy the chosen plan and leave room before adding another.',
    element: 'water',
    counterClass: 'hunter',
  },
  {
    creatureKey: 'beholder',
    name: "COMPARING YOUR LIFE WITH OTHERS' HIGHLIGHTS",
    desc: "Other people's photos, trips or job titles making you dismiss what you were enjoying in your own life.",
    counter: 'Notice the comparison and name what you value in your own choice.',
    element: 'water',
    counterClass: 'rogue',
  },
  {
    creatureKey: 'mimic',
    name: 'HIDING YOUR PREFERENCES TO FIT IN',
    desc: 'Agreeing with the group or copying a popular style to avoid showing a different preference.',
    counter: 'Give your own preference a place in the choice.',
    element: 'water',
    counterClass: 'rogue',
  },
  {
    creatureKey: 'siren',
    name: 'LEAVING A CHOSEN PLAN FOR SOMETHING SHINY',
    desc: 'A tempting new page, product or idea pulling you away from something you still want to finish.',
    counter: 'Return to the chosen intention before deciding whether to change plans.',
    element: 'water',
    counterClass: 'hunter',
  },
];

const BY_CREATURE = new Map(CORE_BESTIARY.map((e) => [e.creatureKey, e]));

export function coreEnemyFor(creatureKey: string): CoreEnemy | undefined {
  return BY_CREATURE.get(creatureKey.toLowerCase());
}

/** Gives an enemy the core name, description and counter for its creature, keeping its own stats and links. */
export function withCoreText(enemy: Enemy): Enemy {
  const core = coreEnemyFor(enemy.creatureKey);
  return core ? { ...enemy, name: core.name, desc: core.desc, counter: core.counter, element: core.element } : enemy;
}
