import {
  PAINTED_ART,
  getClassArt,
  getCreatureArt,
  getSkillCardArt,
  type ClassRank,
} from '../assets/artManifest';
import type { ElementId, QuestKind, RoleId } from '../domain/types';

export const SECTION_EMBLEMS = {
  inbox: '/assets/stock/a9fc07b4259dfd38571941797a8b23b2bc2c4b3fcd5f6b8b945a61ddd4d1efca.webp',
  quests: '/assets/stock/423990dec9ed7fcbc01dfb533e73ba1ae7278c0da9e25dec0b866acf28a015fa.webp',
  skills: '/assets/stock/3dfe2c2e6e13d0e68357f2519105874f9bd393d770b2d5b923e0c6bab432fc65.webp',
  enemies: '/assets/stock/f1cf0a45fa9382ec77d05da874016d269d7f758ebca68bb154ffa10437d8ddaf.webp',
  stats: '/assets/stock/7c60b9fb9fd3a7b18d7e89cbbbd7c8bbcfb44ba29886de74d5f88868ccf1f0ae.webp',
} as const;

export const CREATURE_LABELS: Record<string, string> = {
  basilisk: 'Basilisk',
  beholder: 'Beholder',
  demon: 'Demon',
  dragon: 'Dragon',
  gargoyle: 'Gargoyle',
  ghost: 'Ghost',
  golem: 'Golem',
  hydra: 'Hydra',
  lich: 'Lich',
  mimic: 'Mimic',
  'mind-flayer': 'Mind Flayer',
  siren: 'Siren',
  skeleton: 'Skeleton',
  troll: 'Troll',
  vampire: 'Vampire',
  werewolf: 'Werewolf',
  wraith: 'Wraith',
  zombie: 'Zombie',
};

/** CS-244: a custom Enemy has no creature key, so it reads Custom rather than blank (which dropped its pin). */
/** A custom enemy has no creature, so it shows the name the player gave it instead of "Custom". */
export function enemyLabel(e: { creatureKey: string; name: string }): string {
  const label = formatCreatureLabel(e.creatureKey);
  return label === 'Custom' && e.name.trim() ? e.name : label;
}

/** A custom skill has no class, so it shows the name the player gave it instead of "Custom". */
export function skillLabel(s: { classArtKey?: string; className: string; name: string }): string {
  return s.classArtKey || !s.name.trim() ? s.className : s.name;
}

export function formatCreatureLabel(creatureKey: string): string {
  const mapped = CREATURE_LABELS[creatureKey.toLowerCase()];
  if (mapped) return mapped;
  const label = creatureKey
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
  return label || 'Custom';
}

/**
 * The line under an enemy's creature name on its card. An enemy left with a placeholder name
 * (blank, or just its creature's label, e.g. "Demon") shows its description instead, so no
 * card repeats its title.
 */
export function enemyCardLine(enemy: { name: string; desc: string; creatureKey: string }): string {
  const name = enemy.name.trim();
  const label = enemyLabel(enemy);
  if (name && name.toLowerCase() !== label.toLowerCase()) return name;
  return enemy.desc.trim() || (label === name ? '' : name);
}

export const QUEST_KIND_META: Record<QuestKind, { label: string; icon: string }> = {
  main: {
    label: 'Main Quest',
    icon: '/assets/stock/bbcdfd824f6f217e3b41c231601bcdbff56575aac3caaae96571944ea613205d.webp',
  },
  side: {
    label: 'Side Quest',
    icon: '/assets/stock/c4a2955b7ad19cf8ca8bc7407a9d9cd7d9f3779cebc208d721c941d7f1bb3649.webp',
  },
  regular: {
    label: 'Regular habit',
    icon: '/assets/stock/547e947c897fbed92562dfc8c4c6045c3bd443f5458c1c89b7855a51b6c0308f.webp',
  },
};

export const ELEMENT_ART: Record<ElementId, string> = {
  air: PAINTED_ART.elementAir,
  fire: PAINTED_ART.elementFire,
  earth: PAINTED_ART.elementEarth,
  water: PAINTED_ART.elementWater,
};

export const ROLE_ART: Record<RoleId, string> = {
  Lead: PAINTED_ART.roleLead,
  DPS: PAINTED_ART.roleDPS,
  Tank: PAINTED_ART.roleTank,
  Support: PAINTED_ART.roleSupport,
};

export const ELEMENT_COLORS: Record<ElementId, string> = {
  air: '#8090a8',
  fire: '#d07830',
  earth: '#60a838',
  water: '#4a9ae8',
};

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const ROMANS = ['I', 'II', 'III', 'IV', 'V'] as const;

export function rankToRoman(rank: number): string {
  return ROMANS[Math.max(0, Math.min(4, Math.round(rank) - 1))] ?? 'I';
}

export function resolveSkillArt(artKey: string, beltIndex: number): string {
  const rank = Math.max(0, Math.min(4, beltIndex)) as ClassRank;
  return (
    getSkillCardArt(artKey, rank) ??
    getClassArt('knight', rank, 'portrait') ??
    PAINTED_ART.monk
  );
}

/** The picture an enemy uses: its own creature, or the one a custom enemy borrows. */
export const enemyArtKey = (e: { creatureKey: string; artKey?: string }): string => e.creatureKey || e.artKey || '';

export function resolveEnemyArt(creatureKey: string, enemyRank: number): string {
  const rank = Math.max(0, Math.min(4, Math.round(enemyRank) - 1)) as ClassRank;
  return (
    getCreatureArt(creatureKey, rank, 'portrait') ??
    getCreatureArt(creatureKey, rank, 'icon') ??
    getCreatureArt('zombie', rank, 'portrait') ??
    PAINTED_ART.fox
  );
}

export function formatWeekdays(days?: readonly number[]): string {
  if (!days || days.length === 0) return 'Daily';
  return days.map((d) => WEEKDAY_SHORT[d] ?? '').filter(Boolean).join('/');
}
