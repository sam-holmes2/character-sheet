/**
 * What each of the five steps usually means, shown under the slider as it moves (c_6482b49ec7).
 * Skills follow the four stages of learning, with a last step for hard days. Enemies say how often it
 * gets in the way and how much of life it touches.
 */
export const SKILL_TIER_MEANING = [
  'New to you. You are still finding out what it involves.',
  'You can see what you are missing, and it feels clumsy.',
  'You can do it when you concentrate.',
  'It mostly comes without thinking.',
  'Second nature, even on a hard day.',
] as const;

export const ENEMY_TIER_MEANING = [
  'Turns up now and then, and hardly touches your life.',
  'Gets you some weeks, but you recover quickly.',
  'Costs you something most weeks.',
  'Hits most days and changes what you do.',
  'There every day, and shapes a lot of your life.',
] as const;
