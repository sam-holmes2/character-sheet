import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALLY_ART, ALLY_PICKER_KEYS, getAllyArt } from './allyArt';
import { ALLY_STOCK_ART } from './allyStockArt';

describe('ally art catalogue', () => {
  it('adds the legacy keepsakes and scenes without duplicating a curated choice', () => {
    expect(Object.keys(ALLY_STOCK_ART)).toHaveLength(36);
    expect(Object.keys(ALLY_ART)).toHaveLength(52 + 36 + 1);
    expect(ALLY_ART.DogPaleGolden).toBeDefined();
    const pairs = Object.values(ALLY_ART).filter((e) => e.stockId).map((e) => `${e.stockId}/${e.variantId}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('keeps the curated Ally picker minimal and backed by valid stock assets', () => {
    expect(ALLY_PICKER_KEYS.length).toBeLessThanOrEqual(24);
    for (const key of ALLY_PICKER_KEYS) {
      expect(ALLY_ART[key], key).toBeDefined();
      expect(getAllyArt(key)).toMatch(/^\/assets\/stock\//);
    }
  });

  it('serves every legacy file and frames scenes as scenes', () => {
    for (const entry of Object.values(ALLY_STOCK_ART)) {
      expect(existsSync(fileURLToPath(new URL(`../../public${entry.full}`, import.meta.url))), entry.full).toBe(true);
      expect(Boolean(entry.thumbnail)).toBe(entry.stockId?.startsWith('scene:'));
    }
    expect(getAllyArt('legacy-library', 'thumbnail')).toMatch(/^\/assets\/stock\//);
    expect(getAllyArt('legacy-guitar')).toMatch(/^\/assets\/stock\//);
  });
});
