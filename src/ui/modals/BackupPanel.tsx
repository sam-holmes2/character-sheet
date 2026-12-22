import { useEffect, useState } from 'react';
import type { SafetyCopy } from '../../adapters/deviceBackup';
import { useSheetStore } from '../../state/useSheetStore';
import { copyLabel } from '../SheetRecovery';

/** Save a backup, and go back to one of the copies the app keeps by itself. */
export function BackupPanel({ onRestored, confirmReplace }: { onRestored: () => void; confirmReplace: (action: string) => boolean }) {
  const { saveBackup, loadSafetyCopies, importJson } = useSheetStore();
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
      setError(err instanceof Error ? err.message : 'That copy could not be opened');
    }
  };

  return (
    <section aria-label="Backup" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0.65rem', background: 'var(--cs-bg-deep)' }}>
      <button type="button" className="cs-btn cs-btn-gold" onClick={() => void saveBackup()}>Save a backup</button>
      <p className="cs-muted" style={{ margin: 0 }}>
        One file with your sheet, chats and settings. Keys and sign-ins are left out. Keep it off this device,
        because uninstalling the app deletes everything here.
      </p>
      {copies.length > 0 && (
        <div role="group" aria-label="Earlier copies" style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          <strong>Earlier copies on this device</strong>
          {copies.map((copy) => (
            <button key={copy.savedAt} type="button" className="cs-btn" onClick={() => goBack(copy)}>Go back to {copyLabel(copy)}</button>
          ))}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  );
}
