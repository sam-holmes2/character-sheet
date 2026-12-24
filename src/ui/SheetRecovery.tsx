import { plainWords } from '../domain/plainError';
import { useState } from 'react';
import type { SafetyCopy } from '../adapters/deviceBackup';

export const copyLabel = (copy: SafetyCopy): string => {
  const name = (copy.sheet as { name?: unknown } | null)?.name;
  const when = new Date(copy.savedAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const about = [typeof name === 'string' ? name : '', copy.from ? 'from your other devices' : ''].filter(Boolean).join(', ');
  return about ? `${when} (${about})` : when;
};

interface SheetRecoveryProps {
  /** Null when device storage itself would not open, so there is nothing to copy or replace yet. */
  stored: unknown;
  copies: SafetyCopy[];
  onSaveBackup: () => Promise<boolean>;
  onUseCopy: (copy: SafetyCopy) => Promise<void>;
  onStartNew: () => Promise<void>;
  onContinueUnsaved: () => void;
}

/** Shown instead of the app when the saved sheet cannot be opened, so nobody types over it. */
export function SheetRecovery({ stored, copies, onSaveBackup, onUseCopy, onStartNew, onContinueUnsaved }: SheetRecoveryProps) {
  const [message, setMessage] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>) => () =>
    void action().catch((err: unknown) => setMessage(plainWords(err, 'That did not work. Your saved sheet has not changed. Save a backup, then try again.')));
  return (
    <main style={{ display: 'grid', placeContent: 'center', gap: '0.9rem', minHeight: '100vh', maxWidth: '32rem', margin: '0 auto', padding: '1.25rem' }}>
      <h1 style={{ fontSize: '1.4rem', margin: 0 }}>Your sheet did not open</h1>
      <p style={{ margin: 0 }}>What was saved is still on this device and has not been changed.</p>
      <button type="button" className="cs-btn cs-btn-gold" onClick={() => window.location.reload()}>Try again</button>
      {stored ? (
        <>
          <button type="button" className="cs-btn" onClick={run(async () => {
            if (await onSaveBackup()) setMessage('Backup saved. Keep the file somewhere safe.');
          })}>Save a backup</button>
          {copies.map((copy) => (
            <button key={copy.savedAt} type="button" className="cs-btn" onClick={run(() => onUseCopy(copy))}>
              Go back to {copyLabel(copy)}
            </button>
          ))}
          <button type="button" className="cs-btn" onClick={run(async () => {
            if (window.confirm('Start a new sheet? The one that did not open stays on this device and goes into every backup.')) await onStartNew();
          })}>Start a new sheet</button>
        </>
      ) : (
        <button type="button" className="cs-btn" onClick={onContinueUnsaved}>Carry on without saving</button>
      )}
      {message && <p role="status" style={{ margin: 0 }}>{message}</p>}
    </main>
  );
}
