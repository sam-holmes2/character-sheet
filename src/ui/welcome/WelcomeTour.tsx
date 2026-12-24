import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isSteve } from '../../domain/exampleSheet';
import { isSteveDemoBoot, useSheetStore } from '../../state/useSheetStore';
import { KEY_IDEAS } from '../../domain/keyIdeas';
import { EMBLEMS } from '../../assets/artManifest';
import { isNativeApp } from '../../platform';
import { useIsPhone } from '../mobile/useIsPhone';
import { Explain } from './Explain';
import { ideaArt } from './ideaArt';
import { beginQuickstartChat, OPEN_SETTINGS_EVENT } from './Quickstart';
import { showPhoneTab } from './phoneTab';
import './welcomeTour.css';

/** Remembers that this visitor has seen the welcome, so it shows once per device. */
export const WELCOME_SEEN_KEY = 'cs-welcome-seen-v1';
/** Fired by "Show the welcome again" in Settings. */
export const OPEN_WELCOME_EVENT = 'cs:open-welcome';

export const PROJECT_LINKS = {
  source: 'https://github.com/sam-holmes2/character-sheet',
  site: 'https://samuelsmanuals.com',
};

/** Fired by any Help button. Help holds the tour, the words and what is kept where. */
export const OPEN_HELP_EVENT = 'cs:open-help';

interface TourStep {
  id: string;
  /** Tried in order; the first visible match is spotlighted. None visible: the card sits centred. */
  targets: string[];
  heading: string;
  body: string;
  /** On a phone, the tab this step is about. The rest are on the Sheet. */
  phoneTab?: 'quests';
  /** Stays put at the bottom of a phone's screen, so scrolling to it would only move the page behind. */
  pinned?: boolean;
  /** About something the web does not have. */
  phoneOnly?: boolean;
}

/** A short look round the real sheet, one control at a time, in the Sheet's own voice. */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'character',
    targets: ['.cs-hud-header', '.cs-m-header', '.csf-hero', 'header'],
    heading: 'This is you',
    body: 'Finish Quests and check in to earn XP and level up.',
  },
  {
    id: 'quests',
    phoneTab: 'quests',
    targets: ['.csm-quest:not(:has(.csm-start))', '.csm-quest', '#cs-section-quests .cs-quest-row', '#cs-section-quests', '.csm-bar [data-tab="quests"]'],
    heading: 'Start with a Quest',
    body: 'Goals and habits live here. Tick one when it’s done. Skipping one is fine.',
  },
  {
    id: 'skills',
    targets: ['[data-tile="skills"]', '.cs-section-tabs [data-tab="skills"]'],
    heading: 'Skills',
    body: 'Strengths you want to grow. One of them is your portrait.',
  },
  {
    id: 'enemies',
    targets: ['[data-tile="enemies"]', '.cs-section-tabs [data-tab="enemies"]'],
    heading: 'Enemies',
    body: 'What gets in your way. Your Skills help you beat them.',
  },
  {
    id: 'allies',
    targets: ['[data-tile="allies"]', '.cs-section-tabs [data-tab="allies"]'],
    heading: 'Allies',
    body: 'Who’s on your side: people, pets, even heroes from books.',
  },
  {
    id: 'gear',
    targets: ['[data-tile="weapons"]', '.cs-section-tabs [data-tab="inventory"]'],
    heading: 'Your gear',
    body: 'Weapons are the values you fight with. Armor is the needs that keep you going.',
  },
  {
    id: 'story',
    targets: ['[data-tile="story"]', '.cs-section-tabs [data-tab="story"]'],
    heading: 'Your story',
    body: 'Keep the moments that matter. Your wins go in Achievements.',
  },
  {
    id: 'checkin',
    pinned: true,
    targets: ['.cs-ring-icon.is-checkin', '.csf-checkin', '.csm-checkin', '[aria-label="Check-in"]'],
    heading: 'Check in',
    body: 'Tap here and move the sliders to say how you are. Skip any you like.',
  },
  {
    id: 'compass',
    pinned: true,
    phoneOnly: true,
    targets: ['.csm-bar [data-tab="compass"]'],
    heading: 'Compass',
    body: 'Short questions to suit your mood. Your answers fill me in, and you can undo them.',
  },
  {
    id: 'chat',
    pinned: true,
    targets: ['.csm-bar [data-tab="chat"]', '.cs-floating-dock'],
    heading: 'Talk to me',
    body: 'Think out loud, or ask me to change things. Chat needs an AI key. Everything else works without one.',
  },
];

