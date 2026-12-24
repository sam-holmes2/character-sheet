/**
 * Compass: a few quick questions in one of four moods, one for each element, whose answers fill in the real sheet.
 * An answer is written the way Chat writes an offer, so `readOffers` decides what it adds and nothing is saved twice.
 * The questions themselves are in compassQuestions.ts. Nothing here talks to a network or saves anything.
 */
import { readOffers, withoutQuests } from './chatChanges';
import type { ElementId, SheetOperation, SheetV2 } from './types';

export type CompassMode = ElementId;
export const COMPASS_MODES: readonly CompassMode[] = ['water', 'fire', 'earth', 'air'];

/** One change, as Chat's `changes` list has it. */
export type Change = Record<string, unknown>;

export interface Choice {
  label: string;
  /** What it adds. Without it, or `then`, the answer is only an answer. */
  add?: Change[];
  /** A few words back, shown with what will change. */
  say?: string;
  /** What to ask next, before anything is added. */
  then?: Step;
  /** What to draw, when it is not what is added. */
  picture?: Change;
}

/** An answer in their own words, which take the place of `slot` in what follows. */
export interface OwnWords {
  hint: string;
  slot: '$1' | '$2';
  add?: Change[];
  then?: Step;
  say?: string;
  /** What to use if they would rather not say, so a name is never the price of an answer. */
  plain?: string;
  /** Shown when the words cannot be used, such as a year that is not one. */
  help?: string;
}

export interface Step {
  ask: string;
  /** Asks what to call the picked answer on the same screen, with its general name already in the box, and adds it from there. */
  inline?: true;
  choices?: Choice[];
  own?: OwnWords;
}

export interface Question extends Step {
  id: string;
  /** Kind enough for a hard day. */
  soft?: boolean;
}

export interface CompassMemory {
  /** When each question was last answered or skipped. */
  seen: Record<string, string>;
  /** They asked for questions written about them, which sends the sheet to Google. */
  forMe?: boolean;
  written?: (Question & { mode: CompassMode })[];
  writtenAt?: string;
}
export const NEW_MEMORY: CompassMemory = { seen: {} };

export const ROUND = 5;
const HARD_DAY_ROUND = 3;
const CHOICES = 4;
const REST_DAYS = 21;
const DAY_MS = 86_400_000;
const WRITTEN_PER_ROUND = 3;

/** Puts their words wherever a later part of the question left room for them. */
export function fill<T>(part: T, slot: string, words: string): T {
  if (typeof part === 'string') return part.split(slot).join(words) as T;
  if (Array.isArray(part)) return part.map((x) => fill(x, slot, words)) as T;
  if (part && typeof part === 'object') {
    // `slot` names the gap itself, so it stays as it is.
    return Object.fromEntries(Object.entries(part).map(([k, v]) => [k, k === 'slot' ? v : fill(v, slot, words)])) as T;
  }
  return part;
}

/** Exactly what an answer would do to this sheet. Empty when it is there already. */
export function changesFor(add: readonly Change[] | undefined, sheet: SheetV2, todayIso: string): SheetOperation[] {
  // Chat can offer a finished Quest again when asked. Nobody asked here, so one they have done stays done.
  return add?.length ? withoutQuests(readOffers(add, sheet, todayIso), sheet.quests) : [];
}

/** Leaves out answers that would do nothing, and gives back nothing when too little is left to ask. */
export function usable<T extends Step>(step: T, sheet: SheetV2, todayIso: string, rng: () => number = Math.random): T | null {
  const works = (step.choices ?? []).flatMap((c): Choice[] => {
    if (c.then) {
      const then = usable(c.then, sheet, todayIso, rng);
      return then ? [{ ...c, then }] : [];
    }
    return !c.add || changesFor(c.add, sheet, todayIso).length ? [c] : [];
  });
  const real = works.filter((c) => c.add || c.then);
  if (!step.own && real.length < 2) return null;
  // Too many to take in at once: a different few each time, kept in the order they were written.
  const picked = new Set(works.length > CHOICES ? shuffle(works, rng).slice(0, CHOICES) : works);
  return { ...step, choices: works.filter((c) => picked.has(c)) };
}

