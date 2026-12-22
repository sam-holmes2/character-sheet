import { coreItemFor, coreItemsOfKind } from '../domain/armoury';
import type { InventoryItem, InventoryKind } from '../domain/types';
import { PAINTED_ART } from './artManifest';

export const inventorySectionArt = {
  loot: PAINTED_ART.inventoryWeaponsGroup,
  essential: PAINTED_ART.inventoryArmorGroup,
} satisfies Record<InventoryKind, string>;

// A value and a need can share a name. Keep saved kinds and scores intact.
function displayGear(kind: InventoryKind, name: string) {
  return coreItemFor(kind, name) ?? coreItemFor(kind === 'loot' ? 'essential' : 'loot', name);
}

export function inventoryItemArt({ kind, name, gearArt }: Pick<InventoryItem, 'kind' | 'name' | 'gearArt'>) {
  if (kind === 'loot' && gearArt === 'axe') return PAINTED_ART.inventoryAxe;
  if (kind === 'essential' && gearArt === 'plate') return PAINTED_ART.inventoryPlate;
  const core = gearArt
    ? coreItemsOfKind(kind).find((item) => item.icon === gearArt)
    : displayGear(kind, name);
  return core ? `/assets/gear/${core.icon}.webp` : undefined;
}

// Resolve legacy catalogue names for display only. Art overrides never rename an item.
export function inventoryLabel(item: Pick<InventoryItem, 'kind' | 'name'>) {
  return displayGear(item.kind, item.name)?.gearName ?? item.name;
}

/** A missing custom painting can use the Inventory symbol unless the player opted out. */
export function inventoryPinArt(item?: InventoryItem) {
  if (item?.gearArt === 'none') return undefined;
  return (item && inventoryItemArt(item)) ?? PAINTED_ART.inventorySatchel;
}
