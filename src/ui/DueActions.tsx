import { useEffect, useState, type ReactNode } from 'react';
import { dueTimeForDate, splitDoNowUpcoming } from '../domain/questSchedule';
import { useSheetStore } from '../state/useSheetStore';
import { useNow } from './mobile/useQuestLists';
import { formatCheckInCountdown } from './workbench/HudHeader';
import { getDueCountdown } from './workbench/QuestBoard';

interface Props {
  children: ReactNode;
  onQuest: (id: string) => void;
  phone?: boolean;
}

/** Keep the usual controls when there's no competition for attention. */
export function DueActions({ children, phone, onQuest }: Props) {
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 920px)').matches);
  useEffect(() => {
    const query = matchMedia('(max-width: 920px)');
    const resize = () => setNarrow(query.matches);
    query.addEventListener('change', resize);
    return () => query.removeEventListener('change', resize);
  }, []);
  return narrow ? <AlertPair phone={phone} onQuest={onQuest}>{children}</AlertPair> : phone ? children : null;
}

function AlertPair({ children, phone, onQuest }: Props) {
  const { sheet, todayIso } = useSheetStore();
  const now = useNow();
  const fallback = phone ? children : null;
  const checkIn = formatCheckInCountdown(sheet.lastCheckInAt, sheet.headerConfig.checkInCadenceHours ?? 4, now.getTime());
  if (!checkIn.isDue) return fallback;

  const { doNow } = splitDoNowUpcoming(sheet.quests, todayIso + 'T' + now.toTimeString().slice(0, 5));
  // Use the entire Now list, including entries below the phone preview.
  const overdue = doNow.filter(({ quest, overdue, dateIso }) => {
    if (!dateIso || quest.completionStatus?.[dateIso] === 'missed') return false;
    return overdue || (dateIso === todayIso && getDueCountdown(dueTimeForDate(quest, dateIso), now, true)?.overdue);
  });
  if (!overdue.length) return fallback;
  return (
    <div className="cs-due-actions" role="group" aria-label="Due now">
      {children}
      <button type="button" onClick={() => onQuest(overdue[0].quest.id)}>
        {overdue.length} {overdue.length === 1 ? 'Quest' : 'Quests'} overdue
      </button>
    </div>
  );
}
