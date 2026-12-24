import { textSize } from '../textSize';
import { useCatalogueView } from '../../state/useCatalogueView';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatEventCountdown } from '../../adapters/calendar';
import { PAINTED_ART, getCreatureArt } from '../../assets/artManifest';
import { inventoryLabel, inventoryPinArt } from '../../assets/inventoryArt';
import { getAllyArt } from '../../assets/allyArt';
import { getCurrentActivity, getRecommendedActivities } from '../../domain/activityMenu';
import { usePinChoices } from './PinChoices';
import { getXpSegments } from '../../domain/belts';
import { isOutOfHours, MODE_META } from '../../domain/modeInference';
import { modeIcon, sceneFor, timeOfDay } from '../modeArt';
import { REST_LABELS, getRunningRest } from '../../domain/restTimers';
import { useCurrentMode } from '../useCurrentMode';
import { enemyArtKey, enemyLabel, formatCreatureLabel, rankToRoman, resolveEnemyArt } from '../format';
import { HeaderAvatar } from './HeaderAvatar';
import { Tooltip } from '../components/Tooltip';

interface HudHeaderProps {
  onOpenCheckIn: () => void;
  onOpenAchievements: () => void;
  onOpenActivityMenu?: () => void;
  onSelectEnemy?: (enemyId: string) => void;
  onOpenInventory?: () => void;
  onOpenAllies?: () => void;
}

const BUBBLE_OFFSETS = [12, 24, 38, 52, 67, 81, 90] as const;

export function formatCheckInCountdown(
  lastCheckInAt: string | undefined,
  cadenceHours: number,
  nowMs: number,
): { label: string; shortLabel: string; isDue: boolean; remainingFraction: number } {
  const due = { label: 'Check-in due', shortLabel: 'Check-in due', isDue: true, remainingFraction: 0 };
  if (!lastCheckInAt) return due;
  const lastMs = new Date(lastCheckInAt).getTime();
  if (!Number.isFinite(lastMs)) return due;

  const cadenceMs = cadenceHours * 3_600_000;
  const remainingMs = lastMs + cadenceMs - nowMs;
  if (remainingMs <= 0) return due;

  const totalMins = Math.max(1, Math.ceil(remainingMs / 60_000));
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const shortLabel = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  const label = `Check-in in ${shortLabel}`;
  return { label, shortLabel, isDue: false, remainingFraction: Math.min(1, remainingMs / cadenceMs) };
}

const RING_R = 27;
const RING_C = 2 * Math.PI * RING_R;

/** Big round header icon with a ring showing how much of a timer is left. */
function RingIconButton({
  img,
  ariaLabel,
  remainingFraction,
  caption,
  state,
  isCheckIn,
  onClick,
}: {
  img: string;
  ariaLabel: string;
  remainingFraction: number;
  caption?: string;
  state: 'due' | 'active' | 'idle' | 'late';
  isCheckIn?: boolean;
  onClick?: () => void;
}) {
  const ringFraction = isCheckIn
    ? (state === 'due' ? 0 : remainingFraction)
    : (state === 'due' ? 1 : remainingFraction);
  return (
    <button
      type="button"
      className={`cs-ring-icon is-${state}${isCheckIn ? ' is-checkin' : ''}`}
      onClick={onClick}
      aria-label={ariaLabel}
      style={{ '--frac': ringFraction } as React.CSSProperties}
    >
      <span className="cs-ring-icon-disc">
        {isCheckIn && state === 'due' && <span className="cs-checkin-due-halo" aria-hidden="true" />}
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r={RING_R} className="cs-ring-icon-track" />
          <circle
            cx="32"
            cy="32"
            r={RING_R}
            className="cs-ring-icon-fill"
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (1 - ringFraction)}
          />
        </svg>
        <img src={img} alt="" />
        {!isCheckIn && state === 'due' && <span className="cs-due-sparkle" aria-hidden="true">✦</span>}
      </span>
      {caption && <span className="cs-ring-icon-caption">{caption}</span>}
    </button>
  );
}

