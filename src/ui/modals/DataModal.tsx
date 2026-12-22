import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { driveSyncOffered, isNativeApp } from '../../platform';
import { probeLocalLlmClient, type AISettings, type LocalLlmEndpointKind } from '../../adapters/ai';
import type { ChatBackendId } from '../../domain/journalModes';
import { isAudioMuted, setAudioMuted } from '../../adapters/audio';
import type { DriveSyncSettings } from '../../adapters/drive';
import {
  getNativeNotifyPermission,
  reconcileNativeNotifications,
  requestNativeNotifyPermission,
  sendNativeTestNotification,
  type NativeNotifyPermission,
} from '../../adapters/nativeNotify';
import {
  getNotificationPermission,
  sendTestNotification,
  subscribeWebPush,
  type MobileNotifySettings,
} from '../../adapters/notify';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { normalizeNativeNotifyPrefs, type NativeNotifyPrefs } from '../../domain/notificationPlan';
import type { BackdropTheme } from '../../domain/types';
import { useSheetStore, type DriveStatus } from '../../state/useSheetStore';
import { useEscapeClose } from '../components/useEscapeClose';
import { useCapabilities } from '../capabilities';
import { EarlierCopies } from './EarlierCopies';
import { KeySetup } from '../welcome/KeySetup';
import { SavedAboutUs } from '../chat/AboutUs';
import './settings.css';
import { openQuickstart } from '../welcome/Quickstart';
import { OPEN_WELCOME_EVENT } from '../welcome/WelcomeTour';
import { FolioLookPicker } from '../mobile/FolioHome';
import { useIsPhone } from '../mobile/useIsPhone';

/** CS-12: replacing the whole sheet starts a fresh shared copy for every synced device. */
function confirmReplace(action: string): boolean {
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  return window.confirm(
    `${action}? This replaces your whole sheet on every synced device, and any changes not yet synced from other devices are dropped. You can Undo straight after.`,
  );
}

export type TriageCadence = 'manual' | '15m' | '1h';

type CombinedSettings = AISettings & MobileNotifySettings & DriveSyncSettings;

const DRIVE_LABEL: Record<DriveStatus, string> = {
  'signed-out': 'Not signed in',
  syncing: 'Syncing…',
  synced: 'Synced',
  'saved-locally': 'Saved here only',
};

