import { plainWords } from '../../domain/plainError';
import { useEffect, useState } from 'react';
import type { SafetyCopy } from '../../adapters/deviceBackup';
import { useSheetStore } from '../../state/useSheetStore';
import { copyLabel } from '../SheetRecovery';

/** Go back to one of the copies the app keeps by itself. */
export function EarlierCopies({ onRestored, confirmReplace }: { onRestored: () => void; confirmReplace: (action: string) => boolean }) {
  const { loadSafetyCopies, importJson } = useSheetStore();
  const [copies, setCopies] = useState<SafetyCopy[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadSafetyCopies().then(setCopies);
  }, [loadSafetyCopies]);

  const goBack = (copy: SafetyCopy) => {
    if (!confirmReplace(`Go back to the copy from ${copyLabel(copy)}`)) return;
    try {
      importJson(copy.sheet);
      onRestored();
    } catch (err) {
      setError(plainWords(err, 'That copy did not open. Your sheet has not changed. Try another copy.'));
    }
  };

  if (!copies.length) return null;
  return (
    <section aria-label="Earlier copies" className="cs-settings-chat">
      <span>Earlier copies on this device</span>
      {copies.map((copy) => (
        <button key={copy.savedAt} type="button" className="cs-btn" onClick={() => goBack(copy)}>Go back to {copyLabel(copy)}</button>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
