import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isSteve } from '../../domain/exampleSheet';
import { isSteveDemoBoot, useSheetStore } from '../../state/useSheetStore';
import './welcomeTour.css';

/** Remembers that this visitor has seen the welcome, so it shows once per device. */
export const WELCOME_SEEN_KEY = 'cs-welcome-seen-v1';
/** Fired by "Show the welcome again" in Settings. */
export const OPEN_WELCOME_EVENT = 'cs:open-welcome';

export const PROJECT_LINKS = {
  source: 'https://github.com/sam-holmes2/character-sheet',
  site: 'https://samuelsmanuals.com',
};

interface TourStep {
  id: string;
  /** Tried in order; the first visible match is spotlighted. None visible: the card sits centred. */
  targets: string[];
  heading: string;
  body: string[];
}

/** A short look around the real sheet. Setup stays behind "Start my own sheet". */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'character',
    targets: ['.cs-hud-header', '.cs-m-header', 'header'],
    heading: 'Your character',
    body: [
      'Name, title and level sit at the top. XP comes from finishing quests and checking in.',
      'The Main Quest bar shows the one direction that matters most right now.',
    ],
  },
  {
    id: 'checkin',
    targets: ['[class*="checkin-due"]', '.cs-dock-btn:nth-child(2)', '[aria-label="Check-in"]'],
    heading: 'Check in',
    body: [
      'Rate rest, movement, food, care, clarity, energy, health and connection in a few taps. Every reading is optional.',
      'Stats turns these into trends over weeks and months.',
    ],
  },
  {
    id: 'sections',
    targets: ['.cs-section-tabs', 'nav[aria-label="Main"]'],
    heading: 'The sheet',
    body: [
      'Quests are goals and habits. Skills are abilities you are building. Enemies are patterns that get in your way. Inventory holds your values (Weapons) and needs (Armor).',
      'Each skill has a party role. Tank holds steady under pressure, DPS gets things done, Support looks after people, and Lead sets direction.',
    ],
  },
  {
    id: 'quests',
    targets: ['#cs-section-quests', 'section[aria-label="Quests"]'],
    heading: 'Quests for today',
    body: [
      'Now shows what is due, and Later shows what is coming. Tick a quest when it is done, or skip it without guilt.',
    ],
  },
  {
    id: 'dock',
    targets: ['.cs-floating-dock', 'nav[aria-label="Main"]'],
    heading: 'Chat, Check-in and Settings',
    body: [
      'Settings has export, import and backup. Your sheet is stored in this browser and never leaves it unless you export it or connect your own Google Drive.',
      'An AI helper is optional and uses your own key or a local model.',
    ],
  },
];

function readSeen(): boolean {
  try {
    return localStorage.getItem(WELCOME_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(WELCOME_SEEN_KEY, '1');
  } catch {
    /* storage unavailable: the welcome may show again next visit */
  }
}

function findTarget(selectors: readonly string[]): HTMLElement | null {
  for (const sel of selectors) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
  }
  return null;
}

type Phase = { kind: 'closed' } | { kind: 'welcome' } | { kind: 'tour'; step: number } | { kind: 'finish' };

