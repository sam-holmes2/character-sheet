import { expect, it } from 'vitest';
import { inventoryItemArt, inventoryLabel } from './inventoryArt';

it('resolves an existing name across categories while respecting an icon override', () => {
  const item = { name: 'Wonder', kind: 'essential' as const };
  expect(inventoryLabel(item)).toBe('Spyglass of Wonder');
  expect(inventoryItemArt(item)).toBe('/assets/gear/spyglass-of-wonder.webp');
  expect(inventoryItemArt({ ...item, gearArt: 'none' })).toBeUndefined();
  expect(inventoryItemArt({ ...item, gearArt: 'key-of-autonomy' })).toBe('/assets/gear/key-of-autonomy.webp');
  expect(inventoryLabel({ name: 'Peace', kind: 'loot' })).toBe('Talisman of Tranquillity');
  expect(inventoryLabel({ ...item, name: 'Custom gear' })).toBe('Custom gear');
});
