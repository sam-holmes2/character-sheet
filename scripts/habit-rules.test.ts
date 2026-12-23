import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { habitHits, habitRules, ownNamesSeen } from './export-public';

const words = ['Polish the brass telescope', 'Feed the harbour seals', 'Practise the zither slowly', 'Recount the marbles', 'Fold the paper cranes',
  'Tune the old wireless', 'Oil the garden gate', 'Sort the pressed ferns', 'Wind the station clock', 'Repaint the model ferry'];

function overlay(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'cs-habits-'));
  mkdirSync(join(dir, 'samos-plugin'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, 'samos-plugin', name), JSON.stringify(body));
  return dir;
}

it('stops the owner’s own words, and their habits when relabelled, but not one ordinary word', () => {
  const dir = overlay({
    'own-defaults.json': words.map((title) => ({ title })),
    'habit-rules.json': { clusters: [{ label: 'evening', min: 2, terms: ['telescope', 'zither', 'marbles'] }], seen: ['\\bBrassbox\\b'] },
  });
  try {
    const rules = habitRules(dir);
    expect(habitHits("note: 'polish the BRASS telescope'", rules)).toEqual(['own-default']);
    expect(habitHits("['Look through a telescope', 'Play the zither']", rules)).toEqual(['evening']);
    expect(habitHits("['Look through a telescope']", rules)).toEqual([]);
    expect(ownNamesSeen('<p>Loads from Brassbox.</p> // Brassbox', rules)).toEqual(['Brassbox']);
    expect(ownNamesSeen("/** Brassbox bridge */ fetch('/__open-brassbox') // Brassbox", rules)).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('refuses to run without its private words, and has none in a public checkout', () => {
  const dir = overlay({ 'own-defaults.json': [] });
  try {
    expect(() => habitRules(dir)).toThrow();
    expect(habitRules(join(dir, 'nowhere'))).toEqual({ literals: [], clusters: [], seen: [] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
