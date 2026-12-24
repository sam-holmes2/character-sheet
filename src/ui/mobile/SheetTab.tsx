import { tickDay } from '../../domain/questSchedule';
import { driveWords } from '../../adapters/driveWords';
import { useCatalogueView } from '../../state/useCatalogueView';
import { useState } from 'react';
import { PAINTED_ART } from '../../assets/artManifest';
import { getBeltProgress, sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from '../../domain/belts';
import { CHECKIN_MEASURES, type Quest } from '../../domain/types';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { driveSyncOffered, isNativeApp } from '../../platform';
import { NoSharedSheetError, useSheetStore } from '../../state/useSheetStore';
import type { DetailSelection } from '../drawers/DetailDrawers';
import { enemyArtKey, ELEMENT_COLORS, enemyLabel, resolveEnemyArt, resolveSkillArt, skillLabel } from '../format';
import { MasteryBar, ThreatBar } from '../MasteryBar';
import { formatCheckInCountdown } from '../workbench/HudHeader';
import { MainQuestBar } from '../workbench/MainQuestBar';
import { Quickstart } from '../welcome/Quickstart';
import { QuestRow } from './QuestRow';
import { useNow, type QuestLists } from './useQuestLists';
import { answerOf } from '../../domain/checkIn';

interface SheetTabProps {
  lists: QuestLists;
  onTick: (quest: Quest, day?: string) => void;
  onSelect: (selection: DetailSelection) => void;
  onGo: (tab: 'quests' | 'skills' | 'enemies' | 'checkin') => void;
  onOpenChat: () => void;
}

/** Android app only, until the phone has joined the shared sheet. */
export function ConnectCard() {
  const { driveStatus, connectDrive, storageDurability } = useSheetStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canStartNew, setCanStartNew] = useState(false);
  if (!isNativeApp() || !driveSyncOffered() || driveStatus !== 'signed-out') return null;
  const connect = async (startNew: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await connectDrive('', { startNew });
    } catch (err) {
      setCanStartNew(err instanceof NoSharedSheetError);
      setError(driveWords(err, storageDurability === 'device'));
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
export function SheetTab({ lists, onTick, onSelect, onGo, onOpenChat }: SheetTabProps) {
  const { todayIso } = useSheetStore();
  const { sheet } = useCatalogueView();
  const now = useNow();
  const checkIn = formatCheckInCountdown(sheet.lastCheckInAt, sheet.headerConfig.checkInCadenceHours ?? 4, now.getTime());
  // Readings, not a reminder: the header owns the due cue (CS-506).
  const readingsLabel = checkIn.isDue ? 'Check-in' : checkIn.label;
  const skills = sortSkillsByFocusPriority(sheet.skills).slice(0, 4);
  const enemies = sortEnemiesByThreatPriority(sheet.enemies).slice(0, 2);

  return (
    <div className="csm-sheet">
      <ConnectCard />

      <Quickstart onOpenChat={onOpenChat} />

        <button type="button" className="csm-checkin" onClick={() => onGo('checkin')} aria-label={`${readingsLabel}. ${CHECKIN_MEASURES.map(m => `${m.label} ${answerOf(sheet, m.id) ?? 'not answered yet'}`).join(', ')}`}>
          <span className="csm-checkin-bars" aria-hidden="true">
            {CHECKIN_MEASURES.map((m) => (
              <span key={m.id} className="csm-checkin-bar" title={`${m.label} ${answerOf(sheet, m.id) ?? 'not answered yet'}`}>
                <span style={{ height: `${answerOf(sheet, m.id) ?? 0}%`, background: ELEMENT_COLORS[m.element] }} />
              </span>
            ))}
          </span>
          <span className="csm-checkin-label">
            <img src={PAINTED_ART.uiTimer} alt="" />
            {readingsLabel}
          </span>
        </button>

      <section aria-label="Now">
        <button type="button" className="csm-head is-gold" onClick={() => onGo('quests')}>
          Now <span>{lists.now.length} ›</span>
        </button>
        <MainQuestBar onOpen={() => onSelect({ kind: 'main' })} />
        {lists.now.length === 0 ? <p className="csm-empty">Nothing due right now.</p> : null}
        {lists.now.slice(0, 3).map(({ quest, dateIso }) => (
          <QuestRow
            key={quest.id}
            quest={quest}
            title={lists.title(quest)}
            canStart={lists.canStart(quest)}
            due={lists.countdown(quest, dateIso)}
            onTick={(q) => onTick(q, tickDay(dateIso, todayIso))}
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
                <span>{skillLabel(s)}</span>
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
                <img src={resolveEnemyArt(enemyArtKey(e), e.rank)} alt="" />
                <span className="csm-enemy-text">
                  <strong>{enemyLabel(e)}</strong>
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
      ) : null}
    </div>
  );
}
