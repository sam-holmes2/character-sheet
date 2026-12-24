/**
 * The key ideas in one plain line each. The welcome, the tour, the first steps and every tap-to-explain note
 * read from here, so phone and web always teach the same words. Skill and enemy descriptions live in catalogue.ts.
 */
import { ROLE_GLOSS } from './roles';
import type { RoleId } from './types';

/** "Tank holds steady: …" becomes "Holds steady: …", to sit under the role's own name. */
const role = (id: RoleId) => {
  const line = ROLE_GLOSS[id].slice(id.length + 1);
  return line.charAt(0).toUpperCase() + line.slice(1);
};

export const KEY_IDEAS = [
  { id: 'quests', label: 'Quests', line: 'Goals and habits you tick off.' },
  { id: 'skills', label: 'Skills', line: 'Strengths you want to grow.' },
  { id: 'enemies', label: 'Enemies', line: 'What gets in your way.' },
  { id: 'allies', label: 'Allies', line: 'Who’s on your side.' },
  { id: 'weapons', label: 'Weapons', line: 'The values you fight with.' },
  { id: 'armor', label: 'Armor', line: 'The needs that keep you going.' },
  { id: 'mainQuest', label: 'Main Quest', line: 'The one goal that matters most right now.' },
  { id: 'checkin', label: 'Check-in', line: 'A quick note of how you are.' },
  { id: 'xp', label: 'XP', line: 'Points for finishing Quests and checking in.' },
  { id: 'lead', label: 'Lead', line: role('Lead') },
  { id: 'dps', label: 'DPS', line: role('DPS') },
  { id: 'tank', label: 'Tank', line: role('Tank') },
  { id: 'support', label: 'Support', line: role('Support') },
] as const;

export type KeyIdeaId = (typeof KEY_IDEAS)[number]['id'];
export type KeyIdea = (typeof KEY_IDEAS)[number];

const BY_ID = new Map<KeyIdeaId, KeyIdea>(KEY_IDEAS.map((i) => [i.id, i]));

export function keyIdea(id: KeyIdeaId): KeyIdea {
  return BY_ID.get(id)!;
}
