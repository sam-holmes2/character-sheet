import type { InventoryItem, InventoryKind } from './types';

/**
 * The common-core armoury: values (Weapons, what you fight with) and needs (Armor, what keeps
 * you going) that fit most people. Like the skill classes and the bestiary, this is shared
 * content; a sheet's own items add priority, how well it is lived or covered, and personal notes.
 * Never put a real person's notes here: personal detail lives in that person's own sheet data.
 */
export interface CoreItem {
  kind: InventoryKind;
  name: string;
  description: string;
}

/** Weapons: values worth fighting with. */
const WEAPONS: readonly CoreItem[] = [
  { name: 'Curiosity', description: 'Keep learning a little, even outside formal work.' },
  { name: 'Connection', description: 'Make time for the people you enjoy seeing.' },
  { name: 'Steady Effort', description: 'Repeat useful actions without needing perfect days.' },
  { name: 'Independence', description: 'Know what matters and choose the next step yourself.' },
  { name: 'Honesty', description: 'Say what is true, including what is unfinished or uncomfortable.' },
  { name: 'Kindness', description: 'Treat people, yourself included, with patience and care.' },
  { name: 'Courage', description: 'Take the awkward step even while it still feels uncertain.' },
  { name: 'Creativity', description: 'Make something of your own, for the pleasure of making it.' },
  { name: 'Craft', description: 'Do the work carefully enough that you are glad to put your name to it.' },
  { name: 'Growth', description: 'Notice what you are learning and let it change how you act.' },
  { name: 'Fairness', description: 'Give others the same room and consideration you would want.' },
  { name: 'Playfulness', description: 'Leave space for fun that has no purpose beyond itself.' },
  { name: 'Adventure', description: 'Try new places, people and experiences while you still can.' },
  { name: 'Contribution', description: 'Use what you are good at to make things better for others.' },
  { name: 'Calm', description: 'Respond steadily instead of reacting to every pressure.' },
  { name: 'Gratitude', description: 'Notice what is already good before reaching for more.' },
].map((i) => ({ ...i, kind: 'loot' as const }));

/** Armor: needs that keep you going. */
const ARMOR: readonly CoreItem[] = [
  { name: 'Time of My Own', description: 'Enough room outside work for health, interests and people.' },
  { name: 'Good Sleep', description: 'A bedtime that leaves the next morning easier.' },
  { name: 'Friendship', description: 'Regular contact that does not need a big occasion.' },
  { name: 'Useful Space', description: 'A home and desk that are easy to use.' },
  { name: 'Movement', description: 'Enough walking, stretching or training to feel at home in your body.' },
  { name: 'Good Food', description: 'Regular meals that leave you fuelled rather than sluggish.' },
  { name: 'Rest', description: 'Real breaks during the day, not just the gap between tasks.' },
  { name: 'Money Security', description: 'Enough slack that one surprise bill is not a crisis.' },
  { name: 'Belonging', description: 'At least one place or group where you are known and wanted.' },
  { name: 'Being Heard', description: 'People who listen when something matters to you.' },
  { name: 'Time Outdoors', description: 'Daylight, fresh air and some green on most days.' },
  { name: 'Quiet Focus', description: 'Uninterrupted time to think or make something.' },
  { name: 'Health Care', description: 'Check-ups, medicine and help sought before small problems grow.' },
  { name: 'Predictable Routine', description: 'Enough regular rhythm that the basics happen without effort.' },
].map((i) => ({ ...i, kind: 'essential' as const }));

export const CORE_ARMOURY: readonly CoreItem[] = [...WEAPONS, ...ARMOR];

const key = (name: string) => name.trim().toLowerCase();
const BY_NAME = new Map(CORE_ARMOURY.map((i) => [`${i.kind}:${key(i.name)}`, i]));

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