/** What is saved, where, and what leaves. Keep it in step with docs/privacy.md. */
const KEPT: readonly string[] = [
  `Your sheet, our chats and my notes about you are saved ${isNativeApp() ? 'on this phone' : 'in this browser'}.`,
  'When we chat, or I write questions or messages for you, Google’s AI gets what you type, most of your sheet and some of my notes.',
  'Quests, Skills and Enemies you mark sensitive stay out of our chats, unless you type about them.',
  ...(isNativeApp() ? [] : ['If you turn on Google Drive sync, your whole sheet goes to your own Drive.']),
  'Read, change or delete my notes in Settings, under Personality.',
];

function WhatIKeep() {
  return <ul className="cs-welcome-kept">{KEPT.map((line) => <li key={line}>{line}</li>)}</ul>;
}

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

function IdeaList() {
  return (
    <ul className="cs-welcome-ideas">
      {KEY_IDEAS.map(({ id, label, line }) => (
        <li key={id} data-idea={id}>
          <img src={ideaArt(id)} alt="" />
          <span><strong>{label}</strong> {line}</span>
        </li>
      ))}
    </ul>
  );
}

type Phase = { kind: 'closed' } | { kind: 'help'; from: 'welcome' | 'sheet' } | { kind: 'welcome' } | { kind: 'tour'; step: number } | { kind: 'finish' };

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
    const openHelp = () => setPhase({ kind: 'help', from: 'sheet' });
    window.addEventListener(OPEN_WELCOME_EVENT, open);
    window.addEventListener(OPEN_HELP_EVENT, openHelp);
    return () => {
      window.removeEventListener(OPEN_WELCOME_EVENT, open);
      window.removeEventListener(OPEN_HELP_EVENT, openHelp);
    };
  }, []);

  const close = useCallback(() => {
    markSeen();
    setPhase({ kind: 'closed' });
  }, []);

  useEffect(() => {
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
  }, [onOpenSettings]);

  const phone = useIsPhone();
  const steps = TOUR_STEPS.filter((s) => phone || !s.phoneOnly);
  // Widening the window drops the phone's extra step, so the count can shrink mid-tour.
  const at = phase.kind === 'tour' ? Math.min(phase.step, steps.length - 1) : 0;
  const step = phase.kind === 'tour' ? steps[at] : null;

  const touring = phase.kind === 'tour';
  // Room to scroll the last things on a phone's page clear of the card.
  useLayoutEffect(() => {
    if (!touring || window.innerWidth > 640) return;
    document.body.style.paddingBottom = '60vh';
    return () => {
      document.body.style.paddingBottom = '';
      showPhoneTab('sheet');
    };
  }, [touring]);

  // Spotlight the step's target and keep it in place on scroll and resize.
  useLayoutEffect(() => {
    if (!step) {
      setRect(null);
      return;
    }
    let target: HTMLElement | null = null;
    let frame = 0;
    const giveUpAt = performance.now() + 3000;
    const update = () => setRect(target ? target.getBoundingClientRect() : null);
    const aim = () => {
      target = findTarget(step.targets);
      // On a slow phone the page can still be drawing, so keep looking for a moment.
      if (!target && performance.now() < giveUpAt) frame = requestAnimationFrame(aim);
      const small = window.innerWidth <= 640;
      if (small) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      // On a phone the card takes the bottom third, so the page moves only when the target would be under it.
      if (target && (!small || (!step.pinned && target.getBoundingClientRect().bottom > window.innerHeight * 0.6))) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
      }
      update();
    };
    // A step about another phone tab opens it first, and looks for its target once that tab has drawn.
    const moved = showPhoneTab(step.phoneTab ?? 'sheet');
    if (moved) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(aim); });
    else aim();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(frame);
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
    // The first steps sit at the top; the tour may have left the page further down.
    requestAnimationFrame(() => window.scrollTo(0, 0));
  };
  /** The new blank sheet waits underneath, so closing the chat lands on the quick picks. */
  const beginQuickstart = () => {
    startOwn();
    // Leaving Steve puts up a new screen (App.tsx), and a chat opened on the old one would go with it.
    setTimeout(beginQuickstartChat);
  };
  const tour = () => setPhase({ kind: 'tour', step: 0 });

  const next = () => {
    if (phase.kind !== 'tour') return;
    setPhase(at + 1 < steps.length ? { kind: 'tour', step: at + 1 } : { kind: 'finish' });
  };
  const back = () => {
    if (phase.kind !== 'tour') return;
    setPhase(at > 0 ? { kind: 'tour', step: at - 1 } : { kind: 'welcome' });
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

  // Full screen: the Sheet itself says hello.
  if (phase.kind === 'welcome') {
    return (
      <div ref={cardRef} className="cs-welcome-layer cs-welcome-hello" role="dialog" aria-modal="true" aria-label="Welcome to Character Sheet">
        <header>
          <span>Character Sheet</span>
          <button type="button" onClick={() => setPhase({ kind: 'help', from: 'welcome' })}>Help</button>
        </header>
        <div className="cs-welcome-stage">
          <img className="cs-welcome-scroll" src={EMBLEMS.scrollLogo} alt="" />
          <div className="cs-welcome-speech">
            <p className="cs-welcome-kicker">Welcome, adventurer</p>
            <h2>{isDemo ? 'I’m your blank Sheet.' : 'I’m your Sheet.'}</h2>
            <p>I’m here to be your guide, your coach, whatever your adventure needs.</p>
            <p>
              Tell me what you’d love to do. I’ll turn it into a <Explain idea="quests">Quest</Explain>, help you
              build <Explain idea="skills">Skills</Explain> and spot the <Explain idea="enemies">Enemies</Explain> in your way.
            </p>
            <button type="button" className="cs-btn cs-btn-gold" data-autofocus onClick={isDemo ? beginQuickstart : tour}>
              {isDemo ? 'Begin Quickstart' : 'Take a tour'}
            </button>
            <div className="cs-welcome-ways">
              {isDemo ? (
                <>
                  <button type="button" onClick={startOwn}>Quick picks</button>
                  <button type="button" onClick={tour}>Take a tour</button>
                  <button type="button" onClick={close}>See Steve’s example</button>
                </>
              ) : <button type="button" onClick={close}>Back to my sheet</button>}
            </div>
            {isDemo ? <p className="cs-welcome-small">Quick picks work without an AI key.</p> : null}
          </div>
        </div>
      </div>
    );
  }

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
        {step && phase.kind === 'tour' ? (
          <>
            <p className="cs-welcome-kicker" aria-live="polite">
              <img src={EMBLEMS.scrollLogo} alt="" />
              Step {at + 1} of {steps.length}
            </p>
            <h2 id={headingId} className="cs-welcome-heading">
              {step.heading}
            </h2>
            <p>{step.body}</p>
            <div className="cs-welcome-nav">
              <button type="button" className="cs-btn" onClick={back}>
                Back
              </button>
              <button type="button" className="cs-btn cs-welcome-skip" onClick={close}>
                Skip tour
              </button>
              <button type="button" className="cs-btn cs-btn-gold" data-autofocus onClick={next}>
                {at + 1 < steps.length ? 'Next' : 'Finish'}
              </button>
            </div>
          </>
        ) : null}

        {phase.kind === 'help' ? (
          <>
            <h2 id={headingId} className="cs-welcome-heading">Help</h2>
            <button type="button" className="cs-btn cs-btn-gold cs-welcome-done" data-autofocus onClick={tour}>Take a tour</button>
            <h3>What the words mean</h3>
            <IdeaList />
            <h3>What I keep, and where</h3>
            <WhatIKeep />
            {isDemo ? (
              <button type="button" className="cs-btn cs-welcome-done" onClick={() => { resetToStarter(); close(); }}>Reset Steve</button>
            ) : null}
            <p className="cs-welcome-links">
              Free and open source.{' '}
              <a href={PROJECT_LINKS.source} target="_blank" rel="noopener noreferrer">Source on GitHub</a>{' '}
              ·{' '}
              <a href={PROJECT_LINKS.site} target="_blank" rel="noopener noreferrer">samuelsmanuals.com</a>
            </p>
            <button type="button" className="cs-btn cs-welcome-done" onClick={() => (phase.from === 'welcome' ? setPhase({ kind: 'welcome' }) : close())}>
              {phase.from === 'welcome' ? 'Back' : 'Close'}
            </button>
          </>
        ) : null}

        {phase.kind === 'finish' ? (
          <>
            <h2 id={headingId} className="cs-welcome-heading">What I keep, and where</h2>
            <WhatIKeep />
            <div className="cs-welcome-choices">
              {isDemo ? (
                <>
                  <button type="button" className="cs-btn cs-btn-gold" data-autofocus onClick={beginQuickstart}>Begin Quickstart</button>
                  <button type="button" className="cs-btn" onClick={startOwn}>Quick picks</button>
                </>
              ) : null}
              <button type="button" className={isDemo ? 'cs-btn' : 'cs-btn cs-btn-gold'} data-autofocus={isDemo ? undefined : true} onClick={close}>
                {isDemo ? 'See Steve’s example' : 'Back to my sheet'}
              </button>
            </div>
          </>
        ) : null}

      </div>
    </div>
  );
}
