import { useEffect, useState } from 'react';
import { loadCompanion, saveCompanion } from '../../adapters/companionStore';
import { notesEdited } from '../../adapters/outreach';
import { afterNotesEdit, type Companion } from '../../domain/companion';
import { notesAbout } from '../../domain/recall';
import { useSheetStore } from '../../state/useSheetStore';

/** CS-166: marks a row sensitive. If they have chatted, it says what that cannot take back, and offers to forget the notes. */
export function SensitiveToggle({ on, about, onToggle }: { on: boolean; /** Its name and next step. */ about: string; onToggle: () => void }) {
  return (
    <>
      <button
        type="button"
        className={`cs-btn ${on ? 'cs-btn-active' : ''}`}
        aria-pressed={on}
        data-testid="sensitive-toggle"
        title={on ? 'Blurred while Hiding sensitive. Click to unmark.' : 'Blur this while Hiding sensitive.'}
        onClick={onToggle}
      >
        {on ? 'Sensitive' : 'Mark sensitive'}
      </button>
      {on ? <AlreadySaid about={about} /> : null}
    </>
  );
}

function AlreadySaid({ about }: { about: string }) {
  const { sheet } = useSheetStore();
  const [companion, setCompanion] = useState<Companion | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { void loadCompanion().then(setCompanion, () => undefined); }, []);
  // Someone who has never chatted has nothing to be told.
  if (!companion || (!companion.facts.length && !companion.summaries?.length)) return null;
  const notes = notesAbout(companion.facts, about);
  const forget = async (id: string) => {
    try {
      const before = await loadCompanion();
      const next = afterNotesEdit(before, { ...before, facts: before.facts.filter((f) => f.id !== id) }, sheet.name);
      await saveCompanion(next);
      notesEdited(before, next, sheet);
      setCompanion(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="cs-sensitive-note">
      <p>Chat won’t read this from your sheet any more. What you already said about it in a chat may still be sent to Google when you carry on that chat.</p>
      {notes.length ? <p>I may also have these notes about it, which can be sent too:</p> : null}
      {notes.map((f) => (
        <div key={f.id}>
          <p>{f.text}</p>
          <button type="button" className="cs-btn" onClick={() => void forget(f.id)}>Forget this</button>
        </div>
      ))}
      {failed ? <p role="alert">That note is not forgotten yet. Free up some space on this device, then try again.</p> : null}
    </div>
  );
}
