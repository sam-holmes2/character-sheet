import type { ElementId, Enemy, SkillMastery } from './types';

export interface CounterEdge {
  key: string;
  skillId: string;
  enemyId: string;
  element: ElementId;
  fromSkill: boolean;
  fromEnemy: boolean;
}

/** Every skill-to-enemy link once, whichever side recorded it. Links to missing rows are dropped. */
export function counterEdges(skills: readonly SkillMastery[], enemies: readonly Enemy[]): CounterEdge[] {
  const skillIds = new Set(skills.map((s) => s.id));
  const enemyMap = new Map(enemies.map((e) => [e.id, e]));
  const byKey = new Map<string, CounterEdge>();
  const link = (skillId: string, enemy: Enemy, side: 'fromSkill' | 'fromEnemy') => {
    const key = `${skillId}::${enemy.id}`;
    const prev = byKey.get(key) ?? { key, skillId, enemyId: enemy.id, element: enemy.element, fromSkill: false, fromEnemy: false };
    byKey.set(key, { ...prev, [side]: true });
  };
  for (const skill of skills) {
    for (const enemyId of skill.counterEnemyIds) {
      const enemy = enemyMap.get(enemyId);
      if (enemy) link(skill.id, enemy, 'fromSkill');
    }
  }
  for (const enemy of enemies) {
    for (const skillId of enemy.counterSkillIds) if (skillIds.has(skillId)) link(skillId, enemy, 'fromEnemy');
  }
  return [...byKey.values()];
}
