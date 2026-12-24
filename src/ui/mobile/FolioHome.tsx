import { useSyncExternalStore } from 'react';
import { EMBLEMS, PAINTED_ART, getClassArt, getCreatureArt } from '../../assets/artManifest';
import { getAllyArt } from '../../assets/allyArt';
import { inventoryLabel, inventoryPinArt } from '../../assets/inventoryArt';
import { isUntouchedBlankSheet } from '../../domain/blankSheet';
import { getBeltProgress, getXpSegments, sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from '../../domain/belts';
import { CHECKIN_MEASURES, type InventoryItem, type InventoryKind, type SheetV2 } from '../../domain/types';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { useCatalogueView } from '../../state/useCatalogueView';
import { useSheetStore } from '../../state/useSheetStore';
import { enemyArtKey, ELEMENT_ART, SECTION_EMBLEMS, enemyCardLine, enemyLabel, resolveEnemyArt, skillLabel } from '../format';
import type { DomainViewKind } from '../modals/DomainViewModal';
import { formatCheckInCountdown } from '../workbench/HudHeader';
import { awaySince, oldQuests } from '../../domain/welcomeBack';
import { useNow, type QuestLists } from './useQuestLists';
import { useWelcomeBack, WelcomeBack } from './WelcomeBack';
import { ConnectCard } from './SheetTab';
import { BackupReminder } from '../components/BackupReminder';
import { FeedbackAsk } from '../components/FeedbackAsk';
import { Quickstart } from '../welcome/Quickstart';
import './folio.css';
import { answerOf } from '../../domain/checkIn';

/** Leather or parchment folio, chosen in Settings and kept on this device. */
export type FolioLook = 'leather' | 'parchment';
const LOOK_KEY = 'cs-folio-look';
const LOOK_EVENT = 'cs:folio-look';

export function readFolioLook(): FolioLook {
  try {
    return localStorage.getItem(LOOK_KEY) === 'parchment' ? 'parchment' : 'leather';
  } catch {
    return 'leather';
  }
}

export function setFolioLook(look: FolioLook): void {
  try {
    localStorage.setItem(LOOK_KEY, look);
  } catch {
    /* storage unavailable: the look lasts for this visit */
  }
  window.dispatchEvent(new Event(LOOK_EVENT));
}

export function useFolioLook(): FolioLook {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(LOOK_EVENT, cb);
      return () => window.removeEventListener(LOOK_EVENT, cb);
    },
    readFolioLook,
    () => 'leather',
  );
}

/** The player's own words, unless the tile already says them. Capitals throughout would not fit a third of a small phone. */
function ownWords(words: string, shown: string): string | undefined {
  const own = words.trim();
  if (!own || own.toLowerCase() === shown.toLowerCase()) return undefined;
  return own.length > 4 && own === own.toUpperCase() ? own[0] + own.slice(1).toLowerCase() : own;
}

interface Tile {
  key: string;
  label: string;
  art?: string;
  name: string;
  /** What the player called it, under the class or creature. */
  own?: string;
  empty: boolean;
  open: () => void;
}

function pinnedGear(sheet: SheetV2, kind: InventoryKind): InventoryItem | undefined {
  const items = sheet.inventory.filter((i) => i.kind === kind);
  return items.find((i) => i.id === sheet.headerConfig.headerItemId)
    ?? [...items].sort((a, b) => a.priority - b.priority || (b.alignment ?? -1) - (a.alignment ?? -1))[0];
}

export interface FolioHomeProps {
  onGo: (tab: 'quests' | 'checkin' | 'skills' | 'enemies') => void;
  onOpenDomain: (domain: DomainViewKind) => void;
  onOpenMainQuest: () => void;
  onOpenAchievements: () => void;
  onOpenSettings: () => void;
  lists: QuestLists;
  onOpenChat: () => void;
}

