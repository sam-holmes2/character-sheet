import { useCatalogueView } from '../../state/useCatalogueView';
import { SECTION_TABS } from '../sections';
import { ChatIcon } from '../components/ChatIcon';
import { App as NativeApp } from '@capacitor/app';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { EMBLEMS, PAINTED_ART } from '../../assets/artManifest';
import { COMPASS_READY, OPEN_COMPASS_EVENT } from './compassButton';
import { getBeltProgress, getXpSegments, sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from '../../domain/belts';
import type { Quest } from '../../domain/types';
import { inferQuestTiming } from '../../domain/questTiming';
import { setQuestOutcome as outcomeOf, type ActionResult } from '../../domain/actions';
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
import { addDaysIso } from '../../domain/belts';
import { quickQuest } from '../../domain/quickQuest';
import { dueAt, tickDay } from '../../domain/questSchedule';
import { laterLabel } from '../workbench/QuestBoard';
import { WorkoutHost } from '../workout/WorkoutHost';
import { AiUsageStrip } from '../workbench/AiUsageStrip';
import { showMs } from '../showMs';
import { doneHaptic, tapHaptic } from './haptics';
import './mobile.css';
import { AddQuest } from './AddQuest';
import { QuestRow } from './QuestRow';
import { FolioHome, useFolioLook } from './FolioHome';
import { FeedbackLine } from '../components/FeedbackAsk';
import './innerFolio.css';
import { PickToAdd } from './PickToAdd';
import { useNow, useQuestLists, type QuestLists } from './useQuestLists';

type Tab = 'sheet' | 'quests' | 'checkin' | 'skills' | 'enemies';
function primaryTab(id: Extract<Tab, 'quests' | 'skills' | 'enemies'>) {
  const section = SECTION_TABS.find(t => t.id === id);
  if (!section) throw Error('Unknown section: ' + id);
  return { id, label: section.label, icon: SECTION_EMBLEMS[id] };
}

export interface MobileShellProps {
  onSelect: (selection: DetailSelection) => void;
  onOpenDomain: (domain: DomainViewKind) => void;
  onOpenAchievements: () => void;
  onOpenActivityMenu: () => void;
  onOpenSettings: () => void;
  onDiscussCard: (card: JournalCard) => void;
  onOpenChat: (text?: string) => void;
  toldChangesRef: RefObject<number>;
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

function PhoneHeader({ onOpenDomain, onOpenActivityMenu, onOpenAchievements, onOpenSettings }: MobileShellProps) {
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
      <button type="button" className="csm-settings" aria-label="Settings" onClick={onOpenSettings}>
        <img src={PAINTED_ART.uiSettings} alt="" />
      </button>
      <PhonePins openDomain={onOpenDomain} />
    </header>
  );
}

/** A day this week as Later says it, with the month once "Tue 15" could be any month. */
const farLabel = (day: string | undefined, todayIso: string) => !day ? 'No day set'
  : day <= addDaysIso(todayIso, 7) ? laterLabel(day, todayIso)
    : new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(day.slice(0, 4) === todayIso.slice(0, 4) ? {} : { year: '2-digit' }) });

/** Enough to see what is there without burying what comes after it. */
const ANY_TIME_SHOWN = 5;

/** Thoughts saved with "Just a thought?", so what is kept can be read here too. */
function PhoneInbox() {
  const { sheet, todayIso, applyOperations } = useSheetStore();
  const thoughts = sheet.inbox.filter((e) => e.status === 'pending').reverse();
  if (!thoughts.length) return null;
  return (
    <section className="csm-any-time" aria-label="Inbox">
      <h2 className="csm-head is-gold">Inbox <span>{thoughts.length}</span></h2>
      {thoughts.map((e) => (
        <div key={e.id} className="csm-thought">
          <p>{e.text}</p>
          <div>
            <button type="button" className="cs-btn" aria-label={`Make a Quest: ${e.text}`} onClick={() => applyOperations([
              { type: 'addQuest', quest: quickQuest({ title: e.text, repeat: 'once', days: [], time: '' }, todayIso, new Date()) },
              { type: 'markInboxStatus', entryId: e.id, status: 'triaged', resolutionNote: 'Made a Quest' },
            ])}>Make a Quest</button>
            <button type="button" className="cs-btn" aria-label={`Remove: ${e.text}`} onClick={() => applyOperations([{ type: 'removeInboxEntry', entryId: e.id }])}>Remove</button>
          </div>
        </div>
      ))}
    </section>
  );
}

