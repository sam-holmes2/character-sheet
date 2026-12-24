import type { InventoryItem, InventoryKind } from './types';

/**
 * The common-core armoury: values (Weapons, what you fight with) and needs (Armor, what keeps
 * you going) that fit most people. Like the skill classes and the bestiary, this is shared
 * content; a sheet's own items add priority, how well it is lived or covered, and personal notes.
 * Never put a real person's notes here: personal detail lives in that person's own sheet data.
 */
/** Existing painted art an item can show (CS-151); every piece of kit uses one of these. */
export type GearArt = 'sword' | 'quill' | 'shield' | 'potion' | 'satchel';

export interface CoreItem {
  kind: InventoryKind;
  /** A gamified piece of kit, such as a sword, shield or boots (CS-151). */
  name: string;
  /** The plain value or need it stands for; older sheets used this as the item name. */
  value: string;
  gearName: string;
  description: string;
  art: GearArt;
  icon: string;
}

type Raw = [name: string, value: string, description: string, art?: GearArt];

/** Weapons: values worth fighting with. */
const WEAPONS: readonly Raw[] = [
  ['Bow of Curiosity', 'Curiosity', 'Keep learning a little, even outside formal work.'],
  ['Spear of Connection', 'Connection', 'Make time for the people you enjoy seeing.'],
  ['Bow of Prioritisation', 'Prioritisation', 'Choose what matters most and protect time for it.'],
  ['Hammer of Effort', 'Steady Effort', 'Repeat useful actions without needing perfect days.'],
  ['Axe of Independence', 'Independence', 'Know what matters and choose the next step yourself.'],
  ['Blade of Honesty', 'Honesty', 'Say what is true, including what is unfinished or uncomfortable.'],
  ['Staff of Kindness', 'Kindness', 'Treat people, yourself included, with patience and care.'],
  ['Sword of Courage', 'Courage', 'Take the awkward step even while it still feels uncertain.'],
  ['Quill of Creativity', 'Creativity', 'Make something of your own, for the pleasure of making it.', 'quill'],
  ['Chisel of Craft', 'Craft', 'Do the work carefully enough that you are glad to put your name to it.'],
  ['Glaive of Growth', 'Growth', 'Notice what you are learning and let it change how you act.'],
  ['Rapier of Fairness', 'Fairness', 'Give others the same room and consideration you would want.'],
  ['Sling of Play', 'Playfulness', 'Leave space for fun that has no purpose beyond itself.'],
  ['Cutlass of Adventure', 'Adventure', 'Try new places, people and experiences while you still can.'],
  ['Halberd of Service', 'Contribution', 'Use what you are good at to make things better for others.'],
  ['Mace of Calm', 'Calm', 'Respond steadily instead of reacting to every pressure.'],
  ['Torch of Gratitude', 'Gratitude', 'Notice what is already good before reaching for more.'],
  ['Oathblade of Integrity', 'Integrity', 'Keep your word, especially when doing so costs you something.'],
  ['Climbing Hook of Agency', 'Agency', 'Find a step you can take instead of waiting for permission.'],
  ['Chain Whip of Discipline', 'Discipline', 'Follow through on a commitment when the initial excitement fades.'],
  ['Sceptre of Wisdom', 'Wisdom', 'Use what experience has taught you to choose your next move.'],
  ['Pickaxe of Perseverance', 'Perseverance', 'Return to something difficult after a setback.'],
  ['Mirrorblade of Authenticity', 'Authenticity', 'Let what you say and do reflect who you really are.'],
  ['Chalice of Compassion', 'Compassion', 'Notice when someone is struggling and offer practical kindness.'],
  ['Spear of Loyalty', 'Loyalty', 'Stand by the people you care about when things get difficult.'],
  ['Warhammer of Justice', 'Justice', 'Speak up when someone is treated unfairly and help put it right.'],
  ['Hourglass of Patience', 'Patience', 'Give people and plans the time they need to develop.'],
  ['Beacon of Hope', 'Hope', 'Keep a better outcome in sight when the way forward is unclear.'],
  ['Walking Staff of Humility', 'Humility', 'Stay willing to learn from someone who sees what you missed.'],
  ['Gauntlet of Responsibility', 'Responsibility', 'Own the consequences of your choices and repair any harm.'],
  ['Chainbreaker', 'Freedom', 'Question limits that no longer serve you and choose your own path.'],
  ['Everfull Goblet', 'Generosity', 'Share your time or resources freely when you have enough to give.'],
  ['Spyglass of Wonder', 'Wonder', 'Pause to notice something extraordinary in an ordinary day.'],
];

