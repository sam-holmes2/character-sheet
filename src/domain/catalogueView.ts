import type { SheetV2, SkillMastery, Enemy } from './types';
import { CORE_CLASSES, CORE_BESTIARY } from './catalogue';
import { withCoreText } from './bestiary';

export function coreClassFor(key: string) {
  return CORE_CLASSES.find(c => c.classArtKey === key);
}

export function withClassText(skill: SkillMastery): SkillMastery {
  const core = coreClassFor(skill.classArtKey);
  if (!core) return skill;
  const { className, name, role, description, motto } = core;
  return { ...skill, className, name, role, description, motto };
}

/** CS-244: a custom Skill has no class, so it reads Custom, not the name it was first added with. */
function withCustomClass(skill: SkillMastery): SkillMastery {
  return skill.classArtKey ? skill : { ...skill, className: 'Custom' };
}

/** CS-230: the player's explicit name and description win over the glossary on display. */
function withPlayerSkillText(skill: SkillMastery): SkillMastery {
  const own = skill.playerText;
  return own ? { ...skill, name: own.name ?? skill.name, description: own.description ?? skill.description } : skill;
}

function withPlayerEnemyText(enemy: Enemy): Enemy {
  const own = enemy.playerText;
  return own ? { ...enemy, name: own.name ?? enemy.name, desc: own.description ?? enemy.desc } : enemy;
}

// For display only. Storage and sync retain the player's own words; the glossary stays canonical.
export function catalogueView(sheet: SheetV2): SheetV2 {
  return {
    ...sheet,
    skills: sheet.skills.map((s) => withPlayerSkillText(withCustomClass(withClassText(s)))),
    enemies: sheet.enemies.map((e) => withPlayerEnemyText(withCoreText(e))),
  };
}

export function starterSkills(): SkillMastery[] {
  return CORE_CLASSES.map(({ classArtKey, className, role, name, description, motto }) => ({
    id: 'skill-' + classArtKey, classArtKey, className, role, name, motto,
    mastery: 0, importance: 50, momentumDelta: 0,
    description, benefits: [], dangers: [], counterEnemyIds: [],
  }));
}


// Resolve new sheets and fresh fictional examples by key. Never apply to a saved player.
export function stockRoster(existing?: Pick<SheetV2, 'skills' | 'enemies'>) {
  const skills = starterSkills().map(base => {
    const prior = existing?.skills.find(s => s.classArtKey === base.classArtKey);
    return withClassText({ ...base, ...prior, counterEnemyIds: [] });
  });
  const enemies = CORE_BESTIARY.map(core => {
    const prior = existing?.enemies.find(e => e.creatureKey === core.creatureKey);
    const skill = skills.find(s => s.classArtKey === core.counterClass);
    const enemy: Enemy = withCoreText({
      id: 'enemy-' + core.creatureKey, rank: 1, hp: 50, priority: 3,
      name: core.name, desc: core.desc, counter: core.counter, element: core.element,
      creatureKey: core.creatureKey, ...prior, counterSkillIds: skill ? [skill.id] : [],
    });
    skill?.counterEnemyIds.push(enemy.id);
    return enemy;
  });
  return { skills, enemies };
}