type SettingsPage = 'main' | 'messages' | 'key' | 'voice' | 'restore' | 'fresh' | 'advanced';
const PAGE_TITLES: Record<SettingsPage, string> = {
  main: 'Settings', messages: 'Messages', key: 'AI key', voice: 'Personality', restore: 'Restore', fresh: 'Start again', advanced: 'Advanced',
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
  const nativePrefs = normalizeNativeNotifyPrefs(aiSettings.nativeNotify);

  const updateAiSettings = (patch: Partial<CombinedSettings>) => {
    setAiSettings((prev) => {
      const next = { ...prev, ...patch };
      void storageRef.current.loadSettings<CombinedSettings>().then((existing) =>
        storageRef.current.saveSettings(existing ? { ...existing, ...patch } : next),
      );
      return next;
    });
  };

  const updateNativeNotify = (patch: Partial<NativeNotifyPrefs>) => {
    const nextPrefs = { ...nativePrefs, ...patch };
    updateAiSettings({ nativeNotify: nextPrefs });
    void reconcileNativeNotifications(sheet, nextPrefs);
  };

  const handleConnectDrive = async () => {
    setDriveBusy(true);
    setDriveMsg(null);
    try {
      const joined = await connectDrive(aiSettings.googleClientId ?? '');
      if (!joined) setDriveMsg('Not joined. This browser keeps its own sheet.');
    } catch (err) {
      setDriveMsg(err instanceof Error ? err.message : 'Google sign-in failed');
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
      await reconcileNativeNotifications(sheet, nativePrefs);
      setNotifyMsg('Android notifications enabled.');
    } else {
      setNotifyMsg('Allow notifications in Android settings to receive reminders.');
    }
  };

  const handleNativeTestNotification = async () => {
    const res = await sendNativeTestNotification();
    setNativePerm(res.permission);
    setNotifyMsg(res.message);
  };

  const handleSubscribePush = async () => {
    const res = await subscribeWebPush(
      aiSettings.vapidPublicKey ?? '',
      aiSettings.pushRelayUrl ?? '',
      sheet.quests,
    );
    setNotifyPerm(getNotificationPermission());
    setNotifyMsg(res.message);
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
      setError(err instanceof Error ? err.message : 'Failed to parse JSON file');
    }
  };

  const handleProbeLocalLlm = async () => {
    const kind: LocalLlmEndpointKind = aiSettings.localLlmKind === 'openai-compat' ? 'openai-compat' : 'ollama';
    const baseUrl =
      aiSettings.localLlmUrl?.trim() ||
      (kind === 'openai-compat' ? 'http://127.0.0.1:1234' : 'http://127.0.0.1:11434');
    setLocalProbing(true);
    setLocalProbeMsg(null);
    try {
      const res = import.meta.env.DEV && caps.journalChat
        ? ((await (
            await fetch(
              `/__journal-chat?probe=local-llm&kind=${encodeURIComponent(kind)}&baseUrl=${encodeURIComponent(baseUrl)}`,
              { cache: 'no-store' },
            )
          ).json()) as { running?: boolean; models?: string[]; baseUrl?: string; error?: string })
        : await probeLocalLlmClient({ kind, baseUrl });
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
        setLocalProbeMsg(`Not reachable at ${res.baseUrl ?? baseUrl}${res.error ? ` (${res.error})` : ''}.`);
      }
    } catch (err) {
      setLocalModels([]);
      setLocalProbeMsg(err instanceof Error ? err.message : 'Probe failed');
    } finally {
      setLocalProbing(false);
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
        value={isNativeApp() && !nativePrefs.checkInEnabled ? 'off' : cadenceHours}
        onChange={(e) => {
          const off = e.target.value === 'off';
          if (isNativeApp()) updateNativeNotify({ checkInEnabled: !off });
          if (!off) applyOperations([{ type: 'updateHeaderConfig', patch: { checkInCadenceHours: Number(e.target.value) } }]);
        }}
      >
        {isNativeApp() ? <option value="off">Off</option> : null}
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

        {page === 'main' ? (
          <>
            {isPhone ? <FolioLookPicker /> : backdropPicker}
            <label className="cs-settings-check">
              <input type="checkbox" checked={!muted} onChange={toggleAudio} />
              Sounds
            </label>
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
            <p className="cs-muted">Keep the file off this device. Uninstalling the app deletes everything here. Keys and sign-ins are left out.</p>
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
              {checkInPicker}
              <label className="cs-settings-check">
                <input
                  type="checkbox"
                  checked={nativePrefs.questsEnabled}
                  onChange={(e) => updateNativeNotify({ questsEnabled: e.target.checked })}
                />
                <span>Quest reminders</span>
              </label>
              <label className="cs-settings-check">
                <input
                  type="checkbox"
                  checked={nativePrefs.windDownEnabled}
                  onChange={(e) => updateNativeNotify({ windDownEnabled: e.target.checked })}
                />
                <span>Wind-down at 22:30</span>
              </label>
              <label className="cs-settings-check">
                <input
                  type="checkbox"
                  checked={nativePrefs.restTimerEnabled}
                  onChange={(e) => updateNativeNotify({ restTimerEnabled: e.target.checked })}
                />
                <span>Workout rest timer</span>
              </label>
              <div className="cs-muted" style={{ fontSize: '0.8rem' }}>
                No check-in reminders from {nativePrefs.quietStart} to {nativePrefs.quietEnd}
              </div>
              {notifyMsg && <div className="cs-muted" style={{ fontSize: '0.8rem' }}>{notifyMsg}</div>}
            </>
          ) : (
            <>
              <button type="button" className="cs-btn cs-btn-gold" onClick={() => void handleTestNotification()}>
                {notifyPerm === 'granted' ? 'Send a test' : 'Allow notifications'}
              </button>
              {checkInPicker}
              {notifyMsg && <p className="cs-muted" role="status">{notifyMsg}</p>}
            </>
          )
        ) : null}

        {page === 'key' ? (
          hasKey ? (
            <>
              <p>Your Gemini key is on this device. Your messages, sheet and my notes about you go to Google when we chat.</p>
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
            {isPhone && (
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
            )}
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
                {caps.journalChat && <option value="personal-claude">Personal Claude subscription (Mac loopback)</option>}
                {caps.journalChat && <option value="codex">Codex CLI subscription (Mac loopback)</option>}
                <option value="local-llm">An AI running on this device (Ollama or LM Studio)</option>
                <option value="offline-triage">No AI: simple commands only, works offline</option>
                <option value="byo-gemini">Gemini with your own key</option>
              </select>

              {aiSettings.chatBackend === 'local-llm' && (() => {
                const llmKind: LocalLlmEndpointKind = aiSettings.localLlmKind === 'openai-compat' ? 'openai-compat' : 'ollama';
                const defaultUrl = llmKind === 'openai-compat' ? 'http://127.0.0.1:1234' : 'http://127.0.0.1:11434';
                const defaultModel = llmKind === 'openai-compat' ? 'local-model' : 'qwen2.5:7b';
                const presets = ['gemma3:4b', 'qwen2.5:7b', 'qwen3:8b', 'qwen2.5:14b'];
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
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                      <span className="cs-muted" style={{ fontSize: '0.75rem' }}>Presets:</span>
                      {presets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`cs-btn ${aiSettings.localLlmModel === preset ? 'cs-btn-active' : ''}`}
                          style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                          onClick={() => updateAiSettings({ localLlmModel: preset })}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    {localModels.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                        <span className="cs-muted" style={{ fontSize: '0.75rem' }}>Installed:</span>
                        {localModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`cs-btn ${aiSettings.localLlmModel === m ? 'cs-btn-gold' : ''}`}
                            style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                            onClick={() => updateAiSettings({ localLlmModel: m })}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="cs-muted" style={{ fontSize: '0.78rem' }}>
                      {localProbeMsg ?? 'Loopback only (127.0.0.1 / localhost). Runs completely offline with Drive transcripts in DEV.'}
                    </div>
                  </>
                );
              })()}

              {aiSettings.chatBackend === 'byo-gemini' && (
                <>
                  <input
                    className="cs-input"
                    type="password"
                    placeholder="Gemini API key (stays on this device)"
                    value={aiSettings.geminiKey ?? ''}
                    onChange={(e) => updateAiSettings({ geminiKey: e.target.value })}
                  />
                  <div className="cs-muted" style={{ fontSize: '0.78rem' }}>
                    {caps.journalChat ? 'For sheet commands only here. ' : ''}Your messages and sheet go to Google. On a free key they may be used to improve its products and read by people.
                  </div>
                </>
              )}
            </div>
            {isPhone ? backdropPicker : <FolioLookPicker />}
            <label>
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
                <option value="scroll">Jump down one long page</option>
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
            {isNativeApp() ? null : (
              <div className="cs-settings-chat">
                <span>Your own sync and push servers</span>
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
                  <button type="button" className="cs-btn" onClick={() => void handleSubscribePush()}>
                    Sync Mobile Web Push Schedule
                  </button>
                </div>
                {notifyMsg && <p className="cs-muted" role="status">{notifyMsg}</p>}
              </div>
            )}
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
            <div className="cs-settings-chat">
              <strong style={{ fontSize: '0.86rem', color: 'var(--cs-brass)' }}>
                Everything you logged ({sheet.rawLog.length})
              </strong>
              <div style={{ maxHeight: 150, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                {[...sheet.rawLog].reverse().map((raw) => (
                  <div key={raw.id} style={{ fontSize: '0.8rem', borderBottom: '1px solid rgba(212,169,72,0.1)', paddingBottom: '0.2rem' }}>
                    <span className="cs-muted" style={{ fontSize: '0.72rem', marginRight: '0.4rem' }}>
                      {raw.at.slice(0, 16).replace('T', ' ')}
                    </span>
                    <span>{raw.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