export function WelcomeTour({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { loading, sheet, startOwnSheet, resetToStarter } = useSheetStore();
  const isDemo = isSteve(sheet);
  const [phase, setPhase] = useState<Phase>({ kind: 'closed' });
  const [rect, setRect] = useState<DOMRect | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  // First visit to the demo: show the welcome once.
  useEffect(() => {
    if (!loading && isSteveDemoBoot() && isDemo && !readSeen()) setPhase({ kind: 'welcome' });
  }, [loading, isDemo]);

  useEffect(() => {
    const open = () => setPhase({ kind: 'welcome' });
    window.addEventListener(OPEN_WELCOME_EVENT, open);
    return () => window.removeEventListener(OPEN_WELCOME_EVENT, open);
  }, []);

  const close = useCallback(() => {
    markSeen();
    setPhase({ kind: 'closed' });
  }, []);

  const step = phase.kind === 'tour' ? TOUR_STEPS[phase.step] : null;

  // Spotlight the step's target and keep it in place on scroll and resize.
  useLayoutEffect(() => {
    if (!step) {
      setRect(null);
      return;
    }
    const target = findTarget(step.targets);
    target?.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    const update = () => setRect(target ? target.getBoundingClientRect() : null);
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step]);

  useEffect(() => {
    if (phase.kind === 'closed') return;
    cardRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, close]);

  if (phase.kind === 'closed') return null;

  const startOwn = () => {
    markSeen();
    startOwnSheet();
    setPhase({ kind: 'closed' });
  };

  const next = () => {
    if (phase.kind !== 'tour') return;
    setPhase(phase.step + 1 < TOUR_STEPS.length ? { kind: 'tour', step: phase.step + 1 } : { kind: 'finish' });
  };
  const back = () => {
    if (phase.kind !== 'tour') return;
    setPhase(phase.step > 0 ? { kind: 'tour', step: phase.step - 1 } : { kind: 'welcome' });
  };

  const pad = 8;
  const spot = rect
    ? {
        top: Math.max(rect.top - pad, 4),
        left: Math.max(rect.left - pad, 4),
        width: Math.min(rect.width + pad * 2, window.innerWidth - 8),
        height: Math.min(rect.height + pad * 2, window.innerHeight - 8),
      }
    : null;
  // Card below the target when there is room, otherwise above; centred when nothing is spotlighted.
  let cardStyle: React.CSSProperties | undefined;
  if (spot && window.innerWidth <= 640) {
    // Phones: dock the card to whichever edge is further from the spotlight.
    cardStyle = spot.top + spot.height / 2 > window.innerHeight / 2 ? { top: 12, bottom: 'auto' } : { bottom: 12 };
  } else if (spot) {
    const below = spot.top + spot.height + 12;
    const left = Math.min(Math.max(spot.left, 12), window.innerWidth - 412);
    if (below + 280 < window.innerHeight) cardStyle = { top: below, left };
    else if (spot.top - 292 > 0) cardStyle = { bottom: window.innerHeight - spot.top + 12, left };
    // A tall target leaves no room above or below: the card sits in the bottom-right corner over it.
    else cardStyle = { bottom: 16, right: 16 };
  }

  const headingId = 'cs-welcome-heading';

  return (
    <div className="cs-welcome-layer" role="presentation">
      {spot ? (
        <div className="cs-welcome-spot" style={spot} aria-hidden="true" />
      ) : (
        <div className="cs-welcome-scrim" aria-hidden="true" onClick={close} />
      )}
      <div
        ref={cardRef}
        className={`cs-welcome-card${spot ? '' : ' is-centred'}`}
        style={cardStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
      >
        {phase.kind === 'welcome' ? (
          <>
            {isDemo ? <p className="cs-welcome-kicker">Example sheet · Steve is fictional</p> : null}
            <h2 id={headingId} className="cs-welcome-heading">
              Welcome to Character Sheet
            </h2>
            <p>
              Your life as a role-playing game. Goals become quests, habits that trip you up become enemies, and what
              you get better at becomes skills.
            </p>
            {isDemo ? (
              <p className="cs-muted">
                Behind this is Steve's example sheet.{' '}
                <button type="button" className="cs-welcome-inline" onClick={() => { resetToStarter(); close(); }}>
                  Reset Steve
                </button>
              </p>
            ) : null}
            <div className="cs-welcome-choices">
              {isDemo ? (
                <button type="button" className="cs-btn cs-btn-gold" data-autofocus onClick={startOwn}>
                  Start my own sheet
                </button>
              ) : null}
              <button type="button" className={isDemo ? 'cs-btn' : 'cs-btn cs-btn-gold'} data-autofocus={isDemo ? undefined : true} onClick={() => setPhase({ kind: 'tour', step: 0 })}>
                Show me around
              </button>
              {isDemo ? (
                <>
                  <button type="button" className="cs-btn" onClick={close}>
                    Explore Steve's sheet
                  </button>
                </>
              ) : (
                <button type="button" className="cs-btn" onClick={close}>
                  Close
                </button>
              )}
            </div>
            <p className="cs-welcome-links">
              Free and open source.{' '}
              <a href={PROJECT_LINKS.source} target="_blank" rel="noopener noreferrer">
                Source on GitHub
              </a>{' '}
              ·{' '}
              <a href={PROJECT_LINKS.site} target="_blank" rel="noopener noreferrer">
                samuelsmanuals.com
              </a>
            </p>
          </>
        ) : null}

        {step && phase.kind === 'tour' ? (
          <>
            <p className="cs-welcome-kicker" aria-live="polite">
              Step {phase.step + 1} of {TOUR_STEPS.length}
            </p>
            <h2 id={headingId} className="cs-welcome-heading">
              {step.heading}
            </h2>
            {step.body.map((para) => (
              <p key={para}>{para}</p>
            ))}
            <div className="cs-welcome-nav">
              <button type="button" className="cs-btn" onClick={back}>
                Back
              </button>
              <button type="button" className="cs-btn cs-welcome-skip" onClick={close}>
                Skip tour
              </button>
              <button type="button" className="cs-btn cs-btn-gold" data-autofocus onClick={next}>
                {phase.step + 1 < TOUR_STEPS.length ? 'Next' : 'Finish'}
              </button>
            </div>
          </>
        ) : null}

        {phase.kind === 'finish' ? (
          <>
            <h2 id={headingId} className="cs-welcome-heading">
              Make it yours
            </h2>
            <p>
              {isDemo
                ? "Start a blank sheet of your own, or keep exploring Steve's. Settings can show this welcome again."
                : 'Settings can show this welcome again, and has export and backup.'}
            </p>
            <div className="cs-welcome-choices">
              {isDemo ? (
                <button type="button" className="cs-btn cs-btn-gold" data-autofocus onClick={startOwn}>
                  Start my own sheet
                </button>
              ) : null}
              <button type="button" className="cs-btn" data-autofocus={isDemo ? undefined : true} onClick={close}>
                {isDemo ? "Keep exploring Steve's sheet" : 'Back to my sheet'}
              </button>
              <button
                type="button"
                className="cs-btn"
                onClick={() => {
                  close();
                  onOpenSettings();
                }}
              >
                Backup and AI options
              </button>
            </div>
          </>
        ) : null}

      </div>
    </div>
  );
}
