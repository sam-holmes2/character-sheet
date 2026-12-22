import { inventoryLabel, inventoryItemArt, inventorySectionArt } from '../../assets/inventoryArt';
import type { InventoryItem, InventoryKind } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { Tooltip } from '../components/Tooltip';

interface InventoryPanelProps {
  onOpenDomain: () => void;
}

/** Values are Weapons (what you fight with); needs are Armor (what keeps you going). */
export const INVENTORY_COLUMNS: readonly {
  kind: InventoryKind;
  title: string;
  metric: string;
  icon: string;
  tone: string;
}[] = [
  { kind: 'loot', title: 'Weapons', metric: 'lived', icon: inventorySectionArt.loot, tone: 'is-weapon' },
  {
    kind: 'essential',
    title: 'Armor',
    metric: 'covered',
    icon: inventorySectionArt.essential,
    tone: 'is-armor',
  },
];

function rankedItems(items: readonly InventoryItem[], kind: InventoryKind): InventoryItem[] {
  return items
    .filter((i) => i.kind === kind)
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

export function InventoryPanel({ onOpenDomain }: InventoryPanelProps) {
  const { sheet } = useSheetStore();

  return (
    <section className="cs-panel cs-inventory-panel" aria-label="Inventory">
      <h2 className="cs-panel-title">
        <Tooltip content="Open the full Inventory with both quadrants">
          <button type="button" className="cs-heading-link is-gold" onClick={onOpenDomain}>
            <span>Inventory</span>
            <span className="cs-heading-count">{sheet.inventory.length} ↗</span>
          </button>
        </Tooltip>
      </h2>

      <InventoryPair onSelect={onOpenDomain} />
    </section>
  );
}

export function InventoryPair({
  onSelect,
  onAdd,
}: {
  onSelect: (item: InventoryItem) => void;
  onAdd?: (kind: InventoryKind) => void;
}) {
  const { sheet } = useSheetStore();
  return (
    <div className="cs-inventory-cols">
      {INVENTORY_COLUMNS.map((col) => {
        const items = rankedItems(sheet.inventory, col.kind);
        return (
          <div key={col.kind} className={`cs-inventory-col ${col.tone}`}>
            <div className="cs-inventory-col-head">
              <img src={col.icon} alt="" />
              <span>{col.title}</span>
            </div>
            <div className={onAdd ? 'cs-inventory-list is-editable' : 'cs-inventory-list'}>
              {items.length === 0 ? (
                <p className="cs-muted">None yet.</p>
              ) : (
                items.map((item) => (
                  <Tooltip key={item.id} content={onAdd ? null : item.description || inventoryLabel(item)}>
                    <button type="button" className="cs-inventory-item" onClick={() => onSelect(item)}>
                      <span className="cs-inventory-label">
                        {inventoryItemArt(item) && (
                          <img src={inventoryItemArt(item)} alt="" className="cs-gear-art" />
                        )}
                        <span className="cs-inventory-name">{inventoryLabel(item)}</span>
                        <span className="cs-gear-score">
                          {item.alignment === undefined ? '—' : item.alignment + '%'}
                        </span>
                      </span>
                      {item.alignment !== undefined && (
                        <span className="cs-inventory-meter" aria-label={`${item.alignment}% ${col.metric}`}>
                          <span style={{ width: `${Math.max(0, Math.min(100, item.alignment))}%` }} />
                        </span>
                      )}
                    </button>
                  </Tooltip>
                ))
              )}
            </div>
            {onAdd && (
              <button type="button" className="cs-btn cs-btn-gold" onClick={() => onAdd(col.kind)}>
                {col.kind === 'loot' ? '+ Add Weapon' : '+ Add Armor'}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
