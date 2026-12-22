import { SECTION_TABS, type SectionId } from '../sections';
import { isUntouchedBlankSheet } from '../../domain/blankSheet';
import { getActiveActivityWindows } from '../../domain/activityMenu';
import type { InboxEntry } from '../../domain/types';
import { InventoryPanel } from './InventoryPanel';
import { useState } from 'react';
import { useSheetStore } from '../../state/useSheetStore';
import type { DomainViewKind } from '../modals/DomainViewModal';
import { EnemiesPanel } from './EnemiesPanel';
import { InboxBar } from './InboxBar';
import { CardSlot } from './CardSlot';
import { QuestBoard } from './QuestBoard';
import { EMBLEMS } from '../../assets/artManifest';
import { SheetOverview } from './SheetOverview';
import './sheetNavigation.css';
import { SkillsPanel } from './SkillsPanel';
import { StatsStrip } from './StatsStrip';
import { WorkoutHost } from '../workout/WorkoutHost';
import type { JournalCard } from '../../domain/journalModes';

interface DailyWorkbenchProps {
  onSelectSkill: (skillId: string) => void;
  onSelectEnemy: (enemyId: string) => void;
  onSelectQuest: (questId: string) => void;
  onOpenMainQuest: () => void;
  onOpenDomain: (domain: Exclude<DomainViewKind, null>) => void;
  onOpenActivityMenu?: () => void;
  activeActivityTitle?: string | null;
  onChatFromEntry: (entry: InboxEntry) => void;
  onChatFromText: (text: string) => void;
  onDiscussCard: (card: JournalCard) => void;
  onOpenAchievements: () => void;
}

export function DailyWorkbench({
  onSelectSkill,
  onSelectEnemy,
  onSelectQuest,
  onOpenMainQuest,
  onOpenDomain,
  onOpenActivityMenu,
  activeActivityTitle,
  onChatFromEntry,
  onChatFromText,
  onDiscussCard,
  onOpenAchievements,
}: DailyWorkbenchProps) {
  const { sheet, resetToStarter } = useSheetStore();
  const activeTitle =
    activeActivityTitle !== undefined
      ? activeActivityTitle
      : (getActiveActivityWindows(sheet.activityMenus)[0]?.title ?? null);

  const pages = sheet.headerConfig.navMode === 'pages';
  const [page, setPage] = useState<SectionId>('quests');
  const [overview, setOverview] = useState(false);
  const show = (id: SectionId) => !pages || page === id;

  const counts: Partial<Record<string, number>> = {
    quests: sheet.quests.length,
    skills: sheet.skills.length,
    enemies: sheet.enemies.length,
    inventory: sheet.inventory.length,
    allies: sheet.allies.length,
    story: sheet.story.timelineEvents.length,
    achievements: sheet.achievements.length,
  };
  const onTab = (tab: (typeof SECTION_TABS)[number]) => {
    if (pages && tab.onPage) {
      setPage(tab.id as SectionId);
      return;
    }
    if (tab.id === 'achievements') {
      onOpenAchievements();
      return;
    }
    onOpenDomain(tab.id as Exclude<DomainViewKind, null>);
  };

  const renderTab = (tab: (typeof SECTION_TABS)[number]) => (
    <button
      key={tab.id}
      type="button"
      data-tab={tab.id}
      className={`cs-section-tab ${pages && tab.id === page ? 'is-current' : ''} ${pages && !tab.onPage ? 'is-realm' : ''}`}
      onClick={() => onTab(tab)}
    >
      <span className="cs-section-tab-icon" aria-hidden="true" />
      <span className="cs-section-label">
        {tab.label}
        {counts[tab.id] !== undefined ? <span className="cs-section-tab-count">{counts[tab.id]}</span> : null}
        {pages && !tab.onPage ? <span aria-hidden="true"> ↗</span> : null}
      </span>
    </button>
  );

  return (
    <>
      {overview && <SheetOverview onClose={() => setOverview(false)} onOpenDomain={onOpenDomain} onOpenAchievements={onOpenAchievements} />}
      <nav className="cs-section-tabs cs-sheet-nav" aria-label="Sections">
        <button type="button" className="cs-nav-sheet" aria-label="Open Character Sheet" title="Character Sheet"
          aria-haspopup="dialog" onClick={() => setOverview(true)}>
          <img src={EMBLEMS.scrollLogo} alt="" />
          Sheet
        </button>
        {SECTION_TABS.map(renderTab)}
      </nav>

      <CardSlot onDiscuss={onDiscussCard} sheet={sheet} onRelated={(target) => {
        if (target.kind === 'section') onOpenDomain(target.section);
        else if (target.kind === 'skill') onSelectSkill(target.id);
        else if (target.kind === 'enemy') onSelectEnemy(target.id);
        else onSelectQuest(target.id);
      }} />
      <InboxBar onChatFromEntry={onChatFromEntry} onChatFromText={onChatFromText} />

      <WorkoutHost />

      {isUntouchedBlankSheet(sheet) ? (
        <section
          className="cs-panel cs-starter-banner"
          aria-label="Starter example"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong>New character sheet</strong>
            <span className="cs-muted" style={{ marginLeft: '0.5rem' }}>
              Start adding your own quests, or explore a filled-in example.
            </span>
          </div>
          <button type="button" className="cs-btn cs-btn-gold" onClick={resetToStarter}>
            Try Steve demo
          </button>
        </section>
      ) : null}

      {show('quests') ? (
        <div id="cs-section-quests" className="cs-section-anchor">
          <QuestBoard onOpenMainQuest={onOpenMainQuest} onSelectQuest={onSelectQuest} onOpenDomain={() => onOpenDomain('quests')} />
        </div>
      ) : null}

      {show('skills') || show('enemies') ? (
        <div className={pages ? '' : 'cs-workbench-cols'}>
          {show('skills') ? (
            <div id="cs-section-skills" className="cs-section-anchor">
              <SkillsPanel onSelectSkill={onSelectSkill} onOpenDomain={() => onOpenDomain('skills')} />
            </div>
          ) : null}
          {show('enemies') ? (
            <div id="cs-section-enemies" className="cs-section-anchor">
              <EnemiesPanel onSelectEnemy={onSelectEnemy} onOpenDomain={() => onOpenDomain('enemies')} />
            </div>
          ) : null}
        </div>
      ) : null}

      {show('inventory') ? (
        <div id="cs-section-inventory" className="cs-section-anchor">
          <InventoryPanel onOpenDomain={() => onOpenDomain('inventory')} />
        </div>
      ) : null}

      {activeTitle && onOpenActivityMenu ? (
        <nav className="cs-realm-strip" aria-label="Current activity">
          <button type="button" className="cs-realm-btn is-activity-active" onClick={onOpenActivityMenu}>
            ✦ {activeTitle}
          </button>
        </nav>
      ) : null}

      <StatsStrip onOpenDomain={() => onOpenDomain('stats')} />
    </>
  );
}
