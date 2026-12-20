import { useState } from 'react';
import { isUntouchedBlankSheet } from '../../domain/blankSheet';
import { PAINTED_ART } from '../../assets/artManifest';
import { getBeltProgress, sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from '../../domain/belts';
import { MEASURE_META, type Quest } from '../../domain/types';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { isNativeApp } from '../../platform';
import { NoSharedSheetError, useSheetStore } from '../../state/useSheetStore';
import type { DetailSelection } from '../drawers/DetailDrawers';
import { ELEMENT_COLORS, formatCreatureLabel, resolveEnemyArt, resolveSkillArt } from '../format';
import { MasteryBar, ThreatBar } from '../MasteryBar';
import { formatCheckInCountdown } from '../workbench/HudHeader';
import { QuestRow } from './QuestRow';
import { useNow, type QuestLists } from './useQuestLists';

interface SheetTabProps {
  lists: QuestLists;
  onTick: (quest: Quest) => void;
  onSelect: (selection: DetailSelection) => void;
  onGo: (tab: 'quests' | 'skills' | 'enemies' | 'checkin') => void;
}

/** Android app only, until the phone has joined the shared sheet. */
function ConnectCard() {
  const { driveStatus, connectDrive } = useSheetStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canStartNew, setCanStartNew] = useState(false);
  if (!isNativeApp() || driveStatus !== 'signed-out') return null;
  const connect = async (startNew: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await connectDrive('', { startNew });
    } catch (err) {
      setCanStartNew(err instanceof NoSharedSheetError);
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="csm-connect" aria-label="Connect Google Drive">
      <strong>Bring your sheet to this phone</strong>
      <p>{error ?? 'Sign in with Google to load your sheet from your own Drive.'}</p>
      <div className="csm-connect-actions">
        <button type="button" className="cs-btn cs-btn-gold" disabled={busy} onClick={() => void connect(false)}>
          {busy ? 'Signing in…' : error ? 'Try again' : 'Sign in with Google'}
        </button>
        {canStartNew ? (
          <button type="button" className="cs-btn" disabled={busy} onClick={() => void connect(true)}>
            Start a new sheet
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** Home: everything that matters on one screen, no scrolling on a typical phone. */
export function SheetTab({ lists, onTick, onSelect, onGo }: SheetTabProps) {
  const { sheet, resetToStarter } = useSheetStore();
  const now = useNow();
  const checkIn = formatCheckInCountdown(sheet.lastCheckInAt, sheet.headerConfig.checkInCadenceHours ?? 4, now.getTime());
  const skills = sortSkillsByFocusPriority(sheet.skills).slice(0, 4);
  const enemies = sortEnemiesByThreatPriority(sheet.enemies).slice(0, 2);

  return (
    <div className="csm-sheet">
      <ConnectCard />

      {isUntouchedBlankSheet(sheet) ? (
        <section className="csm-connect" aria-label="Starter example">
          <strong>New character sheet</strong>
          <p>Start adding your own quests, or explore a filled-in example.</p>
          <div className="csm-connect-actions">
            <button type="button" className="cs-btn cs-btn-gold" onClick={resetToStarter}>
              Try Steve demo
            </button>
          </div>
        </section>
      ) : null}

      <button type="button" className={`csm-checkin ${checkIn.isDue ? 'is-due' : ''}`} onClick={() => onGo('checkin')} aria-label={checkIn.label}>
        <span className="csm-checkin-bars" aria-hidden="true">
          {MEASURE_META.map((m) => (
            <span key={m.id} className="csm-checkin-bar">
              <span style={{ height: `${sheet.checkIn[m.id]}%`, background: ELEMENT_COLORS[m.element] }} />
            </span>
          ))}
        </span>
        <span className="csm-checkin-label">
          <img src={PAINTED_ART.uiTimer} alt="" />
          {checkIn.label}
        </span>
      </button>

      <section aria-label="Now">
        <button type="button" className="csm-head is-gold" onClick={() => onGo('quests')}>
          Now <span>{lists.now.length} ›</span>
        </button>
        {lists.now.length === 0 ? <p className="csm-empty">Nothing due right now.</p> : null}
        {lists.now.slice(0, 3).map(({ quest }) => (
          <QuestRow
            key={quest.id}
            quest={quest}
            title={lists.title(quest)}
            due={lists.countdown(quest)}
            onTick={onTick}
            onOpen={(id) => onSelect({ kind: 'quest', id })}
          />
        ))}
      </section>

      <section aria-label="Skills">
        <button type="button" className="csm-head is-purple" onClick={() => onGo('skills')}>
          Skills <span>{sheet.skills.length} ›</span>
        </button>
        {skills.length === 0 ? (
          <p className="csm-empty">No skills yet.</p>
        ) : (
          <div className="csm-skill-row">
            {skills.map((s) => (
              <button key={s.id} type="button" className="csm-skill" onClick={() => onSelect({ kind: 'skill', id: s.id })}>
                <img src={resolveSkillArt(s.classArtKey, getBeltProgress(s.mastery).belt.index)} alt="" />
                <MasteryBar value={s.mastery} />
                <span>{s.className}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Enemies">
        <button type="button" className="csm-head is-red" onClick={() => onGo('enemies')}>
          Enemies <span>{sheet.enemies.length} ›</span>
        </button>
        {enemies.length === 0 ? (
          <p className="csm-empty">No enemies yet.</p>
        ) : (
          <div className="csm-enemy-row">
            {enemies.map((e) => (
              <button key={e.id} type="button" className="csm-enemy" onClick={() => onSelect({ kind: 'enemy', id: e.id })}>
                <img src={resolveEnemyArt(e.creatureKey, e.rank)} alt="" />
                <span className="csm-enemy-text">
                  <strong>{formatCreatureLabel(e.creatureKey)}</strong>
                  <ThreatBar value={e.hp} colour={ELEMENT_COLORS[e.element]} />
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {lists.workoutDue ? (
        <button type="button" className="csm-slot is-workout" onClick={() => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))}>
          <span>
            <strong>{lists.title(lists.workoutDue)}</strong>
            <small>{lists.why(lists.workoutDue)}</small>
          </span>
          <span className="csm-start">▶ Start</span>
        </button>
      ) : (
        <button type="button" className="csm-slot" onClick={() => onSelect({ kind: 'main' })}>
          <span>
            <strong>{sheet.mainQuest.title.trim() || 'Set a Main Quest'}</strong>
            {sheet.mainQuest.nextStep ? <small>Next: {sheet.mainQuest.nextStep}</small> : null}
            <span className="cs-gold-track">
              <span className="cs-gold-fill" style={{ width: `${sheet.mainQuest.progress}%`, display: 'block' }} />
            </span>
          </span>
        </button>
      )}
    </div>
  );
}