function QuestsTab({ lists, onTick, onSelect, onCheckIn, onAdd }: {
  lists: QuestLists;
  onTick: (q: Quest, day?: string) => void;
  onSelect: MobileShellProps['onSelect'];
  onCheckIn: () => void;
  onAdd: () => void;
}) {
  const { sheet, todayIso } = useSheetStore();
  const open = (id: string) => onSelect({ kind: 'quest', id });
  const [allAnyTime, setAllAnyTime] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const anyTime = allAnyTime ? lists.anyTime : lists.anyTime.slice(0, ANY_TIME_SHOWN);
  const allDone = lists.now.length === 0 && lists.doneToday.length > 0;
  const checkedIn = sheet.checkInHistory.some((c) => c.date.slice(0, 10) === todayIso);
  // One thing to do next. What is coming up already shows under Later.
  const next = !allDone ? null : !checkedIn ? { label: 'Check in', go: onCheckIn } : lists.later.length + lists.anyTime.length === 0 ? { label: 'Add another Quest', go: onAdd } : null;
  return (
    <div className="csm-page">
      <MainQuestBar onOpen={() => onSelect({ kind: 'main' })} />
      <h2 className="csm-head is-gold">Now <span>{lists.now.length}</span></h2>
      {lists.now.length === 0 ? <p className="csm-empty">{allDone ? 'All done for now.' : sheet.quests.length ? 'Nothing due right now.' : 'Quests are things you want to do, big or small. Tap + to add your first.'}</p> : null}
      {lists.now.map(({ quest, dateIso }) => (
        <QuestRow key={quest.id} quest={quest} title={lists.title(quest)} canStart={lists.canStart(quest)} why={lists.why(quest)} due={lists.countdown(quest, dateIso)} onTick={(q) => onTick(q, tickDay(dateIso, todayIso))} onOpen={open} />
      ))}
      {next ? <button type="button" className="cs-btn cs-btn-gold csm-next" onClick={next.go}>{next.label}</button> : null}
      {lists.later.length > 0 ? <h2 className="csm-head is-gold">Later <span>{lists.later.length}</span></h2> : null}
      {lists.later.map((item) => (
        <button key={`${item.quest.id}-${item.dateIso}`} type="button" className="csm-later" onClick={() => open(item.quest.id)}>
          <span>{laterLabel(dueAt(item), todayIso)}</span>
          {lists.title(item.quest)}
        </button>
      ))}
      {lists.anyTime.length > 0 ? (
        <section className="csm-any-time" aria-label="Any time">
          <h2 className="csm-head is-gold">Any time <span>{lists.anyTime.length}</span></h2>
          {anyTime.map((q) => (
            <QuestRow key={q.id} quest={q} title={lists.title(q)} why={lists.why(q)} onTick={onTick} onOpen={open} />
          ))}
          {lists.anyTime.length > ANY_TIME_SHOWN ? (
            <button type="button" className="cs-btn" aria-expanded={allAnyTime} onClick={() => setAllAnyTime(!allAnyTime)}>
              {allAnyTime ? 'Show fewer' : `Show all ${lists.anyTime.length}`}
            </button>
          ) : null}
        </section>
      ) : null}
      {lists.others.length > 0 ? (
        <section className="csm-any-time" aria-label="Other days">
          <h2 className="csm-head is-gold">Other days <span>{lists.others.length}</span></h2>
          {showOthers ? lists.others.map(({ quest, dateIso }) => (
            <button key={quest.id} type="button" className="csm-later" onClick={() => open(quest.id)}>
              <span>{farLabel(dateIso, todayIso)}</span>
              {lists.title(quest)}
            </button>
          )) : null}
          <button type="button" className="cs-btn" aria-expanded={showOthers} onClick={() => setShowOthers(!showOthers)}>
            {showOthers ? 'Hide these' : 'Show these'}
          </button>
        </section>
      ) : null}
      <FeedbackLine />
      <PhoneInbox />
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

/** What finishing something won, in the message's gold. */
const wonWords = (win: ActionResult) => (win.leveledUp ? `Level ${win.sheet.level}!` : win.xpGained > 0 ? `+${win.xpGained} XP` : undefined);

export function MobileShell(props: MobileShellProps) {
  const { onSelect, onOpenDomain, onOpenAchievements, onOpenSettings, toldChangesRef } = props;
  const { sheet, toggleQuestDoneToday, setQuestOutcome, undo, todayIso, lastNotice, undoableChanges, dismissNotice } = useSheetStore();
  const [tab, setTab] = useState<Tab>('sheet');
  const [adding, setAdding] = useState(false);
  const fab = useRef<HTMLButtonElement>(null);
  const [toast, setToast] = useState<{ text: string; canUndo: boolean; key: number; won?: string } | null>(null);
  const lists = useQuestLists();
  const look = useFolioLook();
  useLayoutEffect(() => {
    document.documentElement.dataset.folioLook = look;
    return () => { delete document.documentElement.dataset.folioLook; };
  }, [look]);

  /** True while this screen has already said, in its own words, what just changed. */
  const said = useRef(false);
  const say = useCallback((text: string, canUndo = true, won?: string) => {
    said.current = true;
    setToast({ text, canUndo, key: Date.now(), won });
  }, []);
  // Every other change (a quest's own page, an enemy hit, a removed ally, an imported sheet) says so here, with
  // Undo. Check-in saves as each slider moves and shows its own numbers, so it stays quiet.
  useEffect(() => {
    const canUndo = undoableChanges !== toldChangesRef.current;
    toldChangesRef.current = undoableChanges;
    if (lastNotice) {
      if (!said.current && tab !== 'checkin') setToast({ text: lastNotice, canUndo, key: Date.now() });
      dismissNotice();
    }
    said.current = false;
  }, [lastNotice, undoableChanges, tab, dismissNotice, toldChangesRef]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), showMs(toast.text));
    return () => clearTimeout(id);
  }, [toast]);

  // Windows and pages make room for the message, so it never sits on something to tap.
  const toastBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = toastBox.current;
    if (!box) return;
    const root = document.documentElement.style;
    const measure = () => root.setProperty('--phone-toast', `${box.offsetHeight}px`);
    measure();
    // Turning the phone or a late font can wrap the words onto more lines.
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => { watch.disconnect(); root.removeProperty('--phone-toast'); };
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

  const tick = (quest: Quest, day = todayIso) => {
    const wasDone = quest.completedDates.includes(day);
    if (wasDone) {
      toggleQuestDoneToday(quest.id, day);
      say('Unmarked');
      return;
    }
    // CS-53: one tap records On time or Late, inferred from the due time and the player's signals.
    const timing = inferQuestTiming(quest, day, new Date(), sheet);
    const win = outcomeOf(sheet, quest.id, day, timing);
    setQuestOutcome(quest.id, timing, day);
    doneHaptic();
    say(
      `Done${timing === 'late' ? ' late' : ''}: ${lists.title(quest)}`,
      true,
      wonWords(win),
    );
  };

  // Folio dock: Chat, Quests, Sheet, Skills, Enemies. Check-in is the big button on the Sheet.
  const bar: { id: Tab | 'chat' | 'compass'; label: string; icon?: string }[] = [
    { id: 'chat', label: 'Chat' },
    primaryTab('quests'),
    { id: 'sheet', label: 'Sheet', icon: EMBLEMS.scrollLogo },
    ...(COMPASS_READY ? [{ id: 'compass' as const, label: 'Compass', icon: '/assets/gear/compass-of-purpose.webp' }] : []),
    primaryTab('skills'),
    primaryTab('enemies'),
  ];

  return (
    <>
      {tab === 'sheet' ? (
        <FolioHome
          lists={lists}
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
      {tab === 'quests' ? <QuestsTab lists={lists} onTick={tick} onSelect={onSelect} onCheckIn={() => go('checkin')} onAdd={() => setAdding(true)} /> : null}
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
        <div key={toast.key} ref={toastBox} className="csm-toast" role="status">
          <span>{toast.text}</span>
          {toast.won ? <b className="csm-won">{toast.won}</b> : null}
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
              onClick={() => {
                tapHaptic();
                if (b.id === 'chat') props.onOpenChat();
                else if (b.id === 'compass') window.dispatchEvent(new Event(OPEN_COMPASS_EVENT));
                else go(b.id);
              }}
            >
              {b.icon ? <img src={b.icon} alt="" /> : <span className="csm-bar-chat"><ChatIcon /><UnseenMark /></span>}
              {b.label}
            </button>
          );
        })}
      </nav>

      <WorkoutHost onFinished={(name, won) => { doneHaptic(); say(`Done: ${name}`, true, wonWords(won)); }} />
    </>
  );
}