function shuffle<T>(rows: readonly T[], rng: () => number): T[] {
  const out = [...rows];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Which part of the sheet a question is about, from what its answers add. */
export function partOf(step: Step): string {
  const kindIn = (s: Step): string | undefined => {
    for (const c of s.choices ?? []) {
      const kind = c.add?.[0]?.kind ?? (c.then && kindIn(c.then));
      if (kind) return String(kind);
    }
    return (s.own?.add?.[0]?.kind as string | undefined) ?? (s.own?.then && kindIn(s.own.then));
  };
  return kindIn(step) ?? 'talk';
}

function isEmpty(part: string, sheet: SheetV2): boolean {
  switch (part) {
    case 'main_quest': return !sheet.mainQuest.title.trim();
    case 'skill': return !sheet.skills.length;
    case 'enemy': case 'minion': return !sheet.enemies.length;
    case 'ally': return !sheet.allies.some((a) => a.kind !== 'scene');
    case 'value': return !sheet.inventory.some((i) => i.kind === 'loot');
    case 'need': return !sheet.inventory.some((i) => i.kind !== 'loot');
    case 'quest': case 'habit': return !sheet.quests.length;
    case 'achievement': return !sheet.achievements.length;
    case 'event': case 'period': return !sheet.story.timelineEvents.length && !sheet.story.lifePeriods.length;
    default: return false;
  }
}

/**
 * The next few questions. New ones come first, gaps in the sheet before parts that have plenty, and one part of the
 * sheet never fills the round. An answered or skipped question rests for a while, unless there is little else to ask.
 */
export function nextRound(questions: readonly Question[], { sheet, memory, mode, hardDay, todayIso, nowMs, rng = Math.random }: {
  sheet: SheetV2; memory: CompassMemory; mode: CompassMode; hardDay: boolean; todayIso: string; nowMs: number; rng?: () => number;
}): Question[] {
  const size = hardDay ? HARD_DAY_ROUND : ROUND;
  const restedAt = (q: Question) => Date.parse(memory.seen[q.id] ?? '') || 0;
  // On a hard day only the questions written to be gentle: nobody has checked the others for that.
  const written = hardDay || !memory.forMe ? [] : (memory.written ?? []).filter((q) => q.mode === mode && !memory.seen[q.id]);
  const ready = (rows: readonly Question[]) => rows.flatMap((q) => usable(q, sheet, todayIso, rng) ?? []);
  const mine = ready(written).slice(0, WRITTEN_PER_ROUND);
  const all = ready(shuffle(questions.filter((q) => !hardDay || q.soft), rng));
  const rested = all.filter((q) => nowMs - restedAt(q) >= REST_DAYS * DAY_MS);
  const pool = rested.length + mine.length >= HARD_DAY_ROUND ? rested : [...all].sort((a, b) => restedAt(a) - restedAt(b)).slice(0, HARD_DAY_ROUND);
  const round = [...mine];
  const count = new Map<string, number>();
  for (const q of round) count.set(partOf(q), (count.get(partOf(q)) ?? 0) + 1);
  while (round.length < size && pool.length) {
    const cost = (q: Question) => (count.get(partOf(q)) ?? 0) * 2 - (isEmpty(partOf(q), sheet) ? 1 : 0);
    const best = pool.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    pool.splice(pool.indexOf(best), 1);
    round.push(best);
    count.set(partOf(best), (count.get(partOf(best)) ?? 0) + 1);
  }
  return shuffle(round, rng);
}

/** Built-in enemies are named in capitals ("ANTAGONISM"), which shouts in a sentence. Names someone typed stay as they are. */
export const calmNames = (text: string, sheet: SheetV2): string =>
  sheet.enemies.filter((e) => e.creatureKey && !e.playerText?.name && /^[^a-z]{4,}$/.test(e.name)).reduce((t, e) => t.replaceAll(e.name, e.name[0] + e.name.slice(1).toLowerCase()), text);
