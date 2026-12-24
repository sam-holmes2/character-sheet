import { inventoryLabel } from '../../assets/inventoryArt';
import { useCatalogueView } from '../../state/useCatalogueView';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { EMBLEMS, getClassArt } from '../../assets/artManifest';
import { getBeltProgress, sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from '../../domain/belts';
import { MEASURE_META } from '../../domain/types';
import { ELEMENT_COLORS } from '../format';
import type { DomainViewKind } from '../modals/DomainViewModal';
import { QuestBin } from './QuestBin';
import './sheetOverview.css';
import { answerOf } from '../../domain/checkIn';

interface Props {
  onClose: () => void;
  onOpenDomain: (domain: Exclude<DomainViewKind, null>) => void;
  onOpenAchievements: () => void;
}

export function SheetOverview({ onClose, onOpenDomain, onOpenAchievements }: Props) {
  const { sheet } = useCatalogueView();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    const launcher = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (launcher instanceof HTMLElement && launcher.isConnected) launcher.focus({ preventScroll: true });
    };
  }, []);
  const open = (domain: Exclude<DomainViewKind, null> | 'achievements') => {
    // Restore the Sheet launcher before the next panel captures its return target.
    dialog.current?.close();
    onClose();
    if (domain === 'achievements') onOpenAchievements();
    else onOpenDomain(domain);
  };
  const avatar = sheet.skills.find(s => s.id === sheet.headerConfig.avatarSkillId)
    ?? sheet.skills.find(s => s.pinned) ?? sortSkillsByFocusPriority(sheet.skills)[0];
  const portrait = avatar && getClassArt(avatar.classArtKey, getBeltProgress(avatar.mastery).belt.index, 'portrait', 1, 'animal');
  const title = sheet.earnedTitles?.find(t => t.id === sheet.wornTitleId)?.name
    || sheet.achievements.find(a => a.featured)?.title || sheet.achievements[0]?.title || sheet.title;
  const enemy = sheet.enemies.find(e => e.id === sheet.headerConfig.headerEnemyId)
    ?? sortEnemiesByThreatPriority(sheet.enemies)[0];
  const ally = sheet.allies.find(a => a.pinnedToHeader) ?? sheet.allies.find(a => a.kind !== 'scene');
  const skills = [...sheet.skills].sort((a,b) => b.mastery - a.mastery).slice(0, 3);
  const kit = [...sheet.inventory].sort((a,b) => Number(b.id === sheet.headerConfig.headerItemId) - Number(a.id === sheet.headerConfig.headerItemId) || a.priority - b.priority).slice(0, 2);
  const latest = [...sheet.story.timelineEvents].sort((a,b) => b.date.localeCompare(a.date))[0];
  const earned = [...sheet.achievements].sort((a,b) => (b.date ?? '').localeCompare(a.date ?? ''))[0];
  const quest = sheet.mainQuest;

  return createPortal(
    <dialog ref={dialog} className="cs-overview" aria-label="Character Sheet" onCancel={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cs-overview-page">
        <button type="button" className="cs-overview-close" onClick={onClose} aria-label="Close Character Sheet">×</button>
        <header>
          <img src={portrait || EMBLEMS.scrollLogo} alt="" />
          <div>
            <h1>{sheet.name || 'Your character'}</h1>
            {title && <em>{title}</em>}
            <p>Level {sheet.level} · {sheet.xpTotal.toLocaleString()} XP{avatar && ' · ' + avatar.className}</p>
          </div>
        </header>
        <button className="cs-overview-goal" onClick={() => open('quests')}>
          <strong>Main Quest ↗</strong>
          <span>{quest.title || 'Set a Main Quest'}</span>
          <progress max="100" value={quest.progress} />
          <b>{quest.progress}%</b>
          {quest.nextStep && <small>Next · {quest.nextStep}</small>}
        </button>
        <div className="cs-overview-grid">
          <button onClick={() => open('stats')}>
            <strong>Vitals ↗</strong>
            {MEASURE_META.filter(m => m.group === 'vitals').map(m =>
              <span key={m.id}>{m.label}<b style={{color: ELEMENT_COLORS[m.element]}}>{answerOf(sheet, m.id) === null ? '–' : `${sheet.checkIn[m.id]}%`}</b></span>)}
          </button>
          <button onClick={() => open('skills')}>
            <strong>Strongest skills ↗</strong>
            {skills.map(s => <span key={s.id}>{s.name}<b>{s.mastery}%</b></span>)}
            {!skills.length && 'Choose a skill'}
          </button>
          <button onClick={() => open('enemies')}><strong>Enemy ↗</strong>{enemy ? enemy.name + ' · ' + enemy.hp + ' HP' : 'View enemies'}</button>
          <button onClick={() => open('allies')}><strong>Ally ↗</strong>{ally?.name || 'View allies'}</button>
          <button onClick={() => open('inventory')}><strong>Inventory ↗</strong>{kit.map(inventoryLabel).join(' · ') || 'View inventory'}</button>
          <button onClick={() => open('achievements')}><strong>Achievements ↗</strong>{earned?.title || 'View achievements'}</button>
        </div>
        <button onClick={() => open('story')}><strong>Story ↗</strong>{latest ? latest.date + ' · ' + latest.title : 'Open timeline'}</button>
        <QuestBin bin={sheet.questBin} />
      </div>
    </dialog>, document.body,
  );
}
