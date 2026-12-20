import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALLY_ART,
  CLASS_ANIMAL_ART,
  CLASS_ART,
  CREATURE_ART,
  EMBLEMS,
  PAINTED_ART,
  getAllyArt,
  getClassArt,
  getCreatureArt,
  getSkillCardArt,
} from './artManifest';

describe('artManifest', () => {
  it('uses the high-res painted logo and every emblem and painted path exists on disk', () => {
    expect(EMBLEMS.scrollLogo).toBe(PAINTED_ART.logo);
    expect(EMBLEMS.levelCrest).toBe('/assets/emblems/warlock-flame-2.webp');
    for (const url of [...Object.values(EMBLEMS), ...Object.values(PAINTED_ART)]) {
      expect(existsSync(fileURLToPath(new URL(`../../public${url}`, import.meta.url))), url).toBe(true);
    }
    expect(PAINTED_ART.inventorySatchel).toBe('/assets/painted/inventorySatchel.webp');
    expect(PAINTED_ART.uiSlider).toBe('/assets/painted/uiSlider.webp');
  });

  it('defaults getClassArt and getSkillCardArt to animal class portraits', () => {
    expect(Object.keys(CLASS_ART)).toHaveLength(27);
    expect(Object.keys(CLASS_ANIMAL_ART)).toHaveLength(27);
    expect(Object.keys(CREATURE_ART)).toHaveLength(18);
    expect(Object.keys(ALLY_ART)).toHaveLength(52);

    const expectedAnimalKnight = CLASS_ANIMAL_ART.knight.ranks[2]?.portrait;
    expect(expectedAnimalKnight).toBe('/assets/classes/knight-r2-v3.webp');
    expect(getClassArt('knight', 2, 'portrait')).toBe(expectedAnimalKnight);
    expect(getSkillCardArt('knight', 2)).toBe(expectedAnimalKnight);

    for (const entry of Object.values(CLASS_ANIMAL_ART)) {
      for (const pair of Object.values(entry.ranks)) {
        for (const url of [pair?.portrait, pair?.['compact-portrait']]) {
          if (url?.startsWith('/assets/classes/')) {
            expect(existsSync(fileURLToPath(new URL(`../../public${url}`, import.meta.url))), url).toBe(true);
          }
        }
      }
    }

    // Explicit human style still resolves human class art when requested.
    expect(getClassArt('knight', 2, 'portrait', 1, 'human')).not.toBe(expectedAnimalKnight);
    expect(getClassArt('knight', 2, 'icon')).toBe(expectedAnimalKnight);
    expect(getCreatureArt('dragon', 2, 'portrait')).toMatch(/^\/assets\/stock\/.+\.webp$/);
    expect(getAllyArt('DogGolden', 'portrait')).toMatch(/^\/assets\/stock\/.+\.webp$/);
    expect(getClassArt('nonexistent', 0, 'portrait')).toBeUndefined();
  });
});
