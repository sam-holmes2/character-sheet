import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { quickQuest, type QuestRepeat } from '../../domain/quickQuest';
import { useSheetStore } from '../../state/useSheetStore';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { PhoneSheet } from './PhoneSheet';

const REPEATS: { id: QuestRepeat; label: string }[] = [
  { id: 'once', label: 'Once' },
  { id: 'daily', label: 'Every day' },
  { id: 'days', label: 'Some days' },
];
/** Monday first; values are JavaScript weekdays. */
const DAYS = [
  { day: 1, name: 'Monday' }, { day: 2, name: 'Tuesday' }, { day: 3, name: 'Wednesday' }, { day: 4, name: 'Thursday' },
  { day: 5, name: 'Friday' }, { day: 6, name: 'Saturday' }, { day: 0, name: 'Sunday' },
];

/**
 * Small sheet from the bottom: name a quest and add it. Repeat and time are optional, and a loose thought
 * can still go to the Inbox.
 */
export function AddQuest({ onClose, onAdded, returnFocus }: {
  onClose: () => void;
  onAdded: (message: string) => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { addQuest, appendInboxEntry, todayIso } = useSheetStore();
  const [text, setText] = useState('');
  const [repeat, setRepeat] = useState<QuestRepeat>('once');
  const [days, setDays] = useState<number[]>([]);
  const [time, setTime] = useState('');
  const sent = useRef(false);

  const title = text.trim();
  const ready = Boolean(title) && (repeat !== 'days' || days.length > 0);
  const add = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready || sent.current) return;
    sent.current = true;
    addQuest(quickQuest({ title, repeat, days, time }, todayIso, new Date()));
    onAdded(`Quest added: ${title}`);
  };
  const toInbox = () => {
    if (!title || sent.current) return;
    sent.current = true;
    appendInboxEntry(title);
    onAdded('Added to Inbox');
  };

  return (
    <PhoneSheet label="New quest" onClose={onClose} returnFocus={returnFocus} focusFirst="textarea">
      <form className="csm-quickadd csm-newquest" onSubmit={add}>
        <h2>New quest</h2>
        <GrowingTextarea value={text} onChange={(e) => setText(e.target.value)} onSubmitKey={() => add()} placeholder="What do you want to do?" aria-label="Quest name" />
        <div className="csm-newquest-row" role="group" aria-label="How often">
          {REPEATS.map((r) => (
            <button key={r.id} type="button" className="csm-chip" aria-pressed={repeat === r.id} onClick={() => setRepeat(r.id)}>{r.label}</button>
          ))}
        </div>
        {repeat === 'days' ? (
          <div className="csm-days" role="group" aria-label="Which days">
            {DAYS.map(({ day, name }) => (
              <button key={day} type="button" className="csm-chip" aria-label={name} aria-pressed={days.includes(day)}
                onClick={() => setDays((d) => (d.includes(day) ? d.filter((x) => x !== day) : [...d, day]))}>{name[0]}</button>
            ))}
          </div>
        ) : null}
        <label className="csm-newquest-time">
          <span>Time (optional)</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <button type="submit" className="cs-btn cs-btn-gold" disabled={!ready}>Add quest</button>
        <button type="button" className="csm-newquest-inbox" disabled={!title} onClick={toInbox}>Just a thought? Save it to your Inbox</button>
      </form>
    </PhoneSheet>
  );
}
