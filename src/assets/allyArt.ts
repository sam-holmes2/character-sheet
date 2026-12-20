import { ALLY_ART as CURATED_ALLY_ART, type AllyArtEntry, type AllyFraming } from './artManifest';
import { ALLY_STOCK_ART } from './allyStockArt';

const CUSTOM_ALLY_ART: Record<string, AllyArtEntry & { label?: string; hint?: string }> = {
  DogPaleGolden: {
    label: 'Pale Golden Retriever',
    hint: 'Warm, loyal, goofy softie companion.',
    full: '/assets/stock/dog-pale-golden.webp',
    portrait: '/assets/stock/dog-pale-golden.webp',
    style: 'animal',
  },
};

/** Every Ally art choice: the reviewed registry plus the legacy keepsakes and scenes. Import ally art from here. */
export const ALLY_ART: Record<string, AllyArtEntry & { label?: string; hint?: string }> = {
  ...CURATED_ALLY_ART,
  ...ALLY_STOCK_ART,
  ...CUSTOM_ALLY_ART,
};

/** Curated minimal Ally art picker matching the bold-inked dark-storybook CS style (no generic AI stock). */
export const ALLY_PICKER_KEYS: readonly string[] = [
  'FoxRed',
  'FoxSilver',
  'OwlBarnCorrected',
  'OwlSnowy',
  'Hound',
  'DogPaleGolden',
  'DogGolden',
  'CatShort',
  'CatLong',
  'Rabbit',
  'SeatedListener',
  'WomanAdult',
  'ManAdultSquare',
  'WomanOlderSquare',
  'ManOlder',
  'WomanYoungSquare',
  'ManYoungSquare',
  'WarmMug',
  'SharedMeal',
  'legacy-book-grounded-v5',
  'legacy-lantern',
];

export function getAllyArt(key: string, framing: AllyFraming = 'portrait'): string | undefined {
  const entry = ALLY_ART[key];
  if (!entry) return undefined;
  return entry[framing] ?? entry.portrait ?? entry.full ?? entry.thumbnail;
}
