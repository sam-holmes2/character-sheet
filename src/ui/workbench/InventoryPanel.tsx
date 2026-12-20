import { PAINTED_ART } from '../../assets/artManifest';
import type { InventoryItem, InventoryKind } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { Tooltip } from '../components/Tooltip';

interface InventoryPanelProps {
  onOpenDomain: () => void;
}

const DEFAULT_VISIBLE = 3;

/** Values are Weapons (what you fight with); needs are Armor (what keeps you going). */
export const INVENTORY_COLUMNS: readonly {
  kind: InventoryKind;
  title: string;
  metric: string;
  icon: string;
  tone: string;
}[] = [
  { kind: 'loot', title: 'Weapons', metric: 'lived', icon: PAINTED_ART.roleDPS, tone: 'is-weapon' },
  { kind: 'essential', title: 'Armor', metric: 'covered', icon: PAINTED_ART.roleTank, tone: 'is-armor' },
];

function topItems(items: readonly InventoryItem[], kind: InventoryKind): InventoryItem[] {
  return items
    .filter((i) => i.kind === kind)
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
    .slice(0, DEFAULT_VISIBLE);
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

      <div className="cs-inventory-cols">
        {INVENTORY_COLUMNS.map((col) => {
          const items = topItems(sheet.inventory, col.kind);
          return (
            <div key={col.kind} className={`cs-inventory-col ${col.tone}`}>
              <div className="cs-inventory-col-head">
                <img src={col.icon} alt="" />
                <span>{col.title}</span>
              </div>
              {items.length === 0 ? (
                <p className="cs-muted">None yet.</p>
              ) : (
                items.map((item) => (
                  <Tooltip key={item.id} content={item.description || item.name}>
                    <button type="button" className="cs-inventory-item" onClick={onOpenDomain}>
                      <span className="cs-inventory-name">{item.name}</span>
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
          );
        })}
      </div>
    </section>
  );
}