/** Living layer over the painting: firelight breathing, drifting embers or leaves, candle flicker. */
function SceneFx({ scene }: { scene: string }) {
  const fire = scene === 'night-camp' || scene === 'dusk-ridge' || scene === 'hamlet';
  const leaves = scene === 'valley' || scene === 'sunrise-pass';
  return (
    <div className="cs-scene-fx" aria-hidden="true">
      <div className="cs-scene-art" />
      {fire ? <div className="cs-scene-glow" /> : null}
      {Array.from({ length: 14 }, (_, i) => (
        <span key={i} className={leaves ? 'cs-leaf' : 'cs-ember'} style={{ '--i': i } as React.CSSProperties} />
      ))}
      <div className="cs-scene-scrim" />
    </div>
  );
}

export function HudHeader({
  onOpenCheckIn,
  onOpenAchievements,
  onOpenActivityMenu,
  onSelectEnemy,
  onOpenInventory,
  onOpenAllies,
}: HudHeaderProps) {
  const { sheet, todayIso } = useCatalogueView();
  const [now, setNow] = useState(() => new Date());
  const [bubbleBurstKey, setBubbleBurstKey] = useState(0);
  const prevXpRef = useRef(sheet.xpTotal);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (sheet.xpTotal > prevXpRef.current) {
      setBubbleBurstKey((k) => k + 1);
    }
    prevXpRef.current = sheet.xpTotal;
  }, [sheet.xpTotal]);

  const xpSeg = useMemo(
    () => getXpSegments(sheet.xpLog, sheet.xpTotal, sheet.xpToNext, todayIso),
    [sheet.xpLog, sheet.xpTotal, sheet.xpToNext, todayIso],
  );

  const nextEvent = useMemo(() => {
    const nowMs = now.getTime();
    return sheet.calendarEvents
      .filter((ev) => new Date(ev.endIso).getTime() > nowMs)
      .sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso))[0];
  }, [sheet.calendarEvents, now]);

  const pins = usePinChoices();
  const { enemy: headerEnemy, item: headerItem, ally: pinnedAlly } = pins;
  const pinArt = inventoryPinArt(headerItem);

  const timeText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateText = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const cfg = sheet.headerConfig;
  const cadenceHours = cfg.checkInCadenceHours ?? 4;
  const checkInTimer = formatCheckInCountdown(sheet.lastCheckInAt, cadenceHours, now.getTime());

  const currentActivity = getCurrentActivity(sheet.story.journal, now);
  const currentMode = useCurrentMode(now, true);
  // Gentle nudge, no nag: Work out of hours tints the mode cue amber and says so once in the caption.
  const workLate = currentMode?.mode === 'Work' && isOutOfHours(now, sheet.headerConfig.workdayEnd);
  const runningRest = getRunningRest(sheet.restLog);
  const restMins = runningRest ? Math.max(0, Math.round((now.getTime() - Date.parse(runningRest.startedAt)) / 60_000)) : 0;
  const topPick = getRecommendedActivities(sheet.activityMenus, now)[0];
  const activityMinsLeft = currentActivity
    ? Math.max(1, Math.ceil((currentActivity.endsAt.getTime() - now.getTime()) / 60_000))
    : 0;

  const featuredAch = sheet.achievements.find((a) => a.featured) ?? sheet.achievements[0];
  const wornTitle = sheet.earnedTitles?.find((t) => t.id === sheet.wornTitleId);
  const featuredTitle = wornTitle?.name || featuredAch?.title || sheet.title;

  const titleTooltip = wornTitle ? (
    <div>
      <strong>{wornTitle.name}</strong>
      <div>{wornTitle.why}</div>
      {wornTitle.earnedAt ? (
        <div style={{ color: 'var(--cs-ink-muted)', fontSize: textSize('0.74rem'), marginTop: '0.15rem' }}>
          Earned {wornTitle.earnedAt}
        </div>
      ) : null}
      <div style={{ color: 'var(--cs-brass)', fontSize: textSize('0.74rem'), marginTop: '0.2rem' }}>
        Click to change title
      </div>
    </div>
  ) : featuredAch ? (
    <div>
      <strong>{featuredAch.title}</strong>
      {featuredAch.description ? <div>{featuredAch.description}</div> : null}
      {featuredAch.date ? (
        <div style={{ color: 'var(--cs-ink-muted)', fontSize: textSize('0.74rem'), marginTop: '0.15rem' }}>
          Earned {featuredAch.date}
        </div>
      ) : null}
      <div style={{ color: 'var(--cs-brass)', fontSize: textSize('0.74rem'), marginTop: '0.2rem' }}>
        Click to change title
      </div>
    </div>
  ) : (
    'Your title. Click to change.'
  );

  const pinnedAllyArt = getAllyArt(pinnedAlly?.artKey ?? 'DogGolden');

  const equippedScene = sheet.allies.find((a) => a.kind === 'scene' && a.equippedScene);
  const equippedSceneArt = equippedScene
    ? (getAllyArt(equippedScene.artKey, 'full') ?? getAllyArt(equippedScene.artKey, 'thumbnail'))
    : undefined;

  // Living scene header (Sun 13 Dec): on by default; ?skin=plain shows the old flat header.
  const sceneSkin = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('skin') !== 'plain';
  const tod = timeOfDay(now);
  const sceneKey = sceneFor(runningRest ? 'Rest' : currentMode?.mode, tod);

  const enemyRoman = headerEnemy ? rankToRoman(headerEnemy.rank) : '';
  const enemyHeaderArt = headerEnemy
    ? (getCreatureArt(
        enemyArtKey(headerEnemy),
        Math.max(0, Math.min(4, Math.round(headerEnemy.rank) - 1)),
        'full',
      ) ?? resolveEnemyArt(enemyArtKey(headerEnemy), headerEnemy.rank))
    : undefined;

  return (
    <header
      className={`cs-panel cs-hud-header ${equippedScene ? 'has-scene' : ''} ${sceneSkin ? 'cs-skin-scene' : ''}`}
      data-scene={sceneSkin ? sceneKey : undefined}
      data-mode={sceneSkin ? (runningRest ? 'Rest' : currentMode?.mode) : undefined}
      data-tod={sceneSkin ? tod : undefined}
      style={
        equippedSceneArt
          ? {
              backgroundImage: `linear-gradient(110deg, rgba(36, 26, 19, 0.94) 22%, rgba(28, 20, 15, 0.78) 65%, rgba(24, 17, 12, 0.88) 100%), url(${equippedSceneArt})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }
          : undefined
      }
    >
      {sceneSkin ? <SceneFx scene={sceneKey} /> : null}
      <div className="cs-header-top">
        {sceneSkin && <HeaderAvatar />}
        <div className="cs-identity-block">
          <div className="cs-identity-row">
            <h1 className="cs-char-name">{sheet.name}</h1>
          </div>

          {cfg.showTitle && (
            <div className="cs-identity-sub">
              <span className="cs-identity-title-label">Title:</span>
              <Tooltip content={titleTooltip}>
                <button
                  type="button"
                  className="cs-featured-title-btn"
                  onClick={onOpenAchievements}
                >
                  <span>{featuredTitle || 'Choose featured achievement'}</span>
                </button>
              </Tooltip>
            </div>
          )}
        </div>

        {sceneSkin ? (
          <div className="cs-header-slots">
            {pins.dialog({
              enemy: onSelectEnemy && headerEnemy ? { label: 'View enemy details', open: () => onSelectEnemy(headerEnemy.id) } : undefined,
              item: onOpenInventory && { label: 'Open Inventory', open: onOpenInventory },
              ally: onOpenAllies && { label: 'Open Allies', open: onOpenAllies },
            })}

            {headerEnemy ? (
              <Tooltip
                content={
                  <div>
                    <strong>
                      {headerEnemy.name} ({formatCreatureLabel(headerEnemy.creatureKey)})
                    </strong>
                    <div>
                      Rank {enemyRoman} · {headerEnemy.hp}/100 HP
                    </div>
                    {headerEnemy.desc ? (
                      <div style={{ color: 'var(--cs-ink-muted)', marginTop: '0.2rem' }}>{headerEnemy.desc}</div>
                    ) : null}
                    <div style={{ color: 'var(--cs-brass)', marginTop: '0.2rem', fontSize: textSize('0.74rem') }}>
                      Choose an enemy to pin
                    </div>
                  </div>
                }
              >
                <button
                  type="button"
                  className="cs-header-slot is-enemy"
                  aria-label={`${headerEnemy.name} (Rank ${enemyRoman})`}
                  aria-haspopup="dialog" onClick={e => pins.open('enemy', e.currentTarget)}
                >
                  <span className="cs-header-slot-art is-enemy-art">
                    <img src={enemyHeaderArt} alt={`${headerEnemy.name} portrait`} />
                  </span>
                  <span className="cs-header-slot-plate">
                    <strong className="cs-header-slot-name">
                      {enemyLabel(headerEnemy)}
                    </strong>
                    <span className="cs-header-slot-bar">
                      <span
                        className="cs-header-slot-fill"
                        style={{
                          width: `${Math.max(0, Math.min(100, headerEnemy.hp))}%`,
                          background: '#e05a50',
                        }}
                      />
                    </span>
                  </span>
                </button>
              </Tooltip>
            ) : null}

            <Tooltip
              content={
                headerItem ? (
                  <div>
                    <strong>{inventoryLabel(headerItem)}</strong>
                    <div>
                      {headerItem.kind === 'loot' ? 'Weapon · Value' : 'Armor · Need'}
                      {headerItem.alignment !== undefined ? ` · ${headerItem.alignment}%` : ''}
                    </div>
                    {headerItem.description ? (
                      <div style={{ color: 'var(--cs-ink-muted)', marginTop: '0.2rem' }}>{headerItem.description}</div>
                    ) : null}
                    <div style={{ color: 'var(--cs-brass)', marginTop: '0.2rem', fontSize: textSize('0.74rem') }}>
                      Choose an item to pin
                    </div>
                  </div>
                ) : (
                  <div>
                    <strong>Inventory</strong>
                    <div>No items yet. Click to open Inventory.</div>
                  </div>
                )
              }
            >
              <button
                type="button"
                className="cs-header-slot is-item"
                aria-label={headerItem ? `Inventory: ${inventoryLabel(headerItem)}` : 'Open Inventory'}
                aria-haspopup="dialog" onClick={e => headerItem ? pins.open('item', e.currentTarget) : onOpenInventory?.()}
              >
                {pinArt && <span className="cs-header-slot-art">
                  <img src={pinArt} alt="" />
                </span>}
                <span className="cs-header-slot-plate">
                  <strong className="cs-header-slot-name">{headerItem ? inventoryLabel(headerItem) : 'Inventory'}</strong>
                </span>
              </button>
            </Tooltip>

            <Tooltip
              content={
                pinnedAlly ? (
                  <div>
                    <strong>{pinnedAlly.name}</strong>
                    {pinnedAlly.description ? (
                      <div style={{ color: 'var(--cs-ink-muted)', marginTop: '0.2rem' }}>{pinnedAlly.description}</div>
                    ) : null}
                    <div style={{ color: 'var(--cs-brass)', marginTop: '0.2rem', fontSize: textSize('0.74rem') }}>
                      Choose an ally to pin
                    </div>
                  </div>
                ) : (
                  <div>
                    <strong>Allies</strong>
                    <div>No ally pinned yet. Click to open Allies.</div>
                  </div>
                )
              }
            >
              <button
                type="button"
                className="cs-header-slot is-ally"
                aria-label={pinnedAlly ? `Ally: ${pinnedAlly.name}` : 'Open Allies'}
                aria-haspopup="dialog" onClick={e => pins.hasAllies ? pins.open('ally', e.currentTarget) : onOpenAllies?.()}
              >
                <span className="cs-header-slot-art">
                  <img src={pinnedAllyArt} alt={pinnedAlly?.name ?? 'Allies'} />
                </span>
                <span className="cs-header-slot-plate">
                  <strong className="cs-header-slot-name">{pinnedAlly?.name ?? 'Allies'}</strong>
                </span>
              </button>
            </Tooltip>
          </div>
        ) : null}

        <div className="cs-header-right">
          {cfg.showTimer && (
            <div className="cs-big-clock-block">
              <div className="cs-datetime-line">
                <span className="cs-big-time">{timeText}</span>
                <span className="cs-datetime-sep" aria-hidden="true">·</span>
                <span className="cs-big-date">{dateText}</span>
              </div>
              {nextEvent && (
                <Tooltip content={nextEvent.location ? `${nextEvent.title} · ${nextEvent.location}` : nextEvent.title}>
                  <span className="cs-chip cs-chip-gold" tabIndex={0}>
                    {nextEvent.title}: {formatEventCountdown(nextEvent, now)}
                  </span>
                </Tooltip>
              )}
            </div>
          )}

          <div className="cs-clock-row">
            <Tooltip
              content={
                runningRest
                  ? `${REST_LABELS.rest} timer running (${restMins}m). Click for the Activity Menu.`
                  : currentActivity
                  ? `Now: ${currentActivity.title} · ${activityMinsLeft}m left. Click to switch.`
                  : currentMode
                    ? `${currentMode.source === 'manual' ? 'Set by you' : 'Auto-detected'}: ${currentMode.mode}.${workLate ? ' Outside work hours: worth wrapping up?' : ''} Wrong? Click to correct.`
                    : topPick
                    ? `What now? Try ${topPick.item.title}. Click for all picks.`
                    : 'What now? Click for the Activity Menu.'
              }
            >
              <RingIconButton
                img={modeIcon(runningRest ? 'Rest' : currentMode?.mode)}
                ariaLabel={
                  currentActivity
                    ? `Current activity: ${currentActivity.title}`
                    : currentMode
                      ? `Current mode: ${currentMode.mode}`
                      : 'What now? Open Activity Menu'
                }
                remainingFraction={currentActivity?.remainingFraction ?? (currentMode ? 1 : 0)}
                caption={
                  (runningRest ? `☾ ${REST_LABELS.rest} ${restMins}m` : undefined) ??
                  currentActivity?.title ??
                  (workLate ? 'Work · out of hours' : undefined) ??
                  (currentMode ? `${(MODE_META[currentMode.mode] ?? MODE_META.Create).glyph} ${currentMode.mode}` : undefined) ??
                  topPick?.item.title ??
                  'What now?'
                }
                state={workLate ? 'late' : currentActivity || currentMode ? 'active' : 'idle'}
                onClick={onOpenActivityMenu}
              />
            </Tooltip>
            <Tooltip content={`${checkInTimer.label}. Every ${cadenceHours}h, adjustable inside Check-in.`}>
              <RingIconButton
                img={PAINTED_ART.uiTimer}
                ariaLabel={checkInTimer.label}
                caption="Check-in"
                remainingFraction={checkInTimer.remainingFraction}
                state={checkInTimer.isDue ? 'due' : 'active'}
                isCheckIn
                onClick={onOpenCheckIn}
              />
            </Tooltip>
          </div>
        </div>
      </div>

      <div className="cs-xp-row">
        <Tooltip
          content={
            <div>
              <strong>Level {sheet.level}</strong>
              <div>
                {xpSeg.xpIntoLevel} / {xpSeg.levelSpan} XP to Level {sheet.level + 1}
              </div>
            </div>
          }
        >
          <span className="cs-header-level-text" tabIndex={0}>
            Level {sheet.level}
          </span>
        </Tooltip>
        <div className="cs-xp-wrap">
          <div className="cs-xp-meta">
            <span>
              {xpSeg.xpIntoLevel} / {xpSeg.levelSpan} XP
            </span>
            <span style={{ fontSize: textSize('0.74rem') }}>
              Earlier {xpSeg.earlier} · This Week {xpSeg.thisWeek} · Today +{xpSeg.today}
            </span>
          </div>

          <Tooltip
            className="cs-tip-full"
            content={
              <div>
                <strong>XP Progress ({xpSeg.xpIntoLevel}/{xpSeg.levelSpan})</strong>
                <div>Earlier: {xpSeg.earlier} XP ({xpSeg.pctEarlier}%)</div>
                <div>This Week: {xpSeg.thisWeek} XP ({xpSeg.pctThisWeek}%)</div>
                <div>Today: +{xpSeg.today} XP ({xpSeg.pctToday}%)</div>
              </div>
            }
          >
            <div
              className="cs-xp-bar"
              style={{ width: '100%' }}
              role="progressbar"
              tabIndex={0}
              aria-label={`Level ${sheet.level} XP progress`}
              aria-valuemin={0}
              aria-valuemax={xpSeg.levelSpan}
              aria-valuenow={xpSeg.xpIntoLevel}
              aria-valuetext={`${xpSeg.xpIntoLevel} of ${xpSeg.levelSpan} XP`}
            >
              <div className="cs-xp-seg" style={{ width: `${(xpSeg.xpIntoLevel / xpSeg.levelSpan) * 100}%` }}>
                {bubbleBurstKey > 0 && (
                  <div key={bubbleBurstKey} className="cs-xp-bubbles" aria-hidden="true">
                    {BUBBLE_OFFSETS.map((pct, i) => (
                      <span
                        key={pct}
                        className="cs-xp-bubble"
                        style={{ left: `${pct}%`, animationDelay: `${i * 75}ms` }}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Tooltip>
        </div>
      </div>

    </header>
  );
}
