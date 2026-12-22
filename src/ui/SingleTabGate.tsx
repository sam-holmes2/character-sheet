import { useEffect, useRef, useState, type ReactNode } from 'react';

import { IndexedDbStorageAdapter } from '../adapters/storage';
import { getClassArt } from '../assets/artManifest';
import { getBeltProgress } from '../domain/belts';
import type { SheetV2 } from '../domain/types';
import { useSensitiveHidden } from './sensitiveMode';
import { useCapabilities } from './capabilities';
import { CardSlot } from './workbench/CardSlot';

// Compass (was Cards, still ?cards=1) uses its own bridge. This page never queues for the Sheet lock,
// so closing the editor cannot interrupt an answer in progress.
const cardsOnly = import.meta.env.DEV && new URLSearchParams(location.search).get('cards') === '1';

// Read just the saved view. A second SheetProvider would run sync and pending edits.
function SheetBackdrop() {
  const [hidden] = useSensitiveHidden();
  const [sheet, setSheet] = useState<SheetV2 | null>(null);
  useEffect(() => {
    if (hidden) {
      // Rows may become sensitive in the editor before the next read finishes.
      setSheet(null);
      return;
    }
    let active = true;
    const refresh = () => {
      void new IndexedDbStorageAdapter().loadSheet().then(value => {
        if (active) setSheet(value);
      }).catch(() => { if (active) setSheet(null); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [hidden]);
  const saved = hidden ? null : sheet;
  const skills = saved?.skills?.filter(skill => !('sensitive' in skill && skill.sensitive)) ?? [];
  const hero = skills.find(skill => skill.id === saved?.headerConfig?.avatarSkillId) ?? skills.find(skill => skill.pinned) ?? skills[0];
  const art = hero && getClassArt(hero.classArtKey, getBeltProgress(hero.mastery).belt.index);
  return (
    <main className="cs-app cs-sheet-backdrop" aria-hidden="true" inert>
      <header className="cs-sheet-scenery">
        {art && <img src={art} alt="" />}
        <div><h1>{saved?.name || 'Character Sheet'}</h1>{saved && <span>Level {saved.level}</span>}</div>
      </header>
      <div className="cs-sheet-nav"><strong>Sheet</strong><span>Quests</span><span>Skills</span><span>Enemies</span><span>Inventory</span></div>
      <section className="cs-panel">
        <h2>Quests</h2>
        {saved?.quests?.filter(q => !('sensitive' in q && q.sensitive) && q.kind !== 'main').slice(0, 5).map(q => <p key={q.id}>{q.title}</p>)}
      </section>
      <section className="cs-panel">
        <h2>Skills</h2>
        {skills.slice(0, 8).map(skill => (
          <p key={skill.id}><img src={getClassArt(skill.classArtKey, getBeltProgress(skill.mastery).belt.index)} alt="" />{skill.name}</p>
        ))}
      </section>
    </main>
  );
}

function CompanionCards() {
  const caps = useCapabilities();
  return caps.cards ? <><SheetBackdrop /><CardSlot standalone /></> : <p role="status">Compass is unavailable here. <a href="/">Open Sheet</a></p>;
}

function CardsLink() {
  const caps = useCapabilities();
  return caps.cards ? <a className="cs-btn cs-btn-gold" href="?cards=1">Open Compass here</a> : null;
}

// Tabs share an operation counter. Only the lock holder may mount the store.
// Opening a link never steals ownership. An explicit transfer preempts the
// existing request, whose rejection returns the displaced editor to the queue.
export function SingleTabGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'editing' | 'waiting' | 'error'>('checking');
  const transfer = useRef<() => void>(() => {});
  useEffect(() => {
    if (cardsOnly) return;
    if (!navigator.locks) {
      setState('editing'); // Preserve compatibility with browsers without Web Locks.
      return;
    }
    let disposed = false;
    let pending: AbortController | undefined;
    let release: (() => void) | undefined;
    const request = (take = false) => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const options = take ? { steal: true } : { signal: controller.signal };
      void navigator.locks.request('cs-sheet', options, async () => {
        if (disposed || pending !== controller) return;
        setState('editing');
        await new Promise<void>(resolve => { release = resolve; });
      }).catch((error: unknown) => {
        if (disposed || pending !== controller) return;
        if (error instanceof DOMException && error.name === 'AbortError') {
          release?.();
          setState('waiting');
          request();
        } else {
          setState('error');
        }
      });
    };
    transfer.current = () => { setState('checking'); request(true); };
    request();
    const timer = window.setTimeout(() => setState(s => s === 'checking' ? 'waiting' : s), 250);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      pending?.abort();
      release?.();
    };
  }, []);
  if (cardsOnly) return <CompanionCards />;
  if (state === 'editing') return <>{children}</>;
  if (state === 'checking') return null;
  return (
    <main className="cs-other-tab" style={{ display: 'grid', placeContent: 'center', justifyItems: 'center', gap: '1rem', minHeight: '100vh' }}>
      {state === 'waiting' ? <>
        <p>Your Sheet is open in another tab. Editing will move here when it closes.</p>
        {import.meta.env.DEV && <CardsLink />}
        <button type="button" className="cs-btn" onClick={() => transfer.current()}>Move editing here</button>
      </> : <>
        <p>Could not check which tab is editing your Sheet.</p>
        <button type="button" className="cs-btn" onClick={() => window.location.reload()}>Retry</button>
      </>}
    </main>
  );
}
