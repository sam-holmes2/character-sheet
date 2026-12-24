import type { Quest } from '../../domain/types';
import { questDueField, questDueValue, setQuestDueOps } from '../../domain/questDue';
import { dueTimeForDate } from '../../domain/questSchedule';
import { useSheetStore } from '../../state/useSheetStore';
import { PAINTED_ART } from '../../assets/artManifest';
import './inkIcon.css';
import './questDue.css';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `Tue 22 Dec`, or `Today` / `Tomorrow`. */
export function shortDueLabel(iso: string, todayIso: string): string {
  if (!iso) return 'No date';
  const d = new Date(`${iso}T12:00:00Z`);
  const t = new Date(`${todayIso}T12:00:00Z`);
  const diff = Math.round((d.getTime() - t.getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`;
}

interface QuestDueInputProps {
  quest: Quest;
  /** The occurrence a row stands for; a weekly habit moves just this one. */
  occurrenceIso?: string;
  /** `chip` for list rows, `field` for the quest drawer. */
  variant?: 'chip' | 'field';
  /** Called once a new date is chosen. */
  onMoved?: () => void;
}

/** Change a quest's due date in place, from any list or pop-out. */
export function QuestDueInput({ quest, occurrenceIso, variant = 'chip', onMoved }: QuestDueInputProps) {
  const { todayIso, applyOperations } = useSheetStore();
  const field = questDueField(quest);
  if (field === 'none' || (field === 'occurrence' && !occurrenceIso)) return null;
  const value = questDueValue(quest, occurrenceIso);
  const time = dueTimeForDate(quest, value);
  const overdue = Boolean(value) && value < todayIso;
  const onChange = (toIso: string) => {
    const ops = setQuestDueOps(quest, toIso, occurrenceIso);
    if (!ops.length) return;
    onMoved?.();
    applyOperations(ops);
  };
  return (
    <label
      className={`cs-due-input is-${variant} ${overdue ? 'is-overdue' : ''} ${value ? '' : 'is-empty'}`}
      title={field === 'occurrence' ? 'Move this day to another date' : 'Change due date'}
      onClick={(e) => e.stopPropagation()}
    >
      {variant === 'field' ? <span className="cs-muted">Due date</span> : null}
      <span className="cs-due-text" aria-hidden="true"><img className="cs-ink-icon" src={PAINTED_ART.uiCalendar} alt="" /> {shortDueLabel(value, todayIso)}{variant === 'field' && value && time ? ` at ${time}` : ''}</span>
      <input
        type="date"
        aria-label={`Due date for ${quest.title}`}
        value={value}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch {
            /* older browsers open the picker themselves */
          }
        }}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
