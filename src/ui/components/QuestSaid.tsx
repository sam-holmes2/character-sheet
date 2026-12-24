import { describeSheetOperation, readQuestSaid } from '../../adapters/ai';
import { timeToStop } from '../../domain/emergency';
import { quickSaid } from '../../domain/quickQuest';
import type { NewQuestInput, SheetV2 } from '../../domain/types';

/** The Quest in "eat lunch every day at 1pm", or null when the words say no day or time, or they asked to keep them as typed.
 * Words about being in danger are never read for one: "tonight at 9pm" in those must not become a plan with a reminder. */
export function questSaid(text: string, asTyped: string | undefined, todayIso: string): NewQuestInput | null {
  const said = text.trim() && asTyped?.trim() !== text.trim() && !timeToStop(text) ? readQuestSaid(text, todayIso) : null;
  return said && quickSaid(said, todayIso, new Date());
}

/** Says what was understood before it is added, and one tap keeps the words exactly as typed. */
export function QuestSaid({ text, asTyped, onAsTyped, sheet, todayIso }: {
  text: string;
  asTyped: string | undefined;
  onAsTyped: (text: string | undefined) => void;
  sheet: SheetV2;
  todayIso: string;
}) {
  const quest = questSaid(text, undefined, todayIso);
  if (!quest) return null;
  const kept = asTyped?.trim() === text.trim();
  const line = describeSheetOperation({ type: 'addQuest', quest }, sheet, todayIso).replace(/^Add \w+ quest /, '');
  return (
    <p className="cs-quest-said">
      <span role="status">{kept ? 'I’ll keep your words as typed, with no day or time.' : `I’ll add ${line}.`}</span>{' '}
      <button type="button" onClick={() => onAsTyped(kept ? undefined : text)}>{kept ? 'Use the day and time' : 'Keep my words as typed'}</button>
    </p>
  );
}