/** Armor: needs that keep you going. */
const ARMOR: readonly Raw[] = [
  ['Cloak of Free Time', 'Time of My Own', 'Enough room outside work for health, interests and people.'],
  ['Cowl of Sleep', 'Good Sleep', 'A bedtime that leaves the next morning easier.'],
  ['Ring of Friendship', 'Friendship', 'Regular contact that does not need a big occasion.'],
  ['Satchel of Order', 'Useful Space', 'A home and desk that are easy to use.', 'satchel'],
  ['Boots of Movement', 'Movement', 'Enough walking, flexibility or training to feel at home in your body.'],
  ['Pack of Provisions', 'Good Food', 'Regular meals that leave you fuelled rather than sluggish.', 'satchel'],
  ['Potion of Rest', 'Rest', 'Real breaks during the day, not just the gap between tasks.', 'potion'],
  ['Purse of Plenty', 'Money Security', 'Enough slack that one surprise bill is not a crisis.', 'satchel'],
  ['Tabard of Belonging', 'Belonging', 'At least one place or group where you are known and wanted.'],
  ['Amulet of Being Heard', 'Being Heard', 'People who listen when something matters to you.'],
  ["Ranger's Hood", 'Time Outdoors', 'Daylight, fresh air and some green on most days.'],
  ['Helm of Focus', 'Quiet Focus', 'Uninterrupted time to think or make something.'],
  ['Healing Potion', 'Health Care', 'Check-ups, medicine and help sought before small problems grow.', 'potion'],
  ['Shield of Routine', 'Predictable Routine', 'Enough regular rhythm that the basics happen without effort.'],
  ['Key of Autonomy', 'Autonomy', 'Room to make your own choices about how you live.'],
  ['Bracers of Mastery', 'Mastery', 'Chances to practise and see yourself getting better at something.'],
  ['Breastplate of Safety', 'Safety', 'A place where you can relax without having to stay on guard.'],
  ['Compass of Purpose', 'Purpose', 'A reason to get up that connects daily effort to a larger aim.'],
  ['Pendant of Love', 'Love', 'Warmth and affection you can give and receive freely.'],
  ['Locket of Intimacy', 'Intimacy', 'Closeness with someone you trust enough to let your guard down.'],
  ['Laurel Crown of Recognition', 'Recognition', 'Having your effort and contribution noticed by others.'],
  ['Circlet of Dignity', 'Respect', 'Being treated with dignity even when people disagree with you.'],
  ['Veil of Seclusion', 'Privacy', 'Space to decide what you share and what you keep to yourself.'],
  ['Greaves of Stability', 'Stability', 'Dependable foundations that make it possible to plan ahead.'],
  ['Fur Mantle of Comfort', 'Comfort', 'Physical ease and familiar surroundings that help you settle.'],
  ['Relic of Meaning', 'Meaning', 'A sense that the things you do add up to something worthwhile.'],
  ['Pauldrons of Support', 'Support', 'People you can turn to when a burden is too much to carry alone.'],
  ['Mask of Expression', 'Self-expression', 'An outlet for your own ideas, feelings and creative voice.'],
  ['Charm of Discovery', 'Novelty', 'Fresh experiences that break up a familiar routine.'],
  ['Talisman of Tranquillity', 'Peace', 'Moments of quiet when nothing needs your immediate attention.'],
];

