import { isSteve } from '../../domain/exampleSheet';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { askLater, BACKUP_MARK_EVENT, lastFound, readLook, readMark, writeLook, writeMark } from '../../adapters/backupMark';
import { backupDue, backupWords, countRows, isHardDay } from '../../domain/backupReminder';
import type { SheetV2 } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { useIsPhone } from '../mobile/useIsPhone';
import './backupReminder.css';

/** After the first save, sign-in and sync have settled. */
const SETTLE_MS = 3_000;

function firstUsedMs(sheet: SheetV2, nowMs: number): number {
  const days = [...sheet.xpLog, ...sheet.checkInHistory].map((r) => Date.parse(r.date)).filter(Number.isFinite);
  return days.reduce((a, b) => Math.min(a, b), nowMs);
}

/**
 * Home only: an occasional nudge to keep a copy somewhere other than this device. It comes in as Home opens or
 * while the page is out of sight, never on a page in use, where it would push down what someone is about to press.
 * `children` show when it does not, so only one thing asks at a time.
 */
export function BackupReminder({ children = null }: { children?: ReactNode }) {
  const { sheet, driveStatus, saveBackup, readDeviceRecords } = useSheetStore();
  const phone = useIsPhone();
  const [look, setLook] = useState(lastFound);
  const inDrive = useRef(false);
  inDrive.current = driveStatus !== 'signed-out';
  const looked = useRef(false);
  const [saving, setSaving] = useState(false);
  const example = isSteve(sheet) || sheet.name === 'Rowan';

  const check = useCallback(async () => {
    const records = await readDeviceRecords().catch(() => null);
    const stored = records?.sheet as SheetV2 | undefined;
    if (!records || !stored) return;
    const { sheet: _sheet, pendingEdits: _count, sheetSafetyCopies: _copies, ...rest } = records;
    const held = { sheet: countRows(stored), rest: countRows(rest) };
    let mark = readMark();
    if (!mark || (mark.saved && !mark.held)) {
      mark = mark ? { ...mark, held } : { sinceMs: firstUsedMs(stored, Date.now()), saved: false };
      if (!writeMark(mark)) return;
    }
    writeLook({ held, inDrive: inDrive.current });
    looked.current = true;
    if (document.visibilityState === 'hidden') setLook(lastFound());
  }, [readDeviceRecords]);

  // Drive can still be connecting at the first look.
  useEffect(() => {
    const look = looked.current ? readLook() : null;
    if (look) writeLook({ ...look, inDrive: driveStatus !== 'signed-out' });
  }, [driveStatus]);

  useEffect(() => {
    if (example) return;
    const settle = setTimeout(() => void check(), SETTLE_MS);
    const again = () => {
      if (document.visibilityState === 'visible') setLook(lastFound());
      void check();
    };
    // Saving a backup from Settings, or "Not now", takes effect at once.
    const changed = () => setLook((was) => { const mark = readMark(); return was && mark ? { ...was, mark } : was; });
    document.addEventListener('visibilitychange', again);
    window.addEventListener(BACKUP_MARK_EVENT, changed);
    return () => {
      clearTimeout(settle);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener(BACKUP_MARK_EVENT, changed);
    };
  }, [example, check]);

  const now = new Date();
  if (example || !look || !backupDue(look.mark, look.held, look.inDrive, now.getTime()) || isHardDay(sheet, now)) return <>{children}</>;

  return (
    <section className="cs-backup-nudge" aria-label="Backup reminder">
      <strong>Save a backup?</strong>
      <p>{backupWords(look.mark, look.inDrive, phone ? 'phone' : 'device', now.getTime())}</p>
      <div>
        <button type="button" className="cs-btn cs-btn-gold" disabled={saving}
          onClick={() => { setSaving(true); void saveBackup().finally(() => setSaving(false)); }}>Save a backup</button>
        <button type="button" className="cs-btn" onClick={() => askLater(look.mark)}>Not now</button>
      </div>
    </section>
  );
}
