import { useCatalogueView } from '../../state/useCatalogueView';
import { SECTION_TABS } from '../sections';
import { ChatIcon } from '../components/ChatIcon';
import { App as NativeApp } from '@capacitor/app';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EMBLEMS } from '../../assets/artManifest';
import { getBeltProgress, getXpSegments, sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from '../../domain/belts';
import type { Quest } from '../../domain/types';
import { canMessageFirst } from '../../adapters/nativeNotify';
import { hasUnseen, UNSEEN_EVENT } from '../../adapters/outreach';
import { OPEN_CHECKIN_TAB_EVENT, takeCheckInRequest } from '../../adapters/notify';
import { isNativeApp } from '../../platform';
import { useSheetStore, type DriveStatus } from '../../state/useSheetStore';
import type { DetailSelection } from '../drawers/DetailDrawers';
import { enemyArtKey, ELEMENT_COLORS, SECTION_EMBLEMS, enemyCardLine, enemyLabel, rankToRoman, resolveEnemyArt, resolveSkillArt, skillLabel } from '../format';
import { MasteryBar, ThreatBar } from '../MasteryBar';
import { OPEN_QUICKSTART_EVENT } from '../welcome/Quickstart';
import { type DomainViewKind } from '../modals/DomainViewModal';
import { modeIcon, timeOfDay, sceneFor } from '../modeArt';
import { CardSlot } from '../workbench/CardSlot';
import type { JournalCard } from '../../domain/journalModes';
import { useCurrentMode } from '../useCurrentMode';
import { CheckInSliders } from '../workbench/CheckInSliders';
import { SheetOverview } from '../workbench/SheetOverview';
import { MainQuestBar } from '../workbench/MainQuestBar';
import { PhonePins } from '../workbench/PinChoices';
import { HeaderAvatar } from '../workbench/HeaderAvatar';
import { laterLabel } from '../workbench/QuestBoard';
import { WorkoutHost } from '../workout/WorkoutHost';
import { AiUsageStrip } from '../workbench/AiUsageStrip';
import { doneHaptic, tapHaptic } from './haptics';
import './mobile.css';
import { AddQuest } from './AddQuest';
import { QuestRow } from './QuestRow';
import { FolioHome, useFolioLook } from './FolioHome';
import './innerFolio.css';
import { PickToAdd } from './PickToAdd';
import { useNow, useQuestLists, type QuestLists } from './useQuestLists';

type Tab = 'sheet' | 'quests' | 'checkin' | 'skills' | 'enemies';
function primaryTab(id: Extract<Tab, 'quests' | 'skills' | 'enemies'>) {
  const section = SECTION_TABS.find(t => t.id === id);
  if (!section) throw Error('Unknown section: ' + id);
  return { id, label: section.label, icon: SECTION_EMBLEMS[id] };
}

const UNDO_MS = 5_000;
/** Longer messages stay long enough to read. */
const showMs = (text: string) => Math.max(UNDO_MS, text.length * 80);

export interface MobileShellProps {
  onSelect: (selection: DetailSelection) => void;
  onOpenDomain: (domain: DomainViewKind) => void;
  onOpenAchievements: () => void;
  onOpenActivityMenu: () => void;
  onOpenSettings: () => void;
  onDiscussCard: (card: JournalCard) => void;
  onOpenChat: (text?: string) => void;
}

const SYNC_LABEL: Record<DriveStatus, string> = {
  'signed-out': 'Saved here only',
  syncing: 'Syncing',
  synced: 'Synced',
  'saved-locally': 'Saved on phone',
};

function PhoneSync({ onOpenSettings }: Pick<MobileShellProps, 'onOpenSettings'>) {
  const { storageDurability, driveStatus, pendingEdits } = useSheetStore();
  // "Synced" only when nothing is still waiting to go up.
  const status: DriveStatus = driveStatus === 'synced' && pendingEdits > 0 ? 'saved-locally' : driveStatus;
  const unsaved = storageDurability === 'memory-only';
  // Saving on this phone is the normal case, so say something only when it fails or Drive is in use.
  if (!unsaved && status === 'signed-out') return null;
  return (
    <button type="button" className={`csm-sync is-${status} ${unsaved ? 'is-unsaved' : ''}`} onClick={onOpenSettings}>
      {unsaved ? 'Not saved. Tap to back up' : SYNC_LABEL[status]}
    </button>
  );
}

/** Marks Chat when the sheet has said something they have not read, however they got here. */
function UnseenMark() {
  const [unseen, setUnseen] = useState(false);
  const now = useNow();
  useEffect(() => {
    if (!canMessageFirst()) return;
    let live = true;
    const look = () => void hasUnseen().then((yes) => { if (live) setUnseen(yes); }, () => undefined);
    look();
    window.addEventListener(UNSEEN_EVENT, look);
    document.addEventListener('visibilitychange', look);
    return () => {
      live = false;
      window.removeEventListener(UNSEEN_EVENT, look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [now]);
  return unseen ? <span className="csm-unseen" role="img" aria-label="new message" /> : null;
}

function PhoneHeader({ onOpenDomain, onOpenActivityMenu, onOpenAchievements, onOpenChat }: MobileShellProps) {
  const [overview, setOverview] = useState(false);
  const { sheet, todayIso } = useSheetStore();
  const now = useNow();
  const mode = useCurrentMode(now, true);
  const tod = timeOfDay(now);
  const xp = getXpSegments(sheet.xpLog, sheet.xpTotal, sheet.xpToNext, todayIso);
  const title =
    sheet.earnedTitles?.find((t) => t.id === sheet.wornTitleId)?.name ??
    (sheet.achievements.find((a) => a.featured) ?? sheet.achievements[0])?.title ??
    sheet.title;
  return (
    <header className="csm-header" data-mode={mode?.mode} data-tod={tod} data-scene={sceneFor(mode?.mode, tod)}>
      <HeaderAvatar />
      <div className="csm-id">
        <div className="csm-id-row">
          <h1><button type="button" className="cs-phone-sheet" aria-haspopup="dialog" aria-label="Open Character Sheet" onClick={() => setOverview(true)}>
            <img src={EMBLEMS.scrollLogo} alt="" /><span>{sheet.name}</span>
          </button></h1>
          {overview && <SheetOverview onClose={() => setOverview(false)} onOpenDomain={onOpenDomain} onOpenAchievements={onOpenAchievements} />}
        </div>
        {title?.trim() ? <button type="button" className="csm-title" onClick={onOpenAchievements}>Title: <span>{title}</span></button> : null}
        <div className="csm-xp" aria-label={`Level ${sheet.level}, ${xp.xpIntoLevel} of ${xp.levelSpan} XP`}>
          <span className="csm-level">{sheet.level}</span>
          <div className="cs-xp-bar">
            <div className="cs-xp-seg" style={{ width: `${(xp.xpIntoLevel / xp.levelSpan) * 100}%` }} />
          </div>
        </div>
      </div>
      <button type="button" className="csm-icon-btn" aria-label={mode ? `Current mode: ${mode.mode}` : 'What now?'} onClick={onOpenActivityMenu}>
        <img src={modeIcon(mode?.mode)} alt="" />
      </button>
      <button type="button" className="csm-icon-btn" aria-label="Chat" onClick={() => onOpenChat()}>
        <ChatIcon />
      </button>
      <PhonePins openDomain={onOpenDomain} />
    </header>
  );
}

function QuestsTab({ lists, onTick, onSelect }: { lists: QuestLists; onTick: (q: Quest) => void; onSelect: MobileShellProps['onSelect'] }) {
  const { sheet, todayIso } = useSheetStore();
  const open = (id: string) => onSelect({ kind: 'quest', id });
  return (
    <div className="csm-page">
      <MainQuestBar onOpen={() => onSelect({ kind: 'main' })} />
      <h2 className="csm-head is-gold">Now <span>{lists.now.length}</span></h2>
      {lists.now.length === 0 ? <p className="csm-empty">{sheet.quests.length ? 'Nothing due right now.' : 'Quests are things you want to do, big or small. Tap + to add your first.'}</p> : null}
      {lists.now.map(({ quest }) => (
        <QuestRow key={quest.id} quest={quest} title={lists.title(quest)} canStart={lists.canStart(quest)} why={lists.why(quest)} due={lists.countdown(quest)} onTick={onTick} onOpen={open} />
      ))}
      <h2 className="csm-head is-gold">Later <span>{lists.later.length}</span></h2>
      {lists.later.length === 0 ? <p className="csm-empty">Nothing coming up.</p> : null}
      {lists.later.map((item) => (
        <button key={`${item.quest.id}-${item.dateIso}`} type="button" className="csm-later" onClick={() => open(item.quest.id)}>
          <span>{laterLabel(item.showFrom ?? item.dateIso, todayIso)}</span>
          {lists.title(item.quest)}
        </button>
      ))}
      {lists.doneToday.length > 0 ? (
        <>
          <h2 className="csm-head is-green">Done today <span>{lists.doneToday.length}</span></h2>
          {lists.doneToday.map((q) => (
            <QuestRow key={q.id} quest={q} title={lists.title(q)} done onTick={onTick} onOpen={open} />
          ))}
        </>
      ) : null}
    </div>
  );
}

function CheckInTab({ onSaved }: { onSaved: () => void }) {
  const flush = useRef<(() => void) | null>(null);
  // Another tab, the back button or leaving the app keeps a typed note, as closing Check-in does on a computer.
  useEffect(() => {
    const keep = () => flush.current?.();
    const onHide = () => { if (document.visibilityState === 'hidden') keep(); };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      keep();
    };
  }, []);
  return (
    <div className="csm-page csm-checkin-page">
      <h2>How are you right now?</h2>
      <CheckInSliders flushRef={flush} onSaved={() => { flush.current = null; onSaved(); }} />
    </div>
  );
}

function SkillsTab({ onSelect }: Pick<MobileShellProps, 'onSelect'>) {
  const { sheet } = useCatalogueView();
  return (
    <div className="csm-page">
      <h2 className="csm-head is-purple">Skills <span>{sheet.skills.length}</span></h2>
      {sheet.skills.length === 0 ? <p className="csm-empty">Skills are things you are getting better at. Add your first one.</p> : null}
      {sortSkillsByFocusPriority(sheet.skills).map((s) => {
        const { belt } = getBeltProgress(s.mastery);
        return (
          <button key={s.id} type="button" className="csm-card" onClick={() => onSelect({ kind: 'skill', id: s.id })}>
            <img src={resolveSkillArt(s.classArtKey, belt.index)} alt="" />
            <span className="csm-card-text">
              <strong>{skillLabel(s)}</strong>
              {s.classArtKey ? <small>{s.name}</small> : null}
              <MasteryBar value={s.mastery} />
            </span>
            <span className="cs-belt-badge" style={{ background: belt.fill, color: belt.text }}>{belt.roman} · {s.mastery}%</span>
          </button>
        );
      })}
    </div>
  );
}

function EnemiesTab({ onSelect }: Pick<MobileShellProps, 'onSelect'>) {
  const { sheet } = useCatalogueView();
  return (
    <div className="csm-page">
      <h2 className="csm-head is-red">Enemies <span>{sheet.enemies.length}</span></h2>
      {sheet.enemies.length === 0 ? <p className="csm-empty">Enemies are the habits and moods that get in your way. Add one to start fighting it.</p> : null}
      {sortEnemiesByThreatPriority(sheet.enemies).map((e) => (
        <button key={e.id} type="button" className="csm-card" onClick={() => onSelect({ kind: 'enemy', id: e.id })}>
          <img src={resolveEnemyArt(enemyArtKey(e), e.rank)} alt="" />
          <span className="csm-card-text">
            <strong>{enemyLabel(e)}</strong>
            <small>{enemyCardLine(e)}</small>
            <ThreatBar value={e.hp} colour={ELEMENT_COLORS[e.element]} />
          </span>
          <span className="cs-chip" style={{ borderColor: ELEMENT_COLORS[e.element], color: ELEMENT_COLORS[e.element] }}>
            {rankToRoman(e.rank)} · {e.hp} HP
          </span>
        </button>
      ))}
    </div>
  );
}

/** Closes only the pop-up in front, the way Escape does. False when none is open. */
function closeTopPopUp(): boolean {
  const native = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop();
  if (native) {
    if (native.dispatchEvent(new Event('cancel', { cancelable: true }))) native.close();
    return true;
  }
  const top = [...document.querySelectorAll('[role="dialog"]')].pop();
  if (!top) return false;
  // Sent from inside it, as a real key press is. Sent to the window, every open pop-up would close at once.
  const from = top.contains(document.activeElement) ? document.activeElement! : top;
  from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

export function MobileShell(props: MobileShellProps) {
  const { onSelect, onOpenDomain, onOpenAchievements, onOpenSettings } = props;
  const { sheet, toggleQuestDoneToday, undo, todayIso, lastNotice, undoableChanges, dismissNotice } = useSheetStore();
  const [tab, setTab] = useState<Tab>('sheet');
  const [adding, setAdding] = useState(false);
  const fab = useRef<HTMLButtonElement>(null);
  const [toast, setToast] = useState<{ text: string; canUndo: boolean; key: number } | null>(null);
  const lists = useQuestLists();
  const look = useFolioLook();
  useLayoutEffect(() => {
    document.documentElement.dataset.folioLook = look;
    return () => { delete document.documentElement.dataset.folioLook; };
  }, [look]);

  /** True while this screen has already said, in its own words, what just changed. */
  const said = useRef(false);
  const say = useCallback((text: string, canUndo = true) => {
    said.current = true;
    setToast({ text, canUndo, key: Date.now() });
  }, []);
  // Every other change (a quest's own page, an enemy hit, a removed ally, an imported sheet) says so here, with
  // Undo. Check-in saves as each slider moves and shows its own numbers, so it stays quiet.
  const seenChanges = useRef(undoableChanges);
  useEffect(() => {
    const canUndo = undoableChanges !== seenChanges.current;
    seenChanges.current = undoableChanges;
    if (lastNotice) {
      if (!said.current && tab !== 'checkin') setToast({ text: lastNotice, canUndo, key: Date.now() });
      dismissNotice();
    }
    said.current = false;
  }, [lastNotice, undoableChanges, tab, dismissNotice]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), showMs(toast.text));
    return () => clearTimeout(id);
  }, [toast]);

  const go = useCallback((next: Tab) => {
    setTab(next);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onOpenCheckIn = () => {
      if (takeCheckInRequest()) go('checkin');
    };
    onOpenCheckIn();
    const onOpenQuickstart = () => setTab('sheet');
    window.addEventListener(OPEN_QUICKSTART_EVENT, onOpenQuickstart);
    window.addEventListener(OPEN_CHECKIN_TAB_EVENT, onOpenCheckIn);
    return () => {
      window.removeEventListener(OPEN_CHECKIN_TAB_EVENT, onOpenCheckIn);
      window.removeEventListener(OPEN_QUICKSTART_EVENT, onOpenQuickstart);
    };
  }, [go]);

  // Android back: close whatever is open, else go home, else leave the app running in the background.
  useEffect(() => {
    if (!isNativeApp()) return;
    const handle = NativeApp.addListener('backButton', () => {
      if (closeTopPopUp()) return;
      if (tab !== 'sheet') go('sheet');
      else void NativeApp.minimizeApp();
    });
    return () => void handle.then((h) => h.remove());
  }, [tab, go]);

  const tick = (quest: Quest) => {
    const wasDone = quest.completedDates.includes(todayIso);
    toggleQuestDoneToday(quest.id);
    if (!wasDone) doneHaptic();
    say(wasDone ? 'Unmarked' : `Done: ${lists.title(quest)}`);
  };

  // Folio dock: Chat, Quests, Sheet, Skills, Enemies. Check-in is the big button on the Sheet.
  const bar: { id: Tab | 'chat'; label: string; icon?: string }[] = [
    { id: 'chat', label: 'Chat' },
    primaryTab('quests'),
    { id: 'sheet', label: 'Sheet', icon: EMBLEMS.scrollLogo },
    primaryTab('skills'),
    primaryTab('enemies'),
  ];

  return (
    <>
      {tab === 'sheet' ? (
        <FolioHome
          dueNow={lists.now.length}
          onGo={go}
          onOpenDomain={onOpenDomain}
          onOpenMainQuest={() => onSelect({ kind: 'main' })}
          onOpenAchievements={onOpenAchievements}
          onOpenSettings={onOpenSettings}
          onOpenChat={() => props.onOpenChat()}
        />
      ) : (
        <PhoneHeader {...props} />
      )}

      {tab === 'sheet' && <CardSlot onDiscuss={props.onDiscussCard} sheet={sheet} onRelated={(target) => {
        if (target.kind === 'section') onOpenDomain(target.section);
        else onSelect(target);
      }} />}
      {tab === 'quests' ? <QuestsTab lists={lists} onTick={tick} onSelect={onSelect} /> : null}
      {tab === 'checkin' ? (
        <CheckInTab
          onSaved={() => {
            doneHaptic();
            say('Checked in', false);
            go('sheet');
          }}
        />
      ) : null}
      {tab === 'skills' ? <SkillsTab onSelect={onSelect} /> : null}
      {tab === 'enemies' ? <EnemiesTab onSelect={onSelect} /> : null}
      {tab === 'quests' ? (
        <button ref={fab} type="button" className="csm-fab" aria-label="Add a quest" aria-haspopup="dialog" onClick={() => setAdding(true)}>+</button>
      ) : null}
      {tab === 'skills' || tab === 'enemies' ? (
        <button ref={fab} type="button" className="csm-addbtn" aria-haspopup="dialog" onClick={() => setAdding(true)}>
          {tab === 'skills' ? '+ Add a skill' : '+ Add an enemy'}
        </button>
      ) : null}
      {adding && (tab === 'skills' || tab === 'enemies') ? (
        <PickToAdd
          kind={tab === 'skills' ? 'skill' : 'enemy'}
          returnFocus={fab}
          onClose={() => setAdding(false)}
          onAdded={(text) => {
            setAdding(false);
            tapHaptic();
            say(text);
          }}
        />
      ) : null}
      {adding && tab === 'quests' ? (
        <AddQuest
          returnFocus={fab}
          onClose={() => setAdding(false)}
          onAdded={(text) => {
            setAdding(false);
            tapHaptic();
            say(text);
          }}
        />
      ) : null}

      {toast ? (
        <div key={toast.key} className="csm-toast" role="status">
          <span>{toast.text}</span>
          {toast.canUndo ? (
            <button type="button" onClick={() => { undo(); setToast(null); }}>Undo</button>
          ) : null}
        </div>
      ) : null}

      {/* Sticky after the content, so batteries stay above the bar yet the last card can still scroll clear of them. */}
      <div className="csm-status">
        <AiUsageStrip compact />
        <PhoneSync onOpenSettings={onOpenSettings} />
      </div>
      <nav className="csm-bar" aria-label="Main">
        {bar.map((b) => {
          const current = tab === b.id;
          return (
            <button
              key={b.id}
              type="button"
              data-tab={b.id}
              className={current ? 'is-current' : ''}
              aria-current={current ? 'page' : undefined}
              onClick={() => { tapHaptic(); if (b.id === 'chat') props.onOpenChat(); else go(b.id); }}
            >
              {b.icon ? <img src={b.icon} alt="" /> : <span className="csm-bar-chat"><ChatIcon /><UnseenMark /></span>}
              {b.label}
            </button>
          );
        })}
      </nav>

      <WorkoutHost />
    </>
  );
}
