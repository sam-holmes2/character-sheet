import { textSize } from '../textSize';
import { driveWords } from '../../adapters/driveWords';
import { plainWords } from '../../domain/plainError';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { driveSyncOffered, isNativeApp } from '../../platform';
import { probeLocalLlmClient, type AISettings, type LocalLlmEndpointKind } from '../../adapters/ai';
import type { ChatBackendId } from '../../domain/journalModes';
import { isAudioMuted, setAudioMuted } from '../../adapters/audio';
import type { DriveSyncSettings } from '../../adapters/drive';
import {
  getNativeNotifyPermission,
  requestNativeNotifyPermission,
  sendNativeTestNotification,
  type NativeNotifyPermission,
} from '../../adapters/nativeNotify';
import {
  getNotificationPermission,
  reconcileAppNotifications,
  sendTestNotification,
  subscribeWebPush,
  type MobileNotifySettings,
} from '../../adapters/notify';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import type { BackdropTheme } from '../../domain/types';
import { useSheetStore, type DriveStatus } from '../../state/useSheetStore';
import { ScheduledMessages } from '../components/ScheduledMessages';
import { useEscapeClose } from '../components/useEscapeClose';
import { useOneAtATime } from '../components/useOneAtATime';
import { useCapabilities } from '../capabilities';
import { EarlierCopies } from './EarlierCopies';
import { KeepDataRow } from './KeepDataRow';
import { GOOGLE_USE, KeySetup } from '../welcome/KeySetup';
import { SavedAboutUs } from '../chat/AboutUs';
import './settings.css';
import { openQuickstart } from '../welcome/Quickstart';
import { OPEN_HELP_EVENT, OPEN_WELCOME_EVENT } from '../welcome/WelcomeTour';
import { donatePage, OPEN_FEEDBACK_EVENT } from '../../adapters/feedbackMark';
import { FolioLookPicker } from '../mobile/FolioHome';
import { useIsPhone } from '../mobile/useIsPhone';

/** CS-12: replacing the whole sheet starts a fresh shared copy for every synced device. */
function confirmReplace(action: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  return window.confirm(
    driveSyncOffered()
      ? `${action}? This replaces your whole sheet on every synced device, including changes already synced from your other devices. Changes they haven't synced yet will still be added later. The sheet you have now is kept in Settings, Restore.`
      : `${action}? This replaces your whole sheet. The sheet you have now is kept in Settings, Restore.`,
  );
}

export type TriageCadence = 'manual' | '15m' | '1h';
const TRIAGE_KEY = 'cs-triage-cadence';
export function readTriageCadence(): TriageCadence {
  try {
    const saved = localStorage.getItem(TRIAGE_KEY);
    return saved === '15m' || saved === '1h' ? saved : 'manual';
  } catch {
    return 'manual';
  }
}
export function saveTriageCadence(cadence: TriageCadence): void {
  try {
    localStorage.setItem(TRIAGE_KEY, cadence);
  } catch {
    /* It lasts until the app closes. */
  }
}

type CombinedSettings = AISettings & MobileNotifySettings & DriveSyncSettings;

const DRIVE_LABEL: Record<DriveStatus, string> = {
  'signed-out': 'Not signed in',
  syncing: 'Syncing…',
  synced: 'Synced',
  'saved-locally': 'Saved here only',
};

type SettingsPage = 'main' | 'messages' | 'key' | 'voice' | 'restore' | 'fresh' | 'advanced' | 'servers' | 'log';
const PAGE_TITLES: Record<SettingsPage, string> = {
  main: 'Settings', messages: 'Messages', key: 'AI key', voice: 'Personality', restore: 'Restore', fresh: 'Start again', advanced: 'Advanced',
  servers: 'Your own servers', log: 'Everything you logged',
};

interface DataModalProps {
  open: boolean;
  triageCadence: TriageCadence;
  onChangeTriageCadence: (cadence: TriageCadence) => void;
  onClose: () => void;
}

