import { ChatIcon } from '../components/ChatIcon';
import { useEffect, useRef } from 'react';
import { PAINTED_ART } from '../../assets/artManifest';
import type { DriveSyncSettings } from '../../adapters/drive';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { useSheetStore, type DriveStatus } from '../../state/useSheetStore';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { Tooltip } from '../components/Tooltip';
import { modeIcon } from '../modeArt';
import { SensitiveButton } from './SensitiveButton';
import { NoticeRail } from './NoticeRail';
import { AiUsageStrip } from './AiUsageStrip';
import './driveSyncPill.css';

interface FloatingDockProps {
  onOpenChat: () => void;
  onOpenCheckIn: () => void;
  onOpenSettings: () => void;
}

export function FloatingDock({
  onOpenChat,
  onOpenCheckIn,
  onOpenSettings,
}: FloatingDockProps) {
  const {
    sheet,
    todayIso,
    canUndo,
    undo,
    storageDurability,
    driveStatus,
    driveError,
    driveJoined,
    pendingEdits,
    connectDrive,
    syncNow,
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

  const handleDrivePillClick = async () => {
    if (effectiveDriveStatus === 'syncing') return;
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
    await connectDrive(id).catch(() => undefined);
  };

  const checkedInToday = sheet.xpLog.some(
    (entry) => entry.sourceType === 'checkin' && entry.date === todayIso,
  );

  return (
    <div className="cs-dock-stack">
      <nav className="cs-floating-dock" aria-label="Primary actions">
        <Tooltip content="Chat & private Journal: Align, Coach, Support, Ground, Log only, and sheet updates">
          <button
            type="button"
            className="cs-dock-btn"
            onClick={onOpenChat}
          >
            <ChatIcon />
            <span>Chat</span>
          </button>
        </Tooltip>

        <Tooltip
          content={
            checkedInToday
              ? 'Check-in saved today — click to review or adjust your four readings'
              : 'Open Check-in (+5 XP once today)'
          }
        >
          <button
            type="button"
            className="cs-dock-btn"
            onClick={onOpenCheckIn}
          >
            <img
              src={PAINTED_ART.uiTimer}
              alt=""
            />
            <span>Check-in</span>
            {!checkedInToday && <span className="cs-dock-dot" aria-label="Not checked in today" />}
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

        <Tooltip content="Header options, SFX toggle, Import/Export local JSON & Reset">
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
          disabled={effectiveDriveStatus === 'syncing'}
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
