import allyPaintings from './allyPaintings.json';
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

// Keep all existing Ally IDs and use approved paintings at every size.
for (const [key, url] of Object.entries(allyPaintings)) {
  ALLY_ART[key] = { ...ALLY_ART[key], portrait: url, full: url, thumbnail: url };
}

type Painting = keyof typeof allyPaintings;
export const ALLY_PICKER_KEYS = Object.keys(allyPaintings) as readonly Painting[];

// Translate retired choices at display time. Never rewrite a saved key just to show new art.
const replacements: Partial<Record<string, Painting>> = {
  DogPaleGolden: 'DogGolden', Hound: 'DogGolden', 'golden-retriever': 'DogGolden',
  'border-collie': 'DogGolden', greyhound: 'DogGolden', 'shiba-inu': 'DogGolden',
  FoxRed: 'CatShort', FoxSilver: 'CatLong', 'black-cat': 'CatShort',
  tuxedo: 'CatShort', tabby: 'CatShort', Hamster: 'Rabbit', GuineaPig: 'Rabbit',
  'human-cartographer': 'ManAdultSquare', 'high-elf-librarian': 'WomanAdult',
  'legacy-blanket': 'WarmMug', 'legacy-guitar': 'SharedMeal', 'legacy-table': 'SharedMeal',
  'legacy-book': 'legacy-book-grounded-v5', 'legacy-library': 'legacy-book-grounded-v5',
  'legacy-brush-kit': 'legacy-book-grounded-v5', 'legacy-hand-tool': 'legacy-book-grounded-v5',
  'legacy-pocket-watch': 'WarmMug', 'legacy-stag': 'Rabbit',
};

export function displayedAllyKey(key: string): Painting {
  if (Object.prototype.hasOwnProperty.call(allyPaintings, key)) return key as Painting;
  const base = key.replace(/-alternate$/, '');
  return Object.prototype.hasOwnProperty.call(replacements, base) ? replacements[base]! : 'legacy-lantern';
}

export function getAllyArt(key: string, _framing: AllyFraming = 'portrait'): string | undefined {
  return allyPaintings[displayedAllyKey(key)];
}
