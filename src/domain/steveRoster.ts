import type { SheetV2 } from './types';

// Only ever run on the fictional example. Old saves can have current skills but stale titles.
const replacements = new Map([
  ['Sentinel', 'Guardian'], ['Conjurer', 'Barbarian'], ['Watcher', 'Monk'],
  ['Sorcerer', ''], ['Scientist', ''],
]);
const skillId = (name: string) => 'steve-skill-' + name.toLowerCase();

export function cleanSteveRoster(sheet: SheetV2): SheetV2 {
  if (sheet.name !== 'Steve' || !sheet.allies.some(a => a.id === 'steve-gratitude-maya')) return sheet;
  const redirects = new Map<string, string>();
  for (const [name, target] of replacements) {
    const id = skillId(name);
    const next = sheet.skills.find(s => s.id === skillId(target));
    redirects.set(id, next?.id ?? '');
  }
  const titles = sheet.titles.filter(t => !replacements.has(t));
  const avatar = sheet.headerConfig.avatarSkillId;
  if (titles.length === sheet.titles.length && !replacements.has(sheet.title)
    && !redirects.has(avatar ?? '') && !sheet.skills.some(s => redirects.has(s.id))
    && !sheet.enemies.some(e => e.counterSkillIds.some(id => redirects.has(id)))) return sheet;

  const unique = (items: string[]) => [...new Set(items)];
  const enemies = sheet.enemies.map(e => ({
    ...e, counterSkillIds: unique(e.counterSkillIds.map(id => redirects.get(id) ?? id).filter(Boolean)),
  }));
  const sentinel = sheet.skills.find(s => s.id === skillId('Sentinel'));
  const skills = sheet.skills.filter(s => !redirects.has(s.id)).map(skill => {
    const merged = sentinel && skill.id === skillId('Guardian') ? {
      ...skill,
      mastery: Math.max(skill.mastery, sentinel.mastery),
      benefits: unique([...skill.benefits, ...sentinel.benefits]),
      dangers: unique([...skill.dangers, ...sentinel.dangers]),
    } : skill;
    const links = enemies.filter(e => e.counterSkillIds.includes(skill.id)).map(e => e.id);
    return { ...merged, counterEnemyIds: unique([...skill.counterEnemyIds, ...links]) };
  });
  return {
    ...sheet, skills, enemies, titles,
    title: replacements.get(sheet.title) ?? sheet.title,
    headerConfig: avatar && redirects.has(avatar)
      ? { ...sheet.headerConfig, avatarSkillId: redirects.get(avatar) || undefined }
      : sheet.headerConfig,
  };
}