/** The phone home: a character sheet page whose big pictures show what is pinned in each section. */
export function FolioHome({ onGo, onOpenDomain, onOpenMainQuest, onOpenAchievements, onOpenSettings, lists, onOpenChat }: FolioHomeProps) {
  const { sheet } = useCatalogueView();
  const { todayIso, resetToStarter, applyOperations, notify } = useSheetStore();
  const look = useFolioLook();
  const now = useNow();
  const xp = getXpSegments(sheet.xpLog, sheet.xpTotal, sheet.xpToNext, todayIso);
  const title =
    sheet.earnedTitles?.find((t) => t.id === sheet.wornTitleId)?.name ??
    (sheet.achievements.find((a) => a.featured) ?? sheet.achievements[0])?.title ??
    sheet.title;
  const checkIn = formatCheckInCountdown(sheet.lastCheckInAt, sheet.headerConfig.checkInCadenceHours ?? 4, now.getTime());

  const skill = (sheet.headerConfig.avatarSkillId ? sheet.skills.find((s) => s.id === sheet.headerConfig.avatarSkillId) : undefined)
    ?? sheet.skills.find((s) => s.pinned) ?? sortSkillsByFocusPriority(sheet.skills)[0];
  const skillArt = skill && getClassArt(skill.classArtKey ?? '', getBeltProgress(skill.mastery).belt.index, 'full', 1, 'animal');
  const portrait = skill && getClassArt(skill.classArtKey ?? '', getBeltProgress(skill.mastery).belt.index, 'portrait', 1, 'animal');
  const enemy = sheet.enemies.find((e) => e.id === sheet.headerConfig.headerEnemyId) ?? sortEnemiesByThreatPriority(sheet.enemies)[0];
  const allies = sheet.allies.filter((a) => a.kind !== 'scene');
  const ally = allies.find((a) => a.pinnedToHeader) ?? allies[0];
  const weapon = pinnedGear(sheet, 'loot');
  const armor = pinnedGear(sheet, 'essential');
  const period = sheet.story?.lifePeriods?.[sheet.story.lifePeriods.length - 1];
  const moment = sheet.story?.timelineEvents?.[sheet.story.timelineEvents.length - 1];
  const storyName = period?.name ?? moment?.title;

  const tiles: Tile[] = [
    { key: 'skills', label: 'Skills', empty: !skill, name: skill ? skillLabel(skill) : 'Add your first skill',
      own: skill && ownWords(skill.name, skillLabel(skill)),
      art: skillArt ?? getClassArt('bard', 0, 'full', 1, 'animal') ?? SECTION_EMBLEMS.skills, open: () => onGo('skills') },
    { key: 'enemies', label: 'Enemies', empty: !enemy, name: enemy ? enemyLabel(enemy) : 'Name your first enemy',
      own: enemy && ownWords(enemyCardLine(enemy), enemyLabel(enemy)),
      art: enemy ? (getCreatureArt(enemyArtKey(enemy), enemy.rank - 1, 'full') ?? resolveEnemyArt(enemyArtKey(enemy), enemy.rank))
        : (getCreatureArt('beholder', 0, 'full') ?? SECTION_EMBLEMS.enemies), open: () => onGo('enemies') },
    { key: 'allies', label: 'Allies', empty: !ally, name: ally?.name ?? 'Add an ally',
      art: getAllyArt(ally?.artKey ?? 'DogGolden'), open: () => onOpenDomain('allies') },
    { key: 'weapons', label: 'Weapons', empty: !weapon, name: weapon ? inventoryLabel(weapon) : 'Pick a value',
      art: weapon ? inventoryPinArt(weapon) : PAINTED_ART.inventoryWeapon, open: () => onOpenDomain('inventory') },
    { key: 'armor', label: 'Armor', empty: !armor, name: armor ? inventoryLabel(armor) : 'Pick a need',
      art: armor ? inventoryPinArt(armor) : PAINTED_ART.inventoryArmor, open: () => onOpenDomain('inventory') },
    { key: 'story', label: 'Story', empty: !storyName, name: storyName ?? 'Start your story',
      art: PAINTED_ART.uiCombatLog, open: () => onOpenDomain('story') },
  ];

  const more = [
    { label: 'Achievements', icon: PAINTED_ART.uiPriority, open: onOpenAchievements },
    { label: 'Stats', icon: SECTION_EMBLEMS.stats, open: () => onOpenDomain('stats') },
    { label: 'Counters', icon: PAINTED_ART.counters, open: () => onOpenDomain('counters') },
    { label: 'Workout', icon: PAINTED_ART.monk, open: () => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT)) },
  ];

  const checkedIn = !!sheet.lastCheckInAt;
  const blank = isUntouchedBlankSheet(sheet);
  const [back, closeBack] = useWelcomeBack(awaySince(sheet, todayIso));
  const nextQuest = lists.now[0]?.quest;
  const old = back ? oldQuests(sheet.quests, todayIso) : [];
  const setAside = () => {
    applyOperations(old.map((q) => ({ type: 'removeQuest', questId: q.id })));
    notify('Old Quests set aside.');
    closeBack();
  };

  return (
    <div className={`csf-page is-${look}`} data-folio-look={look}>
      <Quickstart onOpenChat={onOpenChat} />
      <ConnectCard />
      {back ? (
        <WelcomeBack name={sheet.name} onSetAside={old.length ? setAside : undefined} onClose={closeBack} />
      ) : <BackupReminder><FeedbackAsk /></BackupReminder>}
      <section className="csf-sheet" aria-label="Character sheet">
        <div className="csf-hero">
          <button type="button" className="csf-portrait" onClick={() => onGo('skills')}
            aria-label={skill ? 'Open Skills' : 'Choose your portrait: add a skill'}>
            {skillArt ?? portrait ? <img src={skillArt ?? portrait} alt="" /> : (
              <>
                <img src={getClassArt('bard', 0, 'full', 1, 'animal') ?? EMBLEMS.scrollLogo} alt="" className="is-placeholder" />
                <span className="csf-pick">Tap to choose your portrait</span>
              </>
            )}
          </button>
          <div className="csf-id">
            <h1 className={sheet.name.split(/\s+/).some((w) => w.length > 8) ? 'is-long' : undefined}>{sheet.name}</h1>
            {title?.trim() ? (
              <button type="button" className="csf-title" onClick={onOpenAchievements}>{title}</button>
            ) : null}
            <div className="csf-level">Level {sheet.level}</div>
            <div className="csf-xp" role="progressbar" aria-label={`Level ${sheet.level}, ${xp.xpIntoLevel} of ${xp.levelSpan} XP`}
              aria-valuemin={0} aria-valuemax={xp.levelSpan} aria-valuenow={xp.xpIntoLevel}>
              <span style={{ width: `${(xp.xpIntoLevel / Math.max(1, xp.levelSpan)) * 100}%` }} />
            </div>
          </div>
          <button type="button" className="csm-settings" aria-label="Settings" onClick={onOpenSettings}>
            <img src={PAINTED_ART.uiSettings} alt="" />
          </button>
        </div>

        <button type="button" className="csf-elements" onClick={() => onGo('checkin')} aria-label="Open Check-in">
          {CHECKIN_MEASURES.map((m) => (
            <span key={m.id} className="csf-element">
              <span className="csf-element-top">
                <img src={ELEMENT_ART[m.element]} alt="" />
                <strong>{answerOf(sheet, m.id) ?? '–'}</strong>
              </span>
              <small>{m.label}</small>
            </span>
          ))}
        </button>

        <button type="button" className="csf-main" onClick={onOpenMainQuest}>
          <span className="csf-label">Main Quest</span>
          <strong>{sheet.mainQuest.title.trim() || 'Set your Main Quest'}</strong>
          <span className="csf-bar"><span style={{ width: `${sheet.mainQuest.progress}%` }} /></span>
        </button>

        {nextQuest ? (
          <button type="button" className="csf-next" onClick={() => onGo('quests')}>
            <span>Next:</span> <strong>{lists.title(nextQuest)}</strong> <span aria-hidden="true">›</span>
          </button>
        ) : null}

        <div className="csf-tiles">
          {tiles.map((t) => (
            <button key={t.key} type="button" data-tile={t.key} className={`csf-tile ${t.empty ? 'is-empty' : ''}`} onClick={t.open}>
              <span className="csf-label">{t.label}</span>
              {t.art ? <img src={t.art} alt="" /> : <span className="csf-noart" />}
              <span className="csf-name">{t.name}</span>
              {t.own ? <span className={`csf-own ${t.own.length > 48 ? 'is-long' : ''}`}>{t.own}</span> : null}
            </button>
          ))}
        </div>

        <nav className="csf-more" aria-label="More sections">
          {more.map((m) => (
            <button key={m.label} type="button" onClick={m.open}>
              <img src={m.icon} alt="" />
              <span>{m.label}</span>
            </button>
          ))}
        </nav>
      </section>

      <button type="button" className={`csf-checkin ${checkIn.isDue ? 'is-due' : ''}`} onClick={() => onGo('checkin')}>
        <img src={PAINTED_ART.uiTimer} alt="" />
        <strong>Check-in</strong>
        <span>{checkedIn ? (checkIn.isDue ? '' : checkIn.label.replace(/^Check-in /, '')) : ''}</span>
      </button>

      {blank ? (
        <p className="csf-example">
          Want to see a filled-in sheet first? <button type="button" onClick={resetToStarter}>See Steve’s example</button>
        </p>
      ) : null}
    </div>
  );
}

/** Settings: the phone Sheet as dark leather or a light parchment page. */
export function FolioLookPicker() {
  const look = useFolioLook();
  return (
    <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
      <span>Sheet look</span>
      <select className="cs-select" aria-label="Sheet look" value={look} onChange={(e) => setFolioLook(e.target.value as FolioLook)}>
        <option value="leather">Leather</option>
        <option value="parchment">Parchment</option>
      </select>
    </label>
  );
}
