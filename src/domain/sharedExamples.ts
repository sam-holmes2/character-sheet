/**
 * CS-520: general examples a player can tap to add. A new sheet starts blank; these are only offered.
 * Names only, so the player's own words fill in the rest (c_a8da14f619, c_b31d6ae50d).
 * They must fit anyone: every name is also on docs/shared-content.md, which a test compares with this file.
 */
export const SHARED_EXAMPLES = {
  activities: ['Go for a walk', 'Call a friend', 'Read something', 'Cook something simple', 'Listen to music', 'Bath or shower', 'Tidy one small thing', 'Get tomorrow ready'],
  allies: ['A close friend', 'A partner', 'A family member', 'A pet', 'A mentor', 'A good neighbour', 'A favourite place', 'A keepsake'],
  achievements: ['Finished a course', 'Started a new job', 'Moved home', 'Learned something hard', 'Kept a habit for a month', 'Asked for help', 'Made something', 'Had a difficult conversation'],
  minions: ['Putting it off', 'Scrolling too long', 'Staying up late', 'Saying yes too quickly', 'Skipping meals', 'Going over it again and again'],
  quests: ['Go for a walk', 'Call a friend', 'Read for 20 minutes', 'Tidy one drawer'],
} as const satisfies Record<string, readonly string[]>;
