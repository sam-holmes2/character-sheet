import { App as NativeApp } from '@capacitor/app';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { EMBLEMS, PAINTED_ART } from '../../assets/artManifest';
import { getBeltProgress, getXpSegments, sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from '../../domain/belts';
import type { Quest } from '../../domain/types';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { OPEN_CHECKIN_TAB_EVENT } from '../../adapters/notify';
import { isNativeApp } from '../../platform';
import { useSheetStore, type DriveStatus } from '../../state/useSheetStore';
import { GrowingTextarea } from '../components/GrowingTextarea';
import type { DetailSelection } from '../drawers/DetailDrawers';
import { ELEMENT_COLORS, SECTION_EMBLEMS, enemyCardLine, formatCreatureLabel, rankToRoman, resolveEnemyArt, resolveSkillArt } from '../format';
import { MasteryBar, ThreatBar } from '../MasteryBar';
import type { DomainViewKind } from '../modals/DomainViewModal';
import { modeIcon } from '../modeArt';
import { useCurrentMode } from '../useCurrentMode';
import { CheckInSliders } from '../workbench/CheckInSliders';
import { HeaderAvatar } from '../workbench/HeaderAvatar';
import { laterLabel } from '../workbench/QuestBoard';
import { WorkoutHost } from '../workout/WorkoutHost';
import { doneHaptic, tapHaptic } from './haptics';
import './mobile.css';
import { QuestRow } from './QuestRow';
import { SheetTab } from './SheetTab';
import { useNow, useQuestLists, type QuestLists } from './useQuestLists';

type Tab = 'sheet' | 'quests' | 'checkin' | 'skills' | 'enemies' | 'more';
const UNDO_MS = 5_000;

export interface MobileShellProps {
  onSelect: (selection: DetailSelection) => void;
  onOpenDomain: (domain: DomainViewKind) => void;
  onOpenAchievements: () => void;
  onOpenActivityMenu: () => void;
  onOpenSettings: () => void;
  onOpenChat: (text?: string) => void;
}

const SYNC_LABEL: Record<DriveStatus, string> = {
  'signed-out': 'Saved here only',
  syncing: 'Syncing',
  synced: 'Synced',
  'saved-locally': 'Saved on phone',
};

function PhoneHeader({ onOpenSettings, onOpenActivityMenu, onOpenAchievements, onOpenChat }: MobileShellProps) {
  const { sheet, todayIso, driveStatus, pendingEdits } = useSheetStore();
  const mode = useCurrentMode(useNow(), true);
  const xp = getXpSegments(sheet.xpLog, sheet.xpTotal, sheet.xpToNext, todayIso);
  const title =
    sheet.earnedTitles?.find((t) => t.id === sheet.wornTitleId)?.name ??
    (sheet.achievements.find((a) => a.featured) ?? sheet.achievements[0])?.title ??
    sheet.title;
  // "Synced" only when nothing is still waiting to go up.
  const status: DriveStatus = driveStatus === 'synced' && pendingEdits > 0 ? 'saved-locally' : driveStatus;
  return (
    <header className="csm-header">
      <HeaderAvatar />
      <div className="csm-id">
        <div className="csm-id-row">
          <h1>{sheet.name}</h1>
          <button type="button" className={`csm-sync is-${status}`} onClick={onOpenSettings}>
            {SYNC_LABEL[status]}
          </button>
        </div>
        <button type="button" className="csm-title" onClick={onOpenAchievements}>{title}</button>
        <div className="csm-xp" aria-label={`Level ${sheet.level}, ${xp.xpIntoLevel} of ${xp.levelSpan} XP`}>
          <span className="csm-level">{sheet.level}</span>
          <div className="cs-xp-bar">
            <div className="cs-xp-seg earlier" style={{ width: `${xp.pctEarlier}%` }} />
            <div className="cs-xp-seg week" style={{ width: `${xp.pctThisWeek}%` }} />
            <div className="cs-xp-seg today" style={{ width: `${xp.pctToday}%` }} />
          </div>
        </div>
      </div>
      <button type="button" className="csm-icon-btn" aria-label={mode ? `Current mode: ${mode.mode}` : 'What now?'} onClick={onOpenActivityMenu}>
        <img src={modeIcon(mode?.mode)} alt="" />
      </button>
      <button type="button" className="csm-icon-btn" aria-label="Chat" onClick={() => onOpenChat()}>
        <img src={EMBLEMS.scrollLogo} alt="" />
      </button>
    </header>
  );
}

function QuestsTab({ lists, onTick, onSelect }: { lists: QuestLists; onTick: (q: Quest) => void; onSelect: MobileShellProps['onSelect'] }) {
  const { todayIso } = useSheetStore();
  const open = (id: string) => onSelect({ kind: 'quest', id });
  return (
    <div className="csm-page">
      <h2 className="csm-head is-gold">Now <span>{lists.now.length}</span></h2>
      {lists.now.length === 0 ? <p className="csm-empty">Nothing due right now.</p> : null}
      {lists.now.map(({ quest }) => (
        <QuestRow key={quest.id} quest={quest} title={lists.title(quest)} why={lists.why(quest)} due={lists.countdown(quest)} onTick={onTick} onOpen={open} />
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

function CheckInTab({ onSaved, onChat }: { onSaved: () => void; onChat: (summary: string) => void }) {
  return (
    <div className="csm-page csm-checkin-page">
      <CheckInSliders onSaved={onSaved} onSaveAndChat={onChat} />
    </div>
  );
}

function SkillsTab({ onSelect }: Pick<MobileShellProps, 'onSelect'>) {
  const { sheet } = useSheetStore();
  return (
    <div className="csm-page">
      <h2 className="csm-head is-purple">Skills <span>{sheet.skills.length}</span></h2>
      {sortSkillsByFocusPriority(sheet.skills).map((s) => {
        const { belt } = getBeltProgress(s.mastery);
        return (
          <button key={s.id} type="button" className="csm-card" onClick={() => onSelect({ kind: 'skill', id: s.id })}>
            <img src={resolveSkillArt(s.classArtKey, belt.index)} alt="" />
            <span className="csm-card-text">
              <strong>{s.className}</strong>
              <small>{s.name}</small>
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
  const { sheet } = useSheetStore();
  return (
    <div className="csm-page">
      <h2 className="csm-head is-red">Enemies <span>{sheet.enemies.length}</span></h2>
      {sortEnemiesByThreatPriority(sheet.enemies).map((e) => (
        <button key={e.id} type="button" className="csm-card" onClick={() => onSelect({ kind: 'enemy', id: e.id })}>
          <img src={resolveEnemyArt(e.creatureKey, e.rank)} alt="" />
          <span className="csm-card-text">
            <strong>{formatCreatureLabel(e.creatureKey)}</strong>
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

/** Small sheet from the bottom: type a thought, it lands in the Inbox on every device. */
function QuickAdd({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const { appendInboxEntry } = useSheetStore();
  const [text, setText] = useState('');
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => box.current?.querySelector('textarea')?.focus(), []);
  const add = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim()) return;
    appendInboxEntry(text.trim());
    onAdded();
  };
  return (
    <div className="csm-scrim" onClick={onClose}>
      <form ref={box} className="csm-quickadd" onClick={(e) => e.stopPropagation()} onSubmit={add}>
        <GrowingTextarea value={text} onChange={(e) => setText(e.target.value)} onSubmitKey={() => add()} placeholder="Add to Inbox" aria-label="Add to Inbox" />
        <button type="submit" className="cs-btn cs-btn-gold" disabled={!text.trim()}>Add</button>
      </form>
    </div>
  );
}

export function MobileShell(props: MobileShellProps) {
  const { onSelect, onOpenDomain, onOpenAchievements, onOpenSettings, onOpenChat } = props;
  const { toggleQuestDoneToday, undo, todayIso } = useSheetStore();
  const [tab, setTab] = useState<Tab>('sheet');
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<{ text: string; canUndo: boolean; key: number } | null>(null);
  const lists = useQuestLists();

  const say = useCallback((text: string, canUndo = true) => setToast({ text, canUndo, key: Date.now() }), []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), UNDO_MS);
    return () => clearTimeout(id);
  }, [toast]);

  const go = useCallback((next: Tab) => {
    setTab(next);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onOpenCheckIn = () => go('checkin');
    window.addEventListener(OPEN_CHECKIN_TAB_EVENT, onOpenCheckIn);
    return () => window.removeEventListener(OPEN_CHECKIN_TAB_EVENT, onOpenCheckIn);
  }, [go]);

  // Android back: close whatever is open, else go home, else leave the app running in the background.
  useEffect(() => {
    if (!isNativeApp()) return;
    const handle = NativeApp.addListener('backButton', () => {
      if (adding) setAdding(false);
      else if (document.querySelector('[role="dialog"]')) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      } else if (tab !== 'sheet') go('sheet');
      else void NativeApp.minimizeApp();
    });
    return () => void handle.then((h) => h.remove());
  }, [adding, tab, go]);

  const tick = (quest: Quest) => {
    const wasDone = quest.completedDates.includes(todayIso);
    toggleQuestDoneToday(quest.id);
    if (!wasDone) doneHaptic();
    say(wasDone ? 'Unmarked' : `Done: ${lists.title(quest)}`);
  };

  const more: { label: string; icon: string; open: () => void }[] = [
    { label: 'Enemies', icon: SECTION_EMBLEMS.enemies, open: () => go('enemies') },
    { label: 'Workout', icon: modeIcon('Move'), open: () => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT)) },
    { label: 'Allies', icon: PAINTED_ART.fox, open: () => onOpenDomain('allies') },
    { label: 'Inventory', icon: PAINTED_ART.inventorySatchel, open: () => onOpenDomain('inventory') },
    { label: 'Story', icon: PAINTED_ART.library, open: () => onOpenDomain('story') },
    { label: 'Stats', icon: SECTION_EMBLEMS.stats, open: () => onOpenDomain('stats') },
    { label: 'Achievements', icon: EMBLEMS.levelCrest, open: onOpenAchievements },
    { label: 'Settings', icon: PAINTED_ART.uiSettings, open: onOpenSettings },
  ];

  const bar: { id: Tab; label: string; icon: string }[] = [
    { id: 'sheet', label: 'Sheet', icon: EMBLEMS.scrollLogo },
    { id: 'quests', label: 'Quests', icon: SECTION_EMBLEMS.quests },
    { id: 'checkin', label: 'Check-in', icon: PAINTED_ART.checkinTavern },
    { id: 'skills', label: 'Skills', icon: SECTION_EMBLEMS.skills },
    { id: 'more', label: 'More', icon: PAINTED_ART.castle },
  ];

  return (
    <>
      <PhoneHeader {...props} />

      {tab === 'sheet' ? <SheetTab lists={lists} onTick={tick} onSelect={onSelect} onGo={go} /> : null}
      {tab === 'quests' ? <QuestsTab lists={lists} onTick={tick} onSelect={onSelect} /> : null}
      {tab === 'checkin' ? (
        <CheckInTab
          onSaved={() => {
            doneHaptic();
            say('Checked in', false);
            go('sheet');
          }}
          onChat={onOpenChat}
        />
      ) : null}
      {tab === 'skills' ? <SkillsTab onSelect={onSelect} /> : null}
      {tab === 'enemies' ? <EnemiesTab onSelect={onSelect} /> : null}
      {tab === 'more' ? (
        <div className="csm-page csm-more">
          {more.map((m) => (
            <button key={m.label} type="button" onClick={m.open}>
              <img src={m.icon} alt="" />
              {m.label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === 'sheet' || tab === 'quests' ? (
        <button type="button" className="csm-fab" aria-label="Add to Inbox" onClick={() => setAdding(true)}>+</button>
      ) : null}
      {adding ? (
        <QuickAdd
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            tapHaptic();
            say('Added to Inbox');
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

      <nav className="csm-bar" aria-label="Main">
        {bar.map((b) => {
          const current = tab === b.id || (b.id === 'more' && tab === 'enemies');
          return (
            <button
              key={b.id}
              type="button"
              data-tab={b.id}
              className={`${b.id === 'checkin' ? 'is-raised' : ''} ${current ? 'is-current' : ''}`}
              aria-current={current ? 'page' : undefined}
              onClick={() => { tapHaptic(); go(b.id); }}
            >
              <img src={b.icon} alt="" />
              {b.label}
            </button>
          );
        })}
      </nav>

      <WorkoutHost />
    </>
  );
}
