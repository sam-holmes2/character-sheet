import { ChatIcon } from '../components/ChatIcon';
import { useEffect, useRef } from 'react';
import { PAINTED_ART } from '../../assets/artManifest';
import type { DriveSyncSettings } from '../../adapters/drive';
import { driveWords } from '../../adapters/driveWords';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { useSheetStore, type DriveStatus } from '../../state/useSheetStore';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { Tooltip } from '../components/Tooltip';
import { useCapabilities } from '../capabilities';
import { modeIcon } from '../modeArt';
import { SensitiveButton } from './SensitiveButton';
import { NoticeRail } from './NoticeRail';
import { AiUsageStrip } from './AiUsageStrip';
import './driveSyncPill.css';

interface FloatingDockProps {
  onOpenChat: () => void;
  onOpenSettings: () => void;
}

export function FloatingDock({
  onOpenChat,
  onOpenSettings,
}: FloatingDockProps) {
  const caps = useCapabilities();
  const {
    canUndo,
    undo,
    storageDurability,
    driveStatus,
    driveError,
    driveJoined,
    pendingEdits,
    connectDrive,
    syncNow,
    notify,
  } = useSheetStore();
  const storageRef = useRef(new IndexedDbStorageAdapter());
  const clientIdRef = useRef('');

  useEffect(() => {
    void storageRef.current.loadSettings<DriveSyncSettings>().then((s) => {
      clientIdRef.current = s?.googleClientId?.trim() ?? '';
    });
  }, [driveStatus, driveJoined]);

  const showDrivePill = driveJoined || driveStatus !== 'signed-out';
  const effectiveDriveStatus: DriveStatus =
    driveStatus === 'synced' && pendingEdits > 0 ? 'saved-locally' : driveStatus;
  const drivePillLabel =
    effectiveDriveStatus === 'synced'
      ? 'Synced'
      : effectiveDriveStatus === 'syncing'
        ? 'Syncing…'
        : effectiveDriveStatus === 'saved-locally'
          ? 'Saved locally'
          : 'Drive paused · Sync';
  const drivePillTooltip =
    effectiveDriveStatus === 'synced'
      ? 'Synced to Google Drive. Click to sync now.'
      : effectiveDriveStatus === 'syncing'
        ? 'Syncing changes with Google Drive…'
        : effectiveDriveStatus === 'saved-locally'
          ? driveError || 'Saved on this device. Click to sync with Google Drive.'
          : driveError || 'Google needs you to sign in again. Click to carry on syncing.';

  const busyRef = useRef(false);
  const handleDrivePillClick = async () => {
    if (effectiveDriveStatus === 'syncing' || busyRef.current) return;
    busyRef.current = true; // a second tap would open a second Google window
    try {
      await syncOrSignIn();
    } finally {
      busyRef.current = false;
    }
  };
  const syncOrSignIn = async () => {
    if (effectiveDriveStatus !== 'signed-out') {
      await syncNow();
      return;
    }
    let id = clientIdRef.current;
    if (!id) {
      const settings = await storageRef.current.loadSettings<DriveSyncSettings>();
      id = settings?.googleClientId?.trim() ?? '';
      clientIdRef.current = id;
    }
    await connectDrive(id).catch((err: unknown) => notify(driveWords(err, storageDurability === 'device')));
  };

  return (
    <div className="cs-dock-stack">
      <nav className="cs-floating-dock" aria-label="Primary actions">
        <Tooltip content={caps.journalChat ? 'Talk things through, or ask for changes to your sheet' : 'Ask for changes to your sheet. With an AI key, talk things through too.'}>
          <button
            type="button"
            className="cs-dock-btn"
            onClick={onOpenChat}
          >
            <ChatIcon />
            <span>Chat</span>
          </button>
        </Tooltip>

        <Tooltip content="Pick and start a workout, or resume today's">
          <button
            type="button"
            className="cs-dock-btn"
            onClick={() => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))}
          >
            <img src={modeIcon('Move')} alt="" />
            <span>Move</span>
          </button>
        </Tooltip>

        <Tooltip content="Background, sounds, messages, AI key, backups and starting again">
          <button
            type="button"
            className="cs-dock-btn"
            onClick={onOpenSettings}
          >
            <img
              src={PAINTED_ART.uiSettings}
              alt=""
            />
            <span>Settings</span>
          </button>
        </Tooltip>

        <SensitiveButton />
      </nav>

      <div className="cs-floating-status">
        {canUndo && (
          <button
            type="button"
            className="cs-floating-undo"
            onClick={undo}
            title="Undo last sheet change (Cmd/Ctrl+Z)"
            aria-label="Undo last sheet change"
          >
            <span aria-hidden="true">↶</span>
            <span>Undo</span>
          </button>
        )}
        <AiUsageStrip />
        {storageDurability === 'memory-only' ? (
          <button type="button" className="cs-drive-pill cs-floating-drive is-saved-locally"
            title="Open Settings to export a private copy" onClick={onOpenSettings}>
            Not saved on device
          </button>
        ) : showDrivePill && (
        <button
          type="button"
          className={`cs-drive-pill cs-floating-drive is-${effectiveDriveStatus}`}
          data-drive-status={effectiveDriveStatus}
          title={drivePillTooltip}
          aria-disabled={effectiveDriveStatus === 'syncing' || undefined}
          onClick={() => void handleDrivePillClick()}
        >
          <span className="cs-drive-pill-dot" aria-hidden="true" />
          <span>{drivePillLabel}</span>
        </button>
        )}
      </div>
      <NoticeRail />
    </div>
  );
}
