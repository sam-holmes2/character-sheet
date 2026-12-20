import { describe, expect, it } from 'vitest';
import { CORE_ARMOURY, coreItemFor, coreItemsOfKind, withCoreItemText } from './armoury';
import steve from './demo/steve.json';

describe('core armoury', () => {
  it('has weapons and armor with unique names and real descriptions', () => {
    expect(coreItemsOfKind('loot').length).toBeGreaterThanOrEqual(12);
    expect(coreItemsOfKind('essential').length).toBeGreaterThanOrEqual(12);
    const keys = CORE_ARMOURY.map((i) => `${i.kind}:${i.name.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const i of CORE_ARMOURY) expect(i.description.length, i.name).toBeGreaterThan(20);
  });

  it('stays generic: no named person in the shared text', () => {
    const text = CORE_ARMOURY.map((i) => `${i.name} ${i.description}`).join(' ');
    expect(text).not.toMatch(/\b(Steve|Rowan|he|she|his|her|him)\b/i);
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
    expect(item).toMatchObject({ id: 'x', name: 'Good Sleep', priority: 2, alignment: 40, personalContext: 'note' });
    expect(withCoreItemText({ ...item, name: 'Something Else', description: 'keep' }).description).toBe('keep');
  });
});
