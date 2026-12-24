import type { SheetV2 } from './types';

/** Set once a visitor chooses "Start my own sheet", so a demo build stops booting Steve. */
export const OWN_SHEET_KEY = 'cs-own-sheet';

export function ownSheetChosen(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(OWN_SHEET_KEY) === '1';
  } catch {
    return false;
  }
}

type Marked = Pick<SheetV2, 'name' | 'skills' | 'allies'>;

/**
 * True for the fictional example, known by the ids it was made with. Never go by the name alone: a real Steve's
 * sheet would be taken for the example and replaced.
 */
export function isSteve(sheet: Marked): boolean {
  // Start-up asks this about the raw saved sheet, before it is repaired. If this threw, the load would stop early
  // and the next edit could be saved over theirs, so it takes nothing for granted.
  const rows: unknown[] = [sheet.skills, sheet.allies].flatMap((list: unknown) => (Array.isArray(list) ? list : []));
  return sheet.name === 'Steve' && rows.some((row) => {
    const id = (row as { id?: unknown } | null | undefined)?.id;
    return typeof id === 'string' && id.startsWith('steve-');
  });
}

/** True while the fictional Steve is on screen. Nothing private may be shown on, or written to, his sheet. */
export function isExampleSheet(sheet: Marked): boolean {
  return isSteve(sheet) && !ownSheetChosen();
}
