import type { MeasureId, SheetV2 } from './types';

type Answers = Pick<SheetV2, 'checkIn' | 'lastCheckInAt' | 'measureUpdatedAt'>;

/** When the player last answered this one. Sheets from before per-answer times count every one from the last Check-in. */
export const answeredAt = (sheet: Answers, id: MeasureId): string | undefined =>
  sheet.measureUpdatedAt ? sheet.measureUpdatedAt[id] : sheet.lastCheckInAt;

/** The latest answer, or null when there has never been one: `checkIn` holds a placeholder 50 until then. */
export const answerOf = (sheet: Answers, id: MeasureId): number | null => (answeredAt(sheet, id) ? sheet.checkIn[id] : null);

/** Only what the player has answered, for anything that would otherwise pass on a placeholder as a fact. */
export const answers = (sheet: Answers): Partial<Record<MeasureId, number>> =>
  Object.fromEntries((Object.keys(sheet.checkIn) as MeasureId[]).flatMap((id) => (answerOf(sheet, id) === null ? [] : [[id, sheet.checkIn[id]]])));
