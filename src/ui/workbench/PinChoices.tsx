import { useState } from 'react';
import { useCatalogueView } from '../../state/useCatalogueView';
import { getAllyArt } from '../../assets/allyArt';
import { inventoryLabel, inventoryPinArt } from '../../assets/inventoryArt';
import { getCreatureArt } from '../../assets/artManifest';
import { sortEnemiesByThreatPriority } from '../../domain/belts';
import { enemyArtKey, enemyLabel, resolveEnemyArt } from '../format';
import { HeaderPicker } from './HeaderPicker';

type Slot = 'enemy' | 'item' | 'ally';
type More = Partial<Record<Slot, { label: string; open: () => void }>>;

export function usePinChoices() {
  const { sheet, applyOperations, togglePinAlly } = useCatalogueView();
  const [picker, setPicker] = useState<{ slot: Slot; anchor: HTMLElement } | null>(null);
  const cfg = sheet.headerConfig;
  const allies = sheet.allies.filter(a => a.kind !== 'scene');
  const enemy = sheet.enemies.find(e => e.id === cfg.headerEnemyId) ?? sortEnemiesByThreatPriority(sheet.enemies)[0];
  const item = sheet.inventory.find(i => i.id === cfg.headerItemId) ?? [...sheet.inventory].sort((a,b) =>
    a.priority - b.priority || (b.alignment ?? -1) - (a.alignment ?? -1) || a.name.localeCompare(b.name))[0];
  const ally = allies.find(a => a.pinnedToHeader) ?? (cfg.showAlly ? allies[0] : undefined);

  function dialog(more: More) {
    if (!picker) return null;
    const { slot, anchor } = picker;
    const choices = slot === 'enemy' ? {
      title: 'Choose an enemy', current: enemy?.id,
      options: sheet.enemies.map(e => ({ id: e.id, name: enemyLabel(e),
        detail: e.name, art: getCreatureArt(enemyArtKey(e), e.rank - 1, 'full') ?? resolveEnemyArt(enemyArtKey(e), e.rank) })),
      onSelect: (headerEnemyId: string) => applyOperations([{ type: 'updateHeaderConfig', patch: { headerEnemyId } }]),
    } : slot === 'item' ? {
      title: 'Choose a weapon or armor', current: item?.id,
      options: sheet.inventory.map(i => ({ id: i.id, name: inventoryLabel(i), detail: i.kind === 'loot' ? 'Weapon' : 'Armor',
        art: inventoryPinArt(i) })),
      onSelect: (headerItemId: string) => applyOperations([{ type: 'updateHeaderConfig', patch: { headerItemId } }]),
    } : {
      title: 'Choose an ally', current: ally?.id,
      options: allies.map(a => ({ id: a.id, name: a.name, art: getAllyArt(a.artKey) })),
      onSelect: togglePinAlly,
    };
    return <HeaderPicker gear={slot === 'item'} {...choices} more={more[slot]} anchor={anchor} onClose={() => setPicker(null)} />;
  }

  return { enemy, item, ally, dialog, hasAllies: !!allies.length,
    open: (slot: Slot, anchor: HTMLElement) => setPicker({ slot, anchor }) };
}

export function PhonePins({ openDomain }: { openDomain: (key: 'enemies' | 'inventory' | 'allies') => void }) {
  const pins = usePinChoices();
  const { enemy, item, ally } = pins;
  const buttons = [
    { slot: 'enemy', name: enemy && enemyLabel(enemy),
      art: enemy && (getCreatureArt(enemyArtKey(enemy), enemy.rank - 1, 'full') ?? resolveEnemyArt(enemyArtKey(enemy), enemy.rank)) },
    { slot: 'item', name: item && inventoryLabel(item), art: item && inventoryPinArt(item) },
    { slot: 'ally', name: ally?.name ?? (pins.hasAllies ? 'Allies' : undefined), art: getAllyArt(ally?.artKey ?? 'DogGolden') },
  ] as const;
  if (!buttons.some(b => b.name)) return null;
  return <div className="csm-pins">
    {buttons.map(b => b.name && <button key={b.slot} type="button" className={'cs-header-slot is-' + b.slot}
      aria-haspopup="dialog" onClick={e => pins.open(b.slot, e.currentTarget)}>
      {b.art && <img src={b.art} alt="" />}<span>{b.name}</span>
    </button>)}
    {pins.dialog({
      enemy: { label: 'Open Enemies', open: () => openDomain('enemies') },
      item: { label: 'Open Inventory', open: () => openDomain('inventory') },
      ally: { label: 'Open Allies', open: () => openDomain('allies') },
    })}
  </div>;
}
