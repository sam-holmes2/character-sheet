import { applySheetOperations, makeId, newEnemyOperation } from './actions';
import { CORE_BESTIARY, CORE_CLASSES } from './catalogue';
import { quickQuest } from './quickQuest';
import type { NewQuestInput, SheetOperation, SheetV2 } from './types';

/** What a new player has filled in so far. Every part may be left empty. */
export interface StarterDraft {
  name: string;
  quest: string;
  /** A class art key from the shared skills, or empty. */
  skill: string;
  /** A creature key from the shared enemies, or empty. */
  enemy: string;
  /** The Quest words they asked to keep as typed, though they also say when. */
  asTyped?: string;
}

export const EMPTY_DRAFT: StarterDraft = { name: '', quest: '', skill: '', enemy: '' };

/** Reads a half-finished draft kept on the device. Anything unreadable counts as empty. */
export function readDraft(raw: string | null): StarterDraft {
  if (!raw) return EMPTY_DRAFT;
  try {
    const got = JSON.parse(raw) as Partial<Record<keyof StarterDraft, unknown>> | null;
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    return { name: text(got?.name), quest: text(got?.quest), skill: text(got?.skill), enemy: text(got?.enemy), ...(got?.asTyped ? { asTyped: text(got.asTyped) } : {}) };
  } catch {
    return EMPTY_DRAFT;
  }
}

/** The sheet with the draft on it, built in one go so a single Undo takes it all back. */
export function starterSheet(sheet: SheetV2, draft: StarterDraft, todayIso: string, now: Date, said: NewQuestInput | null = null): SheetV2 {
  const ops: SheetOperation[] = [];
  if (draft.quest.trim()) {
    ops.push({ type: 'addQuest', quest: said ?? quickQuest({ title: draft.quest, repeat: 'once', days: [], time: '' }, todayIso, now) });
  }
  const skill = CORE_CLASSES.find((c) => c.classArtKey === draft.skill);
  if (skill) ops.push({ type: 'addSkill', skill: { id: makeId('skill'), classArtKey: skill.classArtKey, name: skill.name } });
  const enemy = CORE_BESTIARY.find((e) => e.creatureKey === draft.enemy);
  if (enemy) ops.push(newEnemyOperation({ creatureKey: enemy.creatureKey, name: enemy.name }));
  return applySheetOperations({ ...sheet, name: draft.name.trim() || sheet.name }, ops, todayIso).sheet;
}
