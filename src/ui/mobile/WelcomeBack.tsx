import { useState } from 'react';

const LATER_KEY = 'cs-welcome-back-later';

function dismissedFor(): string | null {
  try {
    return localStorage.getItem(LATER_KEY);
  } catch {
    return null;
  }
}

/** Whether to greet someone back, and how to stop. Closing it lasts until they have been active and gone again. */
export function useWelcomeBack(since: string | null): [boolean, () => void] {
  const [dismissed, setDismissed] = useState(dismissedFor);
  return [since !== null && dismissed !== since, () => {
    try {
      localStorage.setItem(LATER_KEY, since ?? '');
    } catch {
      /* storage unavailable: it stays away for this visit */
    }
    setDismissed(since);
  }];
}

/** Home, after a couple of weeks away: one quiet line. Nothing about what was missed, and ignoring it changes nothing. */
export function WelcomeBack({ name, onSetAside, onClose }: {
  name: string;
  /** Absent when there is nothing old to set aside. */
  onSetAside?: () => void;
  onClose: () => void;
}) {
  return (
    <section className="csf-back" aria-label="Welcome back">
      <span>Welcome back{name === 'Adventurer' ? '' : `, ${name}`}.</span>
      {onSetAside ? <button type="button" className="csf-back-aside" onClick={onSetAside}>Set old Quests aside</button> : null}
      <button type="button" aria-label="Close" onClick={onClose}>×</button>
    </section>
  );
}