export function DataModal({
  open,
  triageCadence,
  onChangeTriageCadence,
  onClose,
}: DataModalProps) {
  const {
    sheet,
    pendingEdits,
    importJson,
    reloadLocalDevSheet,
    resetToStarter,
    startOwnSheet,
    applyOperations,
    storageDurability,
    saveBackup,
    driveStatus,
    driveError,
    connectDrive,
    syncNow,
  } = useSheetStore();
  const caps = useCapabilities();
  const isPhone = useIsPhone();
  const storageRef = useRef(new IndexedDbStorageAdapter());
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => isAudioMuted());
  const [settingsUnsaved, setSettingsUnsaved] = useState(false);
  const [aiSettings, setAiSettings] = useState<CombinedSettings>({
    chatBackend: caps.journalChat ? 'personal-claude' : 'offline-triage',
  });
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveMsg, setDriveMsg] = useState<string | null>(null);
  const [notifyMsg, setNotifyMsg] = useState<string | null>(null);
  const [notifyPerm, setNotifyPerm] = useState(() => getNotificationPermission());
  const [nativePerm, setNativePerm] = useState<NativeNotifyPermission>('prompt');
  const [localProbeMsg, setLocalProbeMsg] = useState<string | null>(null);
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [localProbing, setLocalProbing] = useState(false);
  /** Only the latest check counts, so a slow answer about one engine cannot fill in another's. */
  const probeRef = useRef(0);
  const once = useOneAtATime();
  const [subscribing, setSubscribing] = useState(false);

  const [page, setPage] = useState<SettingsPage>('main');

  // Back out of a page first, then out of Settings.
  useEscapeClose(open, () => (page === 'main' ? onClose() : setPage('main')));

  useEffect(() => {
    if (!open) return;
    setPage('main');
    setNotifyPerm(getNotificationPermission());
    if (isNativeApp()) {
      void getNativeNotifyPermission().then(setNativePerm);
    }
    void storageRef.current.loadSettings<CombinedSettings>().then((loaded) => {
      if (loaded) setAiSettings((prev) => ({ ...prev, ...loaded }));
    });
  }, [open]);

  if (!open) return null;

  const cfg = sheet.headerConfig;
  const cadenceHours = cfg.checkInCadenceHours ?? 4;

  const updateAiSettings = (patch: Partial<CombinedSettings>) => {
    setAiSettings((prev) => {
      const next = { ...prev, ...patch };
      void storageRef.current.loadSettings<CombinedSettings>().then((existing) =>
        storageRef.current.saveSettings(existing ? { ...existing, ...patch } : next),
      ).then((landed) => setSettingsUnsaved(landed !== 'device'));
      return next;
    });
  };

  const handleConnectDrive = async () => {
    setDriveBusy(true);
    setDriveMsg(null);
    try {
      const joined = await connectDrive(aiSettings.googleClientId ?? '');
      if (!joined) setDriveMsg('Not joined. This browser keeps its own sheet.');
    } catch (err) {
      setDriveMsg(driveWords(err, storageDurability === 'device'));
    } finally {
      setDriveBusy(false);
    }
  };

  const handleTestNotification = async () => {
    const res = await sendTestNotification();
    setNotifyPerm(getNotificationPermission());
    setNotifyMsg(res.message);
  };

  const handleNativeRequestPermission = async () => {
    const perm = await requestNativeNotifyPermission();
    setNativePerm(perm);
    if (perm === 'granted') {
      await reconcileAppNotifications(sheet);
      setNotifyMsg('Notifications are on.');
    } else {
      setNotifyMsg('Notifications are off. Turn them on for Character Sheet in your phone’s settings.');
    }
  };

  const handleNativeTestNotification = async () => {
    const res = await sendNativeTestNotification();
    setNativePerm(res.permission);
    setNotifyMsg(res.message);
  };

  const handleSubscribePush = async () => {
    setSubscribing(true);
    setNotifyMsg(null);
    const res = await subscribeWebPush(
      aiSettings.vapidPublicKey ?? '',
      aiSettings.pushRelayUrl ?? '',
      sheet.quests,
    );
    setNotifyPerm(getNotificationPermission());
    setNotifyMsg(res.message);
    setSubscribing(false);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!confirmReplace('Import this file')) return;
      importJson(parsed);
      onClose();
    } catch (err) {
      setError(plainWords(err, 'That is not a Character Sheet file, or it is damaged. Your sheet has not changed. Choose a backup, which ends in .json.'));
    }
  };

  const handleProbeLocalLlm = async () => {
    const kind: LocalLlmEndpointKind = aiSettings.localLlmKind === 'openai-compat' ? 'openai-compat' : 'ollama';
    const baseUrl =
      aiSettings.localLlmUrl?.trim() ||
      (kind === 'openai-compat' ? 'http://127.0.0.1:1234' : 'http://127.0.0.1:11434');
    const asked = ++probeRef.current;
    setLocalProbing(true);
    setLocalProbeMsg(null);
    try {
      const res = import.meta.env.DEV && caps.journalChat
        ? ((await (
            await fetch(
              `/__journal-chat?probe=local-llm&kind=${encodeURIComponent(kind)}&baseUrl=${encodeURIComponent(baseUrl)}`,
              { cache: 'no-store', signal: AbortSignal.timeout(5_000) },
            )
          ).json()) as { running?: boolean; models?: string[]; baseUrl?: string; error?: string })
        : await probeLocalLlmClient({ kind, baseUrl });
      if (asked !== probeRef.current) return;
      const models = Array.isArray(res.models) ? res.models : [];
      setLocalModels(models);
      if (res.running) {
        setLocalProbeMsg(
          models.length > 0
            ? `Running at ${res.baseUrl ?? baseUrl} (${models.length} model${models.length === 1 ? '' : 's'} found)`
            : `Running at ${res.baseUrl ?? baseUrl}, no models loaded yet.`,
        );
        if (!aiSettings.localLlmModel?.trim() && models[0]) {
          updateAiSettings({ localLlmModel: models[0] });
        }
      } else {
        setLocalProbeMsg(`Nothing answered at ${res.baseUrl ?? baseUrl}. Check that it is running, then try again.`);
      }
    } catch {
      if (asked !== probeRef.current) return;
      setLocalModels([]);
      setLocalProbeMsg(`Nothing answered at ${baseUrl}. Check that it is running, then try again.`);
    } finally {
      if (asked === probeRef.current) setLocalProbing(false);
    }
  };

  const toggleAudio = () => {
    const next = !muted;
    setAudioMuted(next);
    setMuted(next);
  };

  const addKey = async (geminiKey: string) => {
    updateAiSettings({ geminiKey, chatBackend: 'byo-gemini', provider: 'byo-gemini' });
    setPage('main');
  };
  const removeKey = () => {
    if (!window.confirm('Remove your Gemini key from this device? Your chats and notes stay.')) return;
    updateAiSettings({ geminiKey: '', chatBackend: 'offline-triage', provider: 'local-deterministic' });
  };
  const hasKey = Boolean(aiSettings.geminiKey?.trim());
  const row = (to: SettingsPage, note?: string) => (
    <button type="button" className="cs-settings-row" onClick={() => setPage(to)}>
      <span>{PAGE_TITLES[to]}</span>
      <span className="cs-muted">{note} ›</span>
    </button>
  );
  const checkInPicker = (
    <label>
      <span>Check-in reminder</span>
      <select
        className="cs-select"
        value={cadenceHours}
        onChange={(e) => applyOperations([{ type: 'updateHeaderConfig', patch: { checkInCadenceHours: Number(e.target.value) } }])}
      >
        {[1, 2, 4, 6, 8].map((h) => (
          <option key={h} value={h}>{h === 1 ? 'Every hour' : `Every ${h} hours`}</option>
        ))}
      </select>
    </label>
  );
  const backdropPicker = (
    <label>
      <span>Background scene</span>
      <select
        className="cs-select"
        aria-label="Backdrop Atmosphere"
        value={cfg.backdropTheme ?? 'forest'}
        onChange={(e) =>
          applyOperations([
            {
              type: 'updateHeaderConfig',
              patch: { backdropTheme: e.target.value as BackdropTheme },
            },
          ])
        }
      >
        <option value="forest">Spooky Forest</option>
        <option value="tavern">Hearth Tavern</option>
        <option value="library">Woodland Library</option>
        <option value="castle">Stronghold Valley</option>
      </select>
    </label>
  );

  const donate = donatePage();
  return (
    <div className="cs-backdrop is-center" role="dialog" aria-modal="true" aria-label="Settings and Sheet Data" onClick={onClose}>
      <div className="cs-modal cs-settings" onClick={(e) => e.stopPropagation()}>
        <header>
          {page === 'main' ? null : <button type="button" className="cs-btn" onClick={() => setPage('main')}>‹ Back</button>}
          <h2>{PAGE_TITLES[page]}</h2>
          <button type="button" className="cs-btn" onClick={onClose}>Close</button>
        </header>

        {storageDurability === 'memory-only' && (
          <div role="alert" data-storage-warning>
            <p>Changes are not being saved on this device. Save a backup before closing.</p>
            <button type="button" className="cs-btn cs-btn-gold" onClick={() => void saveBackup()}>
              Save a backup
            </button>
          </div>
        )}

        {settingsUnsaved ? <p role="alert">Your settings are not saved on this device, and will go back to how they were when you close the app.</p> : null}

        {page === 'main' ? (
          <>
            {isPhone ? <FolioLookPicker /> : backdropPicker}
            <label className="cs-settings-check">
              <input type="checkbox" checked={!muted} onChange={toggleAudio} />
              Sounds
            </label>
            <button type="button" className="cs-settings-row" onClick={() => { onClose(); window.dispatchEvent(new Event(OPEN_HELP_EVENT)); }}>
              <span>Help</span>
              <span className="cs-muted">›</span>
            </button>
            <button type="button" className="cs-settings-row" onClick={() => { onClose(); window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT)); }}>
              <span>Tell the maker what you think</span>
              <span className="cs-muted">›</span>
            </button>
            {donate ? (
              <a className="cs-settings-row" href={donate} target="_blank" rel="noopener noreferrer">
                <span>Leave the maker a tip</span>
                <span className="cs-muted">›</span>
              </a>
            ) : null}
            {row('messages')}
            {row('key', hasKey ? 'Added' : 'Not added')}
            {row('voice')}
            {driveSyncOffered() && (
              <div className="cs-settings-drive">
                <span>Google Drive</span>
                <span className="cs-muted" data-drive-status={driveStatus} data-storage={storageDurability}>
                  {storageDurability === 'memory-only' && driveStatus === 'saved-locally' ? 'Not synced' : driveStatus === 'signed-out' ? '' : DRIVE_LABEL[driveStatus]}
                  {driveStatus !== 'signed-out' && pendingEdits > 0 ? `, ${pendingEdits} waiting` : ''}
                </span>
                <button type="button" className="cs-btn" disabled={driveBusy || driveStatus === 'syncing'} onClick={() => void (driveStatus === 'signed-out' ? handleConnectDrive() : syncNow())}>
                  {driveStatus === 'signed-out' ? 'Sign in and sync' : 'Sync now'}
                </button>
                {driveError || driveMsg ? <p role="status">{driveError ?? driveMsg}</p> : null}
              </div>
            )}
            {row('restore')}
            {row('fresh')}
            {row('advanced')}
            <button type="button" className="cs-btn cs-btn-gold" onClick={() => void saveBackup()}>Save a backup</button>
            <p className="cs-muted">Keep the file off this device. {isNativeApp() ? 'Uninstalling the app' : 'Clearing this site’s data in your browser'} deletes everything here. Keys and sign-ins are left out.</p>
            {!isNativeApp() && storageDurability === 'device' && <KeepDataRow />}
          </>
        ) : null}

        {page === 'messages' ? (
          isNativeApp() ? (
            <>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                {nativePerm !== 'granted' && (
                  <button type="button" className="cs-btn cs-btn-gold" onClick={() => void handleNativeRequestPermission()}>
                    Allow notifications
                  </button>
                )}
                <button type="button" className="cs-btn" onClick={() => void handleNativeTestNotification()}>
                  Send a test
                </button>
              </div>
              <ScheduledMessages />
              {notifyMsg && <div className="cs-muted" style={{ fontSize: textSize('0.8rem') }}>{notifyMsg}</div>}
            </>
          ) : (
            <>
              <button type="button" className="cs-btn cs-btn-gold" onClick={() => void handleTestNotification()}>
                {notifyPerm === 'granted' ? 'Send a test' : 'Allow notifications'}
              </button>
              {checkInPicker}
              <p className="cs-muted">This sets when Check-in shows as due. This browser won’t send a notification, but the phone app uses the same hours for its reminders.</p>
              {notifyMsg && <p className="cs-muted" role="status">{notifyMsg}</p>}
            </>
          )
        ) : null}

        {page === 'key' ? (
          hasKey ? (
            <>
              <p>Your Gemini key is on this device. Your messages, sheet, my notes about you, summaries of past chats and any matching journal or Check-in notes go to Google when we chat.</p>
              <p>{GOOGLE_USE.free}</p>
              <p>{GOOGLE_USE.paid}</p>
              <button type="button" className="cs-btn" onClick={removeKey}>Remove or change my key</button>
            </>
          ) : <KeySetup onReady={addKey} onSkip={() => setPage('main')} />
        ) : null}

        {page === 'voice' ? <SavedAboutUs /> : null}

        {page === 'restore' ? (
          <>
            <p className="cs-muted">This replaces your sheet. Chats and settings are added to what is already here.</p>
            <label className="cs-settings-file">
              <span>Choose a backup or sheet file</span>
              <input type="file" accept=".json,application/json" onChange={(e) => void handleFileChange(e)} />
            </label>
            <EarlierCopies onRestored={onClose} confirmReplace={confirmReplace} />
            {error && <p role="alert">{error}</p>}
          </>
        ) : null}

        {page === 'fresh' ? (
          <>
            <button
              type="button"
              className="cs-btn"
              onClick={() => {
                onClose();
                window.dispatchEvent(new Event(OPEN_WELCOME_EVENT));
              }}
            >
              Show the welcome again
            </button>
            <button
              type="button"
              className="cs-btn"
              onClick={() => {
                onClose();
                openQuickstart();
              }}
            >
              Open the quickstart
            </button>
            <button
              type="button"
              className="cs-btn"
              onClick={() => {
                if (!confirmReplace('Load the Steve example')) return;
                resetToStarter();
                onClose();
              }}
            >
              Load the Steve example
            </button>
            <button
              type="button"
              className="cs-btn"
              onClick={() => {
                if (!confirmReplace('Start a new blank sheet')) return;
                startOwnSheet();
                onClose();
              }}
            >
              Start a new blank sheet
            </button>
          </>
        ) : null}

        {page === 'servers' ? (
          <>
            <input
              className="cs-input"
              type="text"
              placeholder="Google OAuth Web Client ID (...apps.googleusercontent.com)"
              value={aiSettings.googleClientId ?? ''}
              onChange={(e) => updateAiSettings({ googleClientId: e.target.value })}
            />
            <input
              className="cs-input"
              type="url"
              placeholder="Optional Android PWA Push Relay URL (https://...)"
              value={aiSettings.pushRelayUrl ?? ''}
              onChange={(e) => updateAiSettings({ pushRelayUrl: e.target.value })}
            />
            <input
              className="cs-input"
              type="text"
              placeholder="Optional VAPID Public Key for background mobile push"
              value={aiSettings.vapidPublicKey ?? ''}
              onChange={(e) => updateAiSettings({ vapidPublicKey: e.target.value })}
            />
            <div>
              <button type="button" className="cs-btn" disabled={subscribing} onClick={() => void once(handleSubscribePush)}>
                {subscribing ? 'Setting up…' : 'Sync Mobile Web Push Schedule'}
              </button>
            </div>
            {notifyMsg && <p className="cs-muted" role="status">{notifyMsg}</p>}
          </>
        ) : null}

        {page === 'log' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                {[...sheet.rawLog].reverse().map((raw) => (
                  <div key={raw.id} style={{ fontSize: textSize('0.8rem'), borderBottom: '1px solid rgba(212,169,72,0.1)', paddingBottom: '0.2rem' }}>
                    <span className="cs-muted" style={{ fontSize: textSize('0.72rem'), marginRight: '0.4rem' }}>
                      {Number.isNaN(Date.parse(raw.at)) ? raw.at : new Date(raw.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span>{raw.text}</span>
                  </div>
                ))}
              </div>
        ) : null}

        {page === 'advanced' ? (
          <>
            <div className="cs-settings-chat">
              <span>Who answers in Chat</span>
              <select
                className="cs-select"
                value={aiSettings.chatBackend ?? (caps.journalChat ? 'personal-claude' : 'offline-triage')}
                onChange={(e) => {
                  const chatBackend = e.target.value as ChatBackendId;
                  updateAiSettings({
                    chatBackend,
                    provider: chatBackend === 'byo-gemini' ? 'byo-gemini' : 'local-deterministic',
                  });
                }}
                aria-label="Chat Backend"
              >
                {caps.journalChat && <option value="personal-claude">Claude, through this computer</option>}
                {caps.journalChat && <option value="codex">Codex, through this computer</option>}
                <option value="local-llm">An AI running on this device (Ollama or LM Studio)</option>
                <option value="offline-triage">No AI: simple commands only, works offline</option>
                <option value="byo-gemini">Gemini with your own key</option>
              </select>

              {aiSettings.chatBackend === 'local-llm' && (() => {
                const llmKind: LocalLlmEndpointKind = aiSettings.localLlmKind === 'openai-compat' ? 'openai-compat' : 'ollama';
                const defaultUrl = llmKind === 'openai-compat' ? 'http://127.0.0.1:1234' : 'http://127.0.0.1:11434';
                const defaultModel = llmKind === 'openai-compat' ? 'local-model' : 'qwen2.5:7b';
                return (
                  <>
                    <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <span>Engine</span>
                      <select
                        className="cs-select"
                        aria-label="Local LLM Engine"
                        value={llmKind}
                        onChange={(e) => {
                          const nextKind = e.target.value as LocalLlmEndpointKind;
                          const prevDefaultUrl = llmKind === 'openai-compat' ? 'http://127.0.0.1:1234' : 'http://127.0.0.1:11434';
                          const nextDefaultUrl = nextKind === 'openai-compat' ? 'http://127.0.0.1:1234' : 'http://127.0.0.1:11434';
                          const curUrl = aiSettings.localLlmUrl?.trim() ?? '';
                          updateAiSettings({
                            localLlmKind: nextKind,
                            ...(!curUrl || curUrl === prevDefaultUrl ? { localLlmUrl: nextDefaultUrl } : {}),
                          });
                          setLocalProbeMsg(null);
                          setLocalModels([]);
                        }}
                      >
                        <option value="ollama">Ollama (127.0.0.1:11434)</option>
                        <option value="openai-compat">LM Studio / OpenAI-compat (127.0.0.1:1234)</option>
                      </select>
                    </label>
                    <input
                      className="cs-input"
                      type="url"
                      aria-label="Local LLM Endpoint URL"
                      placeholder={defaultUrl}
                      value={aiSettings.localLlmUrl ?? ''}
                      onChange={(e) => updateAiSettings({ localLlmUrl: e.target.value })}
                    />
                    <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                      <input
                        className="cs-input"
                        type="text"
                        style={{ flex: 1 }}
                        aria-label="Local LLM Model"
                        placeholder={defaultModel}
                        value={aiSettings.localLlmModel ?? ''}
                        onChange={(e) => updateAiSettings({ localLlmModel: e.target.value })}
                      />
                      <button
                        type="button"
                        className="cs-btn"
                        disabled={localProbing}
                        onClick={() => void handleProbeLocalLlm()}
                      >
                        {localProbing ? 'Checking…' : 'Check models'}
                      </button>
                    </div>
                    {localModels.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                        <span className="cs-muted" style={{ fontSize: textSize('0.75rem') }}>Installed:</span>
                        {localModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`cs-btn ${aiSettings.localLlmModel === m ? 'cs-btn-gold' : ''}`}
                            style={{ padding: '2px 8px', fontSize: textSize('0.75rem') }}
                            onClick={() => updateAiSettings({ localLlmModel: m })}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="cs-muted" style={{ fontSize: textSize('0.78rem') }}>
                      {localProbeMsg ?? 'Only connects to a model running on this computer. Nothing leaves it.'}
                    </div>
                  </>
                );
              })()}

              {aiSettings.chatBackend === 'byo-gemini' && row('key', hasKey ? 'Added' : 'Not added')}
            </div>
            {/* The phone Sheet has its own look, tabs and header, so these would change nothing there. */}
            {!isPhone && <><label>
              <span>Section tabs</span>
              <select
                className="cs-select"
                aria-label="Section tabs"
                value={cfg.navMode ?? 'scroll'}
                onChange={(e) =>
                  applyOperations([
                    { type: 'updateHeaderConfig', patch: { navMode: e.target.value === 'pages' ? 'pages' : 'scroll' } },
                  ])
                }
              >
                <option value="scroll">One long page, tabs open on top</option>
                <option value="pages">One section per page</option>
              </select>
            </label>
            <label>
              <span>Work day ends</span>
              <input
                className="cs-input"
                type="time"
                aria-label="Work day ends"
                style={{ width: '110px' }}
                value={cfg.workdayEnd ?? '17:30'}
                onChange={(e) =>
                  /^\d{2}:\d{2}$/.test(e.target.value) &&
                  applyOperations([{ type: 'updateHeaderConfig', patch: { workdayEnd: e.target.value } }])
                }
              />
            </label>
            <label className="cs-settings-check">
              <input
                type="checkbox"
                checked={cfg.showTimer}
                onChange={(e) =>
                  applyOperations([{ type: 'updateHeaderConfig', patch: { showTimer: e.target.checked } }])
                }
              />
              Show the clock and calendar countdowns
            </label>
            <label className="cs-settings-check">
              <input
                type="checkbox"
                checked={cfg.showTitle}
                onChange={(e) =>
                  applyOperations([{ type: 'updateHeaderConfig', patch: { showTitle: e.target.checked } }])
                }
              />
              Show my character’s title
            </label>
            </>}
            <label>
              <span>Sort the Inbox automatically</span>
              <select
                className="cs-select"
                value={triageCadence}
                onChange={(e) => onChangeTriageCadence(e.target.value as TriageCadence)}
              >
                <option value="manual">Only when I ask</option>
                <option value="15m">Every 15 minutes</option>
                <option value="1h">Every hour</option>
              </select>
            </label>
            {isNativeApp() ? null : row('servers')}
            {import.meta.env.DEV && caps.localSheet && (
              <button
                type="button"
                className="cs-btn"
                onClick={() => {
                  if (!confirmReplace('Reload local-data/my-sheet.json')) return;
                  void reloadLocalDevSheet().then((ok) => {
                    if (ok) onClose();
                  });
                }}
              >
                Reload local-data/my-sheet.json
              </button>
            )}
            {row('log', `${sheet.rawLog.length}`)}
          </>
        ) : null}
      </div>
    </div>
  );
}
