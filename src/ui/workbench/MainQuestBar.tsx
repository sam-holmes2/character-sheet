import { textSize } from '../textSize';
import { useSheetStore } from '../../state/useSheetStore';
import { Tooltip } from '../components/Tooltip';

/** CS-56 (20 Dec 2026): the Main Quest bar sits at the top of Quests, not in the header. */
export function MainQuestBar({ onOpen }: { onOpen: () => void }) {
  const mainQuest = useSheetStore().sheet.mainQuest;
  const title = mainQuest.title.trim() || 'Set a Main Quest';
  return (
    <Tooltip
      className="cs-tip-full"
      content={
        <div>
          <div>Main Quest: {title} ({mainQuest.progress}%)</div>
          {mainQuest.nextStep ? <div style={{ color: 'var(--cs-ink-muted)' }}>Next: {mainQuest.nextStep}</div> : null}
          <div style={{ color: 'var(--cs-brass)', fontSize: textSize('0.74rem'), marginTop: '0.15rem' }}>
            Click to edit Main Quest progress, next step, and done-when criteria
          </div>
        </div>
      }
    >
      <button type="button" className="cs-main-quest-bar cs-main-quest-full" onClick={onOpen} data-testid="main-quest-bar">
        <div className="cs-main-quest-row">
          <span className="cs-main-quest-title">
            <span className="cs-quest-ribbon">Main Quest</span> {title}
            {mainQuest.nextStep ? <span className="cs-main-quest-next">Next: {mainQuest.nextStep}</span> : null}
          </span>
          <span className="cs-main-quest-pct">{mainQuest.progress}%</span>
        </div>
        <div className="cs-gold-track" aria-label="Main Quest Progress">
          <div className="cs-gold-fill" style={{ width: `${mainQuest.progress}%` }} />
        </div>
      </button>
    </Tooltip>
  );
}
