import { getAllyArt } from '../../assets/allyArt';
import { getClassArt, getCreatureArt } from '../../assets/artManifest';
import { inventoryItemArt } from '../../assets/inventoryArt';
import { CORE_CLASSES } from '../../domain/catalogue';
import type { Change, Choice } from '../../domain/compass';

function artOf(change: Change | undefined): string | undefined {
  const name = String(change?.name ?? '');
  switch (change?.kind) {
    case 'skill': {
      const core = CORE_CLASSES.find((c) => c.className === change.class);
      return core && getClassArt(core.classArtKey, 1, 'full', 1, 'animal');
    }
    case 'enemy': return getCreatureArt(String(change.creature), 1, 'full');
    case 'ally': return getAllyArt(String(change.picture));
    case 'value': return inventoryItemArt({ kind: 'loot', name });
    case 'need': return inventoryItemArt({ kind: 'essential', name });
    default: return undefined;
  }
}

export const choiceArt = (c: Choice): string | undefined => artOf(c.picture ?? c.add?.[0]);

/** Pictures only when every answer has one and they tell the answers apart. */
export function picturesFor(choices: readonly Choice[]): (string | undefined)[] | null {
  const art = choices.map(choiceArt);
  return art.length > 1 && art.every(Boolean) && new Set(art).size === art.length ? art : null;
}
