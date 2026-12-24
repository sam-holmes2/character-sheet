import { readdirSync } from 'node:fs';
import { inventoryLabel, inventoryItemArt, inventoryPinArt } from '../assets/inventoryArt';
import { describe, expect, it } from 'vitest';
import { CORE_ARMOURY, coreItemFor, coreItemsOfKind, gearArtFor, withCoreItemText } from './armoury';
import steve from './demo/steve.json';

describe('core armoury', () => {
  it('says flexibility, never stretching, for the Move item', () => {
    const boots = coreItemFor('essential', 'Boots of Movement');
    expect(JSON.stringify(boots)).toMatch(/flexibility/);
    expect(JSON.stringify(boots)).not.toMatch(/stretch/i);
  });

  it('has weapons and armor with unique names and real descriptions', () => {
    expect(coreItemsOfKind('loot').length).toBeGreaterThanOrEqual(12);
    expect(coreItemsOfKind('essential').length).toBeGreaterThanOrEqual(12);
    const keys = CORE_ARMOURY.map((i) => `${i.kind}:${i.name.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const i of CORE_ARMOURY) expect(i.description.length, i.name).toBeGreaterThan(20);
  });

  it('names every item as a piece of kit with existing art', () => {
    expect(coreItemsOfKind('loot')).toHaveLength(33);
    expect(coreItemsOfKind('essential')).toHaveLength(30);
    const kit = /\b(Sword|Shield|Boots|Bow|Spear|Hammer|Axe|Blade|Staff|Quill|Chisel|Glaive|Rapier|Sling|Cutlass|Halberd|Mace|Torch|Cloak|Cowl|Ring|Satchel|Pack|Potion|Purse|Tabard|Amulet|Hood|Helm|Oathblade|Warhammer|Climbing Hook|Chain Whip|Sceptre|Pickaxe|Mirrorblade|Chalice|Hourglass|Beacon|Walking Staff|Gauntlet|Chainbreaker|Goblet|Spyglass|Key|Bracers|Breastplate|Compass|Pendant|Locket|Laurel Crown|Circlet|Veil|Greaves|Mantle|Relic|Pauldrons|Mask|Charm|Talisman)\b/;
    for (const i of CORE_ARMOURY) {
      expect(i.name, i.value).toMatch(kit);
      expect(i.name).not.toBe(i.value);
      expect(['sword', 'quill', 'shield', 'potion', 'satchel']).toContain(i.art);
    }
    expect(coreItemFor('loot', 'Oathblade of Integrity')?.icon).toBe('oathblade-of-integrity');
    expect(coreItemFor('essential', 'Key of Autonomy')?.icon).toBe('key-of-autonomy');
    expect(coreItemFor('loot', 'Sword of Courage')?.art).toBe('sword');
    expect(coreItemFor('essential', 'Boots of Movement')?.art).toBe('shield');
    expect(coreItemFor('essential', 'Potion of Rest')?.art).toBe('potion');
  });

  it('pairs every approved painting with its current and legacy names', () => {
    expect(CORE_ARMOURY.map(i => i.icon + '.webp').sort()).toEqual(readdirSync('public/assets/gear').filter(f => f.endsWith('.webp')).sort());
    for (const i of CORE_ARMOURY) {
      for (const name of [i.value, i.name, i.gearName]) {
        const item = { kind: i.kind, name };
        expect(inventoryLabel(item)).toBe(i.gearName);
        expect(inventoryItemArt(item)).toBe('/assets/gear/' + i.icon + '.webp');
      }
    }
    const custom = { kind: 'loot' as const, name: 'Moonlit Compass', gearArt: 'staff-of-kindness' };
    expect(inventoryLabel(custom)).toBe(custom.name);
    expect(inventoryItemArt(custom)).toBe('/assets/gear/staff-of-kindness.webp');
    expect(inventoryItemArt({ ...custom, name: 'Courage', gearArt: 'none' })).toBeUndefined();
    expect(inventoryPinArt({ ...custom, id: 'x', priority: 1, description: '', gearArt: 'none' })).toBeUndefined();
    expect(inventoryLabel({ kind: 'loot', name: 'Steady Effort' })).toBe('Hammer of Consistency');
  });

  it('still finds the core item for an older sheet that used the plain value', () => {
    for (const i of CORE_ARMOURY) expect(coreItemFor(i.kind, i.value.toUpperCase())).toBe(i);
    expect(gearArtFor({ kind: 'loot', name: 'creativity' })).toBe('quill');
    expect(gearArtFor({ kind: 'loot', name: 'My Own Weapon' })).toBe('sword');
    expect(gearArtFor({ kind: 'essential', name: 'My Own Need' })).toBe('shield');
  });

  it('pins the Sword of Courage to the Steve demo header', () => {
    // The same order the header uses to choose its item slot.
    const lead = [...steve.sheet.inventory].sort(
      (a, b) => a.priority - b.priority || (b.alignment ?? -1) - (a.alignment ?? -1) || a.name.localeCompare(b.name),
    )[0];
    expect(lead.name).toBe('Sword of Courage');
    expect(gearArtFor(lead as { kind: 'loot' | 'essential'; name: string })).toBe('sword');
  });

  it('stays generic: no named person in the shared text', () => {
    const text = CORE_ARMOURY.map((i) => `${i.name} ${i.value} ${i.description}`).join(' ');
    expect(text).not.toMatch(/\b(Steve|Juniper|he|she|his|her|him)\b/i);
  });

  it('is what the Steve demo shows for each of its items', () => {
    for (const item of steve.sheet.inventory) {
      const core = coreItemFor(item.kind as 'loot' | 'essential', item.name);
      expect(core, item.name).toBeDefined();
      expect(item.description).toBe(core!.description);
    }
  });

  it('keeps an item its own scores and notes', () => {
    const item = withCoreItemText({ id: 'x', kind: 'essential', name: 'good sleep', description: 'mine', priority: 2, alignment: 40, personalContext: 'note' });
    expect(item).toMatchObject({ id: 'x', name: 'Cowl of Sleep', priority: 2, alignment: 40, personalContext: 'note' });
    expect(withCoreItemText({ ...item, name: 'Something Else', description: 'keep' }).description).toBe('keep');
  });
});
