import { describe, expect, it } from 'vitest';
import { getClassArt, getCreatureArt } from '../assets/artManifest';
import { CORE_BESTIARY, coreEnemyFor, withCoreText } from './bestiary';
import { createDemoSheet } from './demoSheet';

describe('core bestiary', () => {
  it('has one entry per creature, each with art and a counter class that has art', () => {
    const keys = CORE_BESTIARY.map((e) => e.creatureKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThanOrEqual(18);
    for (const e of CORE_BESTIARY) {
      expect(getCreatureArt(e.creatureKey), e.creatureKey).toBeTruthy();
      expect(getClassArt(e.counterClass, 0, 'portrait'), e.counterClass).toBeTruthy();
      expect(e.name).toBe(e.name.toUpperCase());
      expect(e.desc.length).toBeGreaterThan(20);
    }
  });

  it('stays generic: no named person in the shared text', () => {
    const text = CORE_BESTIARY.map((e) => `${e.name} ${e.desc} ${e.counter}`).join(' ');
    expect(text).not.toMatch(/\b(Steve|Juniper|he|she|his|her|him)\b/i);
  });

  it('is what the Steve demo shows for each of its enemies', () => {
    for (const enemy of createDemoSheet('2026-12-21').enemies) {
      const core = coreEnemyFor(enemy.creatureKey);
      expect(core, enemy.creatureKey).toBeDefined();
      expect(enemy.name).toBe(core!.name);
      expect(enemy.desc).toBe(core!.desc);
      expect(enemy.counter).toBe(core!.counter);
    }
  });

  it('keeps an enemy its own stats and links', () => {
    const e = withCoreText({
      id: 'x', name: 'MINE', creatureKey: 'Ghost', element: 'fire', rank: 4, hp: 9, priority: 2,
      desc: 'mine', counter: 'mine', counterSkillIds: ['s1'],
    });
    expect(e).toMatchObject({ id: 'x', rank: 4, hp: 9, priority: 2, counterSkillIds: ['s1'], name: 'RUMINATION' });
    expect(withCoreText({ ...e, creatureKey: 'unknown-beast', name: 'KEEP' }).name).toBe('KEEP');
  });
});
