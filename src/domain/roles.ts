import type { RoleId } from './types';

/** One plain line per party role, shown wherever roles appear. */
export const ROLE_GLOSS: Record<RoleId, string> = {
  Lead: 'Lead sets direction: choosing, planning and paying attention.',
  DPS: 'DPS gets things done: focused effort that moves work forward.',
  Tank: 'Tank holds steady: boundaries, endurance and keeping going under pressure.',
  Support: 'Support looks after people, yourself included: care, rest and connection.',
};
