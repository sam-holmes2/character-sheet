import type { SheetV2 } from './types';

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