const paintings: Record<string, [icon: string, gearName: string]> = {
  'Curiosity': ['lantern-of-curiosity', 'Lantern of Curiosity'],
  'Connection': ['lute-of-connection', 'Lute of Connection'],
  'Prioritisation': ['bow-of-prioritisation', 'Bow of Prioritisation'],
  'Steady Effort': ['hammer-of-consistency', 'Hammer of Consistency'],
  'Independence': ['axe-of-independence', 'Axe of Independence'],
  'Honesty': ['dagger-of-honesty', 'Dagger of Honesty'],
  'Kindness': ['staff-of-kindness', 'Staff of Kindness'],
  'Courage': ['sword-of-courage', 'Sword of Courage'],
  'Creativity': ['quill-of-creativity', 'Quill of Creativity'],
  'Craft': ['chisel-of-craft', 'Chisel of Craft'],
  'Growth': ['glaive-of-growth', 'Glaive of Growth'],
  'Fairness': ['rapier-of-fairness', 'Rapier of Fairness'],
  'Playfulness': ['sling-of-play', 'Sling of Play'],
  'Adventure': ['cutlass-of-adventure', 'Cutlass of Adventure'],
  'Contribution': ['horn-of-service', 'Horn of Service'],
  'Calm': ['flute-of-calm', 'Flute of Calm'],
  'Gratitude': ['torch-of-gratitude', 'Torch of Gratitude'],
  'Time of My Own': ['cloak-of-free-time', 'Cloak of Free Time'],
  'Good Sleep': ['cowl-of-sleep', 'Cowl of Sleep'],
  'Friendship': ['ring-of-friendship', 'Ring of Friendship'],
  'Useful Space': ['satchel-of-order', 'Satchel of Order'],
  'Movement': ['boots-of-movement', 'Boots of Movement'],
  'Good Food': ['pack-of-provisions', 'Pack of Provisions'],
  'Rest': ['mantle-of-rest', 'Mantle of Rest'],
  'Money Security': ['reserve-purse', 'Reserve Purse'],
  'Belonging': ['tabard-of-belonging', 'Tabard of Belonging'],
  'Being Heard': ['echo-amulet', 'Echo Amulet'],
  'Time Outdoors': ['rangers-hood', 'Ranger’s Hood'],
  'Quiet Focus': ['helm-of-focus', 'Helm of Focus'],
  'Health Care': ['healers-kit', 'Healer’s Kit'],
  'Predictable Routine': ['shield-of-routine', 'Shield of Routine'],
  'Integrity': ['oathblade-of-integrity', 'Oathblade of Integrity'],
  'Agency': ['climbing-hook-of-agency', 'Climbing Hook of Agency'],
  'Discipline': ['chain-whip-of-discipline', 'Chain Whip of Discipline'],
  'Wisdom': ['sceptre-of-wisdom', 'Sceptre of Wisdom'],
  'Perseverance': ['pickaxe-of-perseverance', 'Pickaxe of Perseverance'],
  'Authenticity': ['mirrorblade-of-authenticity', 'Mirrorblade of Authenticity'],
  'Compassion': ['chalice-of-compassion', 'Chalice of Compassion'],
  'Loyalty': ['spear-of-loyalty', 'Spear of Loyalty'],
  'Justice': ['warhammer-of-justice', 'Warhammer of Justice'],
  'Patience': ['hourglass-of-patience', 'Hourglass of Patience'],
  'Hope': ['beacon-of-hope', 'Beacon of Hope'],
  'Humility': ['walking-staff-of-humility', 'Walking Staff of Humility'],
  'Responsibility': ['gauntlet-of-responsibility', 'Gauntlet of Responsibility'],
  'Freedom': ['chainbreaker', 'Chainbreaker'],
  'Generosity': ['everfull-goblet', 'Everfull Goblet'],
  'Wonder': ['spyglass-of-wonder', 'Spyglass of Wonder'],
  'Autonomy': ['key-of-autonomy', 'Key of Autonomy'],
  'Mastery': ['bracers-of-mastery', 'Bracers of Mastery'],
  'Safety': ['breastplate-of-safety', 'Breastplate of Safety'],
  'Purpose': ['compass-of-purpose', 'Compass of Purpose'],
  'Love': ['pendant-of-love', 'Pendant of Love'],
  'Intimacy': ['locket-of-intimacy', 'Locket of Intimacy'],
  'Recognition': ['laurel-crown-of-recognition', 'Laurel Crown of Recognition'],
  'Respect': ['circlet-of-dignity', 'Circlet of Dignity'],
  'Privacy': ['veil-of-seclusion', 'Veil of Seclusion'],
  'Stability': ['greaves-of-stability', 'Greaves of Stability'],
  'Comfort': ['fur-mantle-of-comfort', 'Fur Mantle of Comfort'],
  'Meaning': ['relic-of-meaning', 'Relic of Meaning'],
  'Support': ['pauldrons-of-support', 'Pauldrons of Support'],
  'Self-expression': ['mask-of-expression', 'Mask of Expression'],
  'Novelty': ['charm-of-discovery', 'Charm of Discovery'],
  'Peace': ['talisman-of-tranquillity', 'Talisman of Tranquillity'],
};

const build = (kind: InventoryKind, fallback: GearArt) => ([name, value, description, art]: Raw): CoreItem => ({
  kind, name, value, description, icon: paintings[value][0], gearName: paintings[value][1], art: art ?? fallback,
});

export const CORE_ARMOURY: readonly CoreItem[] = [...WEAPONS.map(build('loot', 'sword')), ...ARMOR.map(build('essential', 'shield'))];

const key = (name: string) => name.trim().toLowerCase().replace(/’/g, "'");
const BY_NAME = new Map<string, CoreItem>();
for (const i of CORE_ARMOURY) {
  // Match the kit name or the plain value it replaced, so older sheets still find their core item.
  BY_NAME.set(`${i.kind}:${key(i.gearName)}`, i);
  if (i.value === 'Steady Effort') BY_NAME.set('loot:consistency', i);
  BY_NAME.set(`${i.kind}:${key(i.value)}`, i);
  BY_NAME.set(`${i.kind}:${key(i.name)}`, i);
}

export function coreItemsOfKind(kind: InventoryKind): readonly CoreItem[] {
  return CORE_ARMOURY.filter((i) => i.kind === kind);
}

export function coreItemFor(kind: InventoryKind, name: string): CoreItem | undefined {
  return BY_NAME.get(`${kind}:${key(name)}`);
}

/** Gives an item the core name and description for its kind, keeping its own scores, notes and links. */
export function withCoreItemText(item: InventoryItem): InventoryItem {
  const core = coreItemFor(item.kind, item.name);
  return core ? { ...item, name: core.name, description: core.description } : item;
}

/** The painted art an item shows: its core piece's art, else its kind's (sword for Weapons, shield for Armor). */
export function gearArtFor(item: Pick<InventoryItem, 'kind' | 'name'>): GearArt {
  return coreItemFor(item.kind, item.name)?.art ?? (item.kind === 'loot' ? 'sword' : 'shield');
}
