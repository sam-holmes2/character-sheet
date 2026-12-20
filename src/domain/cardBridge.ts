/**
 * Neutral UI contract for the local dev card queue bridge (`/__cards`).
 * The local plugin supplies the backing store; the UI only renders what the bridge returns.
 */

export const CARD_KINDS = ['flag', 'notice', 'review', 'question', 'prompt', 'confirm', 'triage'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export interface CardOption {
  label: string;
  effect?: string;
}

/** One thing the user does on an Ops card: numbered, at most one command, and what they see when it worked. */
export interface CardStep {
  title: string;
  command?: string;
  expect: string;
}

export interface CardImage {
  src: string;
  label?: string;
  caption?: string;
}

export type ComparisonImageLayout =
  | { kind: 'pair-columns'; pairs: [CardImage, CardImage][] }
  | { kind: 'flat'; isSinglePair: boolean; images: readonly CardImage[] };

/**
 * Arranges comparison images into Before/After columns when 2+ pairs exist,
 * keeps a single pair side-by-side (2 columns), and leaves mixed/variant lists flat.
 */
export function groupComparisonPairs(images: readonly CardImage[]): ComparisonImageLayout {
  const isPairs =
    images.length >= 2 &&
    images.length % 2 === 0 &&
    images.every((img, idx) =>
      idx % 2 === 0
        ? /^(current|before|old)\b/i.test(img.label ?? '')
        : /^(new|after|v\d)\b/i.test(img.label ?? ''),
    );
  if (isPairs && images.length >= 4) {
    const pairs: [CardImage, CardImage][] = [];
    for (let i = 0; i < images.length; i += 2) {
      pairs.push([images[i], images[i + 1]]);
    }
    return { kind: 'pair-columns', pairs };
  }
  return { kind: 'flat', isSinglePair: isPairs, images };
}

export const CARD_IMAGE_SRC_PATTERN = /^\/assets\/[A-Za-z0-9._/-]+\.(webp|png|jpe?g|svg)$/;

export interface CsCard {
  id: string;
  kind: CardKind;
  title: string;
  context?: string;
  options: CardOption[];
  /** Index of the recommended option (shown first by the store). */
  recommendation?: number;
  domain?: string;
  category?: CardCategory;
  quick: boolean;
  /** Shown in Showing all; hidden only while the global Sensitive toggle is on. */
  sensitive: boolean;
  chatPrompt?: string;
  /** Legacy single command (cards filed before steps); new cards use `steps`. */
  command?: string;
  /** Numbered steps for Ops cards, each with its own Copy button and expected result. */
  steps?: CardStep[];
  /** Optional visual comparison images served from /assets/. */
  images?: CardImage[];
  /** Set only on snoozed cards: when it rejoins the open queue on its own. */
  snoozedUntil?: string;
}

/** Answers the store accepts besides the card's own options. */
export const NOT_SURE = 'Not sure';
/** Implicit free-text answer: the text travels in the note. */
export const OTHER = 'Other';

/** Bridge actions forwarded to the card store. */
export const CARD_ACTIONS = ['answer', 'skip', 'escalate', 'restore'] as const;
export type CardAction = (typeof CARD_ACTIONS)[number];

export const CARD_ID_PATTERN = /^c_[a-z0-9]{4,40}(-\d{1,4})?$/;

/** Filter buckets for the card queue. */
export const CARD_CATEGORIES = ['Inner', 'Build', 'Book', 'Body', 'Upkeep', 'Ops'] as const;
export type CardCategory = (typeof CARD_CATEGORIES)[number];

/** Maximum characters accepted for card option labels and effects. */
export const OPTION_TEXT_MAX = 2000;

export interface CardQueue {
  /** Open cards in the chosen category (or all), best first; the slot shows the first not passed. */
  cards: CsCard[];
  total: number;
  /** Open cards per category; categories with none are left out. */
  counts: Partial<Record<CardCategory, number>>;
}

/** Splits the ranked open list into the filtered card list and category counts. */
export function cardQueue(cards: CsCard[], category: unknown): CardQueue {
  const counts: Partial<Record<CardCategory, number>> = {};
  for (const c of cards) if (c.category) counts[c.category] = (counts[c.category] ?? 0) + 1;
  const chosen = CARD_CATEGORIES.includes(category as CardCategory) ? (category as CardCategory) : null;
  return { cards: chosen ? cards.filter((c) => c.category === chosen) : cards, total: cards.length, counts };
}

/**
 * "All" list: every open card in score order, except while the global Sensitive toggle
 * is on, when sensitive cards drop out but still count.
 */
export function allCardsView(cards: CsCard[], sensitiveHidden: boolean): { shown: CsCard[]; hidden: number } {
  const shown = sensitiveHidden ? cards.filter((c) => !c.sensitive) : cards;
  return { shown, hidden: cards.length - shown.length };
}
