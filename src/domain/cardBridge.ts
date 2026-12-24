import type { RoleId } from './types';
/**
 * Neutral UI contract for the local dev card queue bridge (`/__cards`).
 * The local plugin supplies the backing store; the UI only renders what the bridge returns.
 */

export const CARD_KINDS = ['flag', 'notice', 'review', 'question', 'prompt', 'confirm', 'triage'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export interface CardOption {
  label: string;
  effect?: string;
  why?: string;
}

/** One thing the user does on an Ops card: numbered, at most one command, and what they see when it worked. */
export interface CardStep {
  title: string;
  command?: string;
  /** An exact https URL or menu path where the step happens. */
  where?: string;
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
  questionVersion?: string;
  id: string;
  kind: CardKind;
  title: string;
  context?: string;
  options: CardOption[];
  /** Index of the recommended option (shown first by the store). */
  recommendation?: number;
  domain?: string;
  category?: CardCategory;
  /** Set only when something needs the player now; ranks first and gets its own filter. */
  urgent?: UrgentReason;
  related?: CardTarget;
  topic?: string;
  subject?: string;
  element?: CardElement;
  /** Whose question it is: only the player's, or about the app everyone gets. */
  audience?: 'personal' | 'public';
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
  /** Set on a follow-up: the answer it follows, with a few of the player's own words from it. */
  follows?: { id: string; said: string };
  /** Set only on snoozed cards: when it rejoins the open queue on its own. */
  snoozedUntil?: string;
}

export type CardElement = 'Water' | 'Fire' | 'Air' | 'Earth';

/** One role system everywhere: a question's stored element is shown as its party role. */
export const CARD_ROLES: Record<CardElement, { name: RoleId; color: string }> = {
  Air: { name: 'Lead', color: '#9ecae8' },
  Fire: { name: 'DPS', color: '#f08b5a' },
  Earth: { name: 'Tank', color: '#7fc26b' },
  Water: { name: 'Support', color: '#5fb0d6' },
};

export type CardTarget = { kind: 'section'; section: 'skills' | 'enemies' | 'story' } | { kind: 'skill' | 'enemy' | 'quest'; id: string };

export type QuestionFilters = Pick<CsCard, 'topic' | 'subject' | 'element'>;

/** Apply privacy before collecting filter labels. Keep the store's ranking and include
 * older unlabelled questions whenever the corresponding filter is clear. */
export function filterQuestions(cards: CsCard[], sensitiveHidden: boolean, filters: QuestionFilters = {}) {
  const { shown, hidden } = allCardsView(cards, sensitiveHidden);
  const { topic, subject, element } = filters;
  const inTopic = shown.filter((c) => !topic || c.topic === topic);
  const matches = inTopic.filter((c) =>
    (!subject || c.subject === subject) && (!element || c.element === element));
  return {
    shown: matches,
    hidden,
    topics: [...new Set(shown.flatMap((c) => c.topic ? [c.topic] : []))],
    subjects: [...new Set(inTopic.flatMap((c) => c.subject ? [c.subject] : []))],
    elements: [...new Set(shown.flatMap((c) => c.element ? [c.element] : []))],
  };
}

/** Answers the store accepts besides the card's own options. */
export const NOT_SURE = 'Not sure';
/** Implicit free-text answer: the text travels in the note. */
export const OTHER = 'Other';

/** Bridge actions forwarded to the card store. */
export const CARD_ACTIONS = ['answer', 'skip', 'escalate', 'restore', 'later'] as const;
export type CardAction = (typeof CARD_ACTIONS)[number];

export const CARD_ID_PATTERN = /^c_[a-z0-9]{4,40}(-\d{1,4})?$/;

/** Why a card is urgent; mirrors the card store's reasons. */
export const URGENT_REASONS = {
  broken: 'Something you rely on is broken',
  leak: 'Private or work data may leak',
  'data-loss': 'Your data may be lost',
  deadline: 'A real deadline is close',
  blocking: 'Other work is stopped until you answer',
} as const;
export type UrgentReason = keyof typeof URGENT_REASONS;
export const isUrgentReason = (v: unknown): v is UrgentReason => typeof v === 'string' && Object.hasOwn(URGENT_REASONS, v);

/** Filter that shows only urgent cards. Always offered, even at 0, so the player can see nothing needs them now. */
export const URGENT = 'Urgent';
/** Default filter buckets. A card store with its own buckets passes them to cardQueue, so they never live here. */
export const CARD_CATEGORIES: readonly string[] = [URGENT, 'Inner', 'Build', 'Book', 'Body', 'Upkeep', 'Ops', 'Interviews'];
export type CardCategory = string;

/** Maximum characters accepted for card option labels and effects. */
export const OPTION_TEXT_MAX = 2000;

export interface CardQueue {
  /** Open cards in the chosen category (or all), best first; the slot shows the first not passed. */
  cards: CsCard[];
  total: number;
  /** Open cards per category; categories with none are left out. */
  counts: Partial<Record<CardCategory, number>>;
  /** The buckets to offer, in order, when the card store names its own. */
  categories?: readonly CardCategory[];
}

/** Splits the ranked open list into the filtered card list and category counts. */
export function cardQueue(cards: CsCard[], category: unknown, categories: readonly CardCategory[] = CARD_CATEGORIES): CardQueue {
  const counts: Partial<Record<CardCategory, number>> = {};
  // Urgent cards lead every list (stable, so the store's ranking holds within each group).
  const ranked = [...cards.filter((c) => c.urgent), ...cards.filter((c) => !c.urgent)];
  for (const c of ranked) if (c.category) counts[c.category] = (counts[c.category] ?? 0) + 1;
  counts[URGENT] = ranked.filter((c) => c.urgent).length;
  const chosen = typeof category === 'string' && categories.includes(category) ? category : null;
  const pick = chosen === URGENT ? ranked.filter((c) => c.urgent) : chosen ? ranked.filter((c) => c.category === chosen) : ranked;
  return { cards: pick, total: cards.length, counts, ...(categories === CARD_CATEGORIES ? {} : { categories }) };
}

/**
 * "All" list: every open card in score order, except while the global Sensitive toggle
 * is on, when sensitive cards drop out but still count.
 */
export function allCardsView(cards: CsCard[], sensitiveHidden: boolean): { shown: CsCard[]; hidden: number } {
  const shown = sensitiveHidden ? cards.filter((c) => !c.sensitive) : cards;
  return { shown, hidden: cards.length - shown.length };
}
