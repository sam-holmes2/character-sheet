import { expect, it } from 'vitest';
import steve from './demo/steve.json';
import { createDemoSheet } from './demoSheet';
import { cleanSteveRoster } from './steveRoster';

it('ships no retired Steve skills, titles or references', () => {
  for (const sheet of [steve.sheet, createDemoSheet('2026-12-21')]) {
    expect(JSON.stringify(sheet)).not.toMatch(/sentinel|conjurer|watcher|sorcerer|scientist|"seeker"/i);
    expect(sheet.skills.filter(s => s.className === 'Guardian')).toHaveLength(1);
    for (const e of sheet.enemies) for (const id of e.counterSkillIds) {
      expect(sheet.skills.find(s => s.id === id)?.counterEnemyIds).toContain(e.id);
    }
  }
});

it('merges an old demo once, retaining progress and redirecting pins and counters', () => {
  const old = createDemoSheet('2026-12-21');
  const guardian = old.skills.find(s => s.className === 'Guardian')!;
  const id = 'steve-skill-sentinel';
  old.skills.push({ ...guardian, id, className: 'Sentinel', classArtKey: 'sentinel', mastery: 89 });
  old.headerConfig.avatarSkillId = id;
  old.enemies[0].counterSkillIds = [id];
  old.titles.push('Sentinel', 'Scientist', 'Custom');
  const next = cleanSteveRoster(old);
  expect(next.headerConfig.avatarSkillId).toBe(guardian.id);
  expect(next.enemies[0].counterSkillIds).toEqual([guardian.id]);
  expect(next.skills.find(s => s.id === guardian.id)?.mastery).toBe(89);
  expect(next.titles).toContain('Custom');
  expect(next.titles).not.toContain('Scientist');
  expect(cleanSteveRoster(next)).toBe(next);
  const player = { ...old, allies: [] };
  expect(cleanSteveRoster(player)).toBe(player);
});
