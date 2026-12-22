import type { Enemy } from './types';
import { CORE_BESTIARY } from './catalogue';

export { CORE_BESTIARY };
export type CoreEnemy = typeof CORE_BESTIARY[number];

const BY_CREATURE = new Map<string, CoreEnemy>(CORE_BESTIARY.map(e => [e.creatureKey, e]));

export function coreEnemyFor(creatureKey: string): CoreEnemy | undefined {
  return BY_CREATURE.get(creatureKey.toLowerCase());
}

/** Gives an enemy the core name, description and counter for its creature, keeping its own stats and links. */
export function withCoreText(enemy: Enemy): Enemy {
  const core = coreEnemyFor(enemy.creatureKey);
  return core ? { ...enemy, name: core.name, desc: core.desc, counter: core.counter, element: core.element } : enemy;
}
