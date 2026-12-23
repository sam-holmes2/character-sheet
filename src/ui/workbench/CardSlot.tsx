import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { filterQuestions, type QuestionFilters, type CardTarget, CARD_CATEGORIES, type CardCategory, type CardImage, type CardQueue, groupComparisonPairs, OTHER, type CardAction, type CsCard, URGENT_REASONS } from '../../domain/cardBridge';
import type { JournalCard } from '../../domain/journalModes';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { useEscapeClose } from '../components/useEscapeClose';
import { useSensitiveHidden } from '../sensitiveMode';
import { useCapabilities } from '../capabilities';
import { CardSteps } from './CardSteps';
import { CardFeedback } from './CardFeedback';
import { CardImageViewer } from './CardImageViewer';
import { feedbackDraft, sendFeedback, writeFeedback, QuestionConflict } from '../../domain/cardFeedback';
import './cardList.css';
import './cardActions.css';

// CS-201: the card server pushes cs:cards the moment cards.json changes; this poll is only a backstop.
const POLL_MS = 60_000;
const DRAFT_KEY = 'cs-card-note-drafts';
const COLLAPSED_KEY = 'cs-cards-collapsed';
const CATEGORY_KEY = 'cs-cards-category';
const PASSED_KEY = 'cs-cards-passed';

/** Cards moved past with Next this session: they stay in the queue and come round again. */
function readPassed(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(PASSED_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

function changedFields(before: CsCard | undefined, after: CsCard) {
  if (!before || before.id !== after.id || before.questionVersion === after.questionVersion) return '';
  const fields = (['title', 'context', 'options', 'recommendation', 'steps', 'images'] as const)
    .filter(field => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
  return fields.length ? 'Changed ' + fields.join(', ') + '.' : '';
}

type Notes = Record<string, string | { text: string; questionVersion?: string }>;

function readDrafts(): Notes {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Notes;
  } catch {
    return {};
  }
}

function writeDraft(id: string, text: string, questionVersion?: string) {
  const drafts = readDrafts();
  if (text) drafts[id] = { text, questionVersion };
  else delete drafts[id];
  localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts));
}

type LinkedItem = { id: string; sensitive?: boolean };
interface CardSlotProps {
  sheet?: { skills: LinkedItem[]; enemies: LinkedItem[]; quests: LinkedItem[] };
  onRelated?: (target: CardTarget) => void;
  standalone?: boolean;
  /** CS-52: opens the private Journal chat with this card as its header. */
  onDiscuss?: (card: JournalCard) => void;
}

function ComparisonTile({ img, asListItem, onOpen }: { img: CardImage; asListItem: boolean; onOpen: (src: string, opener: HTMLElement) => void }) {
  return (
    <figure className="cs-card-image-tile" role={asListItem ? 'listitem' : undefined}>
      <button type="button" className="cs-card-image-stage" aria-label={`Open ${img.label ?? 'image'} full screen`}
        onClick={(e) => onOpen(img.src, e.currentTarget)}>
        <img src={img.src} alt={img.label ?? 'Comparison option'} loading="lazy" />
        <span className="cs-card-image-open" aria-hidden="true">Full screen</span>
      </button>
      {img.label || img.caption ? (
        <figcaption className="cs-card-image-meta">
          {img.label ? <strong>{img.label}</strong> : null}
          {img.caption ? <span>{img.caption}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** Keep the supplied wording. Only group plain-text bullets and short labels. */
function CardContext({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  // Older cards sometimes have the reason on the end of a paragraph.
  const lines = text.split(/\r?\n|(?<=[.!?]) +(?=Why now: )/);
  const bullet = /^\s*[-*•]\s+/;
  for (let i = 0; i < lines.length;) {
    const start = i;
    if (bullet.test(lines[i])) {
      const items = [];
      while (i < lines.length && bullet.test(lines[i])) {
        items.push(<li key={i}>{lines[i].replace(bullet, '')}</li>);
        i++;
      }
      blocks.push(<ul key={start}>{items}</ul>);
    } else {
      const line = lines[i++].trim();
      if (!line) continue;
      const label = line.match(/^[A-Za-z][A-Za-z -]{1,26}:(?=\s|$)/)?.[0];
      blocks.push(<p key={start}>{label ? <><strong>{label}</strong>{line.slice(label.length)}</> : line}</p>);
    }
  }
  return <div className="cs-card-slot-why">{blocks}</div>;
}

/**
 * Compass (CS-48, was Cards): the Sheet shows only a launcher, which opens one complete question over the
 * Sheet with no preview step. Every action goes back through cards.py; storage keys and ?cards=1 keep their old names.
 */
export function CardSlot({ onDiscuss, sheet, onRelated, standalone = false }: CardSlotProps) {
  const caps = useCapabilities();
  /** All navigates the same full decision one card at a time. */
  const [allCards, setAllCards] = useState<CsCard[]>([]);
  const [snoozed, setSnoozed] = useState<CsCard[]>([]);
  const [showAll, setShowAll] = useState(standalone);
  const [showSnoozed, setShowSnoozed] = useState(false);
  // Refresh the content and rank without replacing the question under the user's cursor.
  const [readingId, setReadingId] = useState<string>();
  const [listIndex, setListIndex] = useState(0);
  const [queue, setQueue] = useState<Pick<CardQueue, 'total' | 'counts' | 'categories'>>({ total: 0, counts: {} });
  const [drafts, setDrafts] = useState(readDrafts);
  const [collapsed, setCollapsed] = useState(() => !standalone && localStorage.getItem(COLLAPSED_KEY) === '1');
  const [modal, setExpanded] = useState(false);
  const expanded = standalone || modal;
  const setCollapsedSaved = (v: boolean) => {
    setCollapsed(v);
    if (v) setExpanded(false);
    localStorage.setItem(COLLAPSED_KEY, v ? '1' : '0');
  };
  const [category, setCategory] = useState<CardCategory | ''>(() => standalone ? '' : (localStorage.getItem(CATEGORY_KEY) as CardCategory | null) ?? '');
  const activeTopic = useRef(category);
  const requestId = useRef(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [changingTopic, setChangingTopic] = useState(standalone);
  const pickCategory = (c: CardCategory | '') => {
    if (c === category) return;
    activeTopic.current = c;
    requestId.current++;
    setChangingTopic(true);
    setError('');
    setCategory(c);
    if (!standalone) localStorage.setItem(CATEGORY_KEY, c);
  };
  const [busy, setBusy] = useState(false);
  const [passed, setPassed] = useState<string[]>(readPassed);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const editing = useRef(false);
  const editingFeedback = useRef(false);
  const failedDraft = useRef<string | null>(null);
  const saving = useRef(false);
  const visibleId = useRef<string | undefined>(undefined);
  const [feedbackVersion, setFeedbackVersion] = useState(0);
  const [receipt, setReceipt] = useState('');
  const [sensitiveHidden] = useSensitiveHidden();
  const [viewing, setViewing] = useState<string | null>(null);
  const imageOpener = useRef<HTMLElement | null>(null);
  const openImage = (src: string, opener: HTMLElement) => {
    imageOpener.current = opener;
    setViewing(src);
  };
  // 22 Dec 2026: picture cards open big by default, question and options beside; Back keeps that card small.
  const keptSmall = useRef(new Set<string>());
  const closeImage = () => {
    if (visibleId.current) keptSmall.current.add(visibleId.current);
    setViewing(null);
    requestAnimationFrame(() => imageOpener.current?.focus());
  };

  const load = useCallback(async (force = false) => {
    if (!import.meta.env.DEV || !caps.cards) return;
    // A save or poll may finish after another topic opens or typing begins.
    if (activeTopic.current !== category || (!force && (editing.current || editingFeedback.current || saving.current))) return;
    const id = ++requestId.current;
    const stale = () => id !== requestId.current || (!force && (editing.current || editingFeedback.current || saving.current));
    try {
      const q = category ? `?category=${encodeURIComponent(category)}` : '';
      const response = await fetch(`/__cards${q}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Compass unavailable');
      const body = await response.json() as {
        available?: boolean;
        cards?: CsCard[];
        total?: number;
        counts?: CardQueue['counts'];
        categories?: unknown[];
        snoozed?: CsCard[];
      };
      if (stale()) return;
      if (body.available === false || !Array.isArray(body.cards)) throw new Error('Compass unavailable');
      setLoadFailed(false);
      // Private is sensitive: either mark hides the card while Hiding sensitive.
      const list = (body.cards ?? []).map((c) => (c as { private?: boolean }).private === true ? { ...c, sensitive: true } : c);
      const seen = readPassed();
      // Next cycles: once every card has been passed, start the round again.
      if (list.length && list.every((c) => seen.includes(c.id))) {
        sessionStorage.setItem(PASSED_KEY, '[]');
        setPassed([]);
      }
      setReadingId(!force && reader.current?.open ? visibleId.current : undefined);
      setAllCards(list);
      setSnoozed((body.snoozed ?? []).map((c) => (c as { private?: boolean }).private === true ? { ...c, sensitive: true } : c));
      if (!body.snoozed?.length) setShowSnoozed(false);
      setQueue({ total: body.total ?? 0, counts: body.counts ?? {}, ...(Array.isArray(body.categories) ? { categories: body.categories.filter((c: unknown): c is string => typeof c === "string") } : {}) });
      if (!list.length && !category && !body.snoozed?.length) setExpanded(false);
    } catch {
      if (stale()) return;
      // An unavailable queue cannot confirm either the choices or an empty state.
      setLoadFailed(true);
      setAllCards([]);
      setSnoozed([]);
      setQueue({ total: 0, counts: {} });
    } finally {
      if (id === requestId.current) setChangingTopic(false);
    }
  }, [caps.cards, category, passed]);

  useEffect(() => {
    if (!caps.cards) {
      setAllCards([]);
      return;
    }
    void load();
    const id = setInterval(() => void load(), POLL_MS);
    const refresh = () => void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    import.meta.hot?.on('cs:cards', refresh);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    return () => {
      requestId.current++;
      clearInterval(id);
      import.meta.hot?.off('cs:cards', refresh);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
    };
  }, [caps.cards, load]);

  const [selection, setSelection] = useState<QuestionFilters>({});
  const snoozedOnly = !allCards.length && snoozed.length > 0;
  const snoozedView = showAll && (showSnoozed || snoozedOnly);
  const pool = snoozedView ? snoozed : allCards;
  // Derive every label from visible questions. Never save private subject names to storage.
  const choices = filterQuestions(pool, sensitiveHidden, selection);
  const { topics, subjects, elements, shown, hidden: hiddenCount } = choices;
  const refined = Boolean(selection.topic || selection.subject || selection.element);
  // Keep the existing reader position on a privacy change. The visible index
  // is clamped below, so hiding the last question shows its nearest neighbour.
  useEffect(() => { setSelection({}); }, [sensitiveHidden, snoozedView]);
  const refine = (next: QuestionFilters) => {
    if (saving.current) return;
    editing.current = editingFeedback.current = false;
    setError('');
    setListIndex(0);
    setReadingId(undefined);
    setSelection(next);
  };

  const filters = (
    <div className="cs-card-filters" role="group" aria-label="Compass topics">
      {(['', ...(queue.categories ?? CARD_CATEGORIES)])
        // Empty topics are noise; the chosen one stays so the user can step back out of it.
        .filter((c) => c === '' || c === 'Urgent' || c === category || (queue.counts[c] ?? 0) > 0)
        .map((c) => {
          const n = c ? (queue.counts[c] ?? 0) : queue.total;
          // All browses the queue one card at a time.
          const on = c ? category === c : showAll;
          const choose = () => {
            if (saving.current) return;
            editingFeedback.current = false;
            editing.current = false;
            setReadingId(undefined);
            setListIndex(0);
            setShowSnoozed(false);
            setSelection({});
            setShowAll(!c);
            // The launcher's topics open Compass directly, like the launcher itself.
            if (!standalone) setExpanded(true);
            pickCategory(c);
          };
          return (
            <button key={c || 'all'} type="button" className={[on ? 'is-on' : '', c === 'Urgent' && n > 0 ? 'is-urgent' : ''].filter(Boolean).join(' ')} aria-busy={on && changingTopic} aria-pressed={on && !changingTopic} title={c ? undefined : 'Browse every waiting question'} onClick={choose}>
              {c || 'All'}
              <span className="cs-card-filter-count">{n}</span>
            </button>
          );
        })}
    </div>
  );

  // CS-48: choose among visible questions before any action, so a hidden one never owns Discuss, Next or a draft.
  const visible = shown;
  const hiddenWaiting = hiddenCount;
  // CS-326: once every visible card is passed, Next takes the longest-passed one, so a hidden card never stalls the round.
  const passedAt = (c: CsCard) => passed.indexOf(c.id);
  const topCard = visible.find((c) => passedAt(c) < 0) ?? visible.reduce<CsCard | null>((a, c) => (!a || passedAt(c) < passedAt(a) ? c : a), null);
  // CS-236: with nothing open, All shows the snoozed questions directly; nothing restores until Bring back.
  // Resolve against the newly filtered queue so removed or private questions cannot linger.
  const rank = expanded && readingId ? shown.findIndex(c => c.id === readingId) : -1;
  const currentIndex = rank >= 0 ? rank : Math.min(listIndex, Math.max(0, shown.length - 1));
  const current = shown[currentIndex];
  const card = showAll || rank >= 0 ? current : topCard;
  const saved = card && drafts[card.id];
  const note = typeof saved === 'string' ? saved : saved?.text ?? '';
  const version = card?.questionVersion;
  const oldNote = note && (typeof saved === 'string' ? undefined : saved?.questionVersion) !== version;
  let feedback: ReturnType<typeof feedbackDraft> | undefined;
  try { if (card) feedback = feedbackDraft(card.id); } catch { /* FeedbackForm reports unavailable storage. */ }
  const oldFeedback = feedback && (feedback.text || feedback.rating) && feedback.questionVersion !== version;
  const review = Boolean(oldNote || oldFeedback);
  const locked = busy || review;
  const [, refreshDraft] = useState(0);
  const original = useRef<CsCard | undefined>(undefined);
  useEffect(() => {
    if (card && !review && !busy) original.current = card;
  }, [card, review, busy]);
  const target = card?.related;
  const linked = target && target.kind !== 'section' && sheet
    ? (target.kind === 'skill' ? sheet.skills : target.kind === 'enemy' ? sheet.enemies : sheet.quests)
        .find(item => item.id === target.id) : undefined;
  const related = target && onRelated && !sensitiveHidden && (target.kind === 'section' || linked) && (
    <button type="button" className="cs-card-related" disabled={busy}
      onClick={() => { setExpanded(false); onRelated(target); }}>
      Open {target.kind === 'section' ? { skills: 'Skills', enemies: 'Enemies', story: 'Story' }[target.section] : target.kind === 'skill' ? 'Skill' : target.kind === 'quest' ? 'Quest' : 'Enemy'}
    </button>
  );
  const closeReader = () => {
    setSelection({});
    if (standalone) location.replace('/');
    else setExpanded(false);
  };
  const dialogOpen = standalone || (expanded && !collapsed && Boolean(loadFailed || card || category || showAll || hiddenWaiting || refined));
  useEscapeClose(dialogOpen && !standalone, closeReader);

  const reader = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!dialogOpen || !reader.current) return;
    const dialog = reader.current;
    dialog.showModal();
    // Growing textareas resize after input. Follow the end inside the reader only.
    let frame = 0;
    const followDraft = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!(field instanceof HTMLTextAreaElement) || !dialog.contains(field)
          || field.selectionStart !== field.value.length) return;
        const slot = field.closest<HTMLElement>('.cs-card-slot');
        if (!slot) return;
        const viewport = window.visualViewport;
        const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
        const overflow = field.getBoundingClientRect().bottom - Math.min(slot.getBoundingClientRect().bottom, bottom) + 8;
        if (overflow > 0) slot.scrollTop += Math.ceil(overflow);
      });
    };
    dialog.addEventListener('input', followDraft);
    window.addEventListener('resize', followDraft);
    window.visualViewport?.addEventListener('resize', followDraft);
    dialog.querySelector<HTMLButtonElement>('.cs-card-expand')?.focus();
    return () => {
      cancelAnimationFrame(frame);
      dialog.removeEventListener('input', followDraft);
      window.removeEventListener('resize', followDraft);
      window.visualViewport?.removeEventListener('resize', followDraft);
      dialog.close();
      // The launcher remounts once the reader closes.
      requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
    };
  }, [dialogOpen]);

  useEffect(() => {
    reader.current?.querySelector('.cs-card-slot')?.scrollTo(0, 0);
    if (document.activeElement === document.body || document.activeElement?.matches(':disabled')) reader.current?.focus({ preventScroll: true });
    visibleId.current = changingTopic ? undefined : card?.id;
    if (!expanded || rank < 0) setReadingId(undefined);
    editingFeedback.current = false;
    const firstImage = card?.images?.[0]?.src;
    setViewing(expanded && !changingTopic && card && firstImage && !keptSmall.current.has(card.id) ? firstImage : null);
    setReceipt('');
    // A privacy switch can swap the question under the cursor; the old draft stays with its own card.
    editing.current = false;
  }, [card?.id, showAll, snoozedView, listIndex, expanded, changingTopic]);

  const header = (
    <>
    <div className="cs-card-header">
      {!loadFailed && filters}
      <div className="cs-card-header-end">
        {!standalone && <button type="button" className="cs-card-hide" onClick={() => { setSelection({}); setCollapsedSaved(true); }} title="Hide Compass until you open it again">
          Hide ▴
        </button>}
        <button type="button" className="cs-card-expand is-active" aria-label="Close Compass" title="Return to Sheet (Esc)" onClick={closeReader}>
          Close<span className="csm-esc"> (Esc)</span>
        </button>
      </div>
    </div>
    {!loadFailed && !changingTopic && (refined || topics.length + subjects.length + elements.length > 0) && (
      <div className="cs-compass-refine" role="group" aria-label="Filter questions">
        <select aria-label="Topic" disabled={busy} value={selection.topic ?? ''}
          onChange={e => refine({ topic: e.target.value || undefined, element: selection.element })}>
          <option value="">All topics</option>
          {topics.map(t => <option key={t}>{t}</option>)}
        </select>
        <select aria-label="Subject" disabled={busy} value={selection.subject ?? ''}
          onChange={e => refine({ ...selection, subject: e.target.value || undefined })}>
          <option value="">All subjects</option>
          {subjects.map(s => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Element" disabled={busy} value={selection.element ?? ''}
          onChange={e => refine({ ...selection, element: elements.find(x => x === e.target.value) })}>
          <option value="">All elements</option>
          {elements.map(e => <option key={e}>{e}</option>)}
        </select>
        {refined && <button type="button" disabled={busy} onClick={() => refine({})}>Clear filters</button>}
      </div>
    )}
    {card && !changingTopic && card.urgent && (
      <div className="cs-card-urgent" role="status"><strong>Urgent</strong> {URGENT_REASONS[card.urgent]}</div>
    )}
    {card && !changingTopic && (card.category || card.topic || card.subject || card.element || related) && (
      <div className="cs-compass-labels">
        {Array.from(new Set([card.category, card.topic, card.subject, card.element].filter(Boolean))).join(' · ')} {related}
      </div>
    )}
    </>
  );

  const wrapSlot = (kindClass: string, label: string, body: ReactNode) => {
    if (expanded) {
      return (
        <dialog
          ref={reader}
          className="cs-backdrop is-center cs-backdrop-fullscreen cs-card-reader"
          aria-label={label}
          onCancel={(event) => { event.preventDefault(); if (viewing) closeImage(); else closeReader(); }}
        >
          <section
            className={`cs-fullscreen-modal cs-card-slot is-fullscreen ${kindClass}`}
            aria-label="Compass question"
            aria-busy={busy}
          >
            {body}
          </section>
        </dialog>
      );
    }
    return (
      <section className={`cs-card-slot ${kindClass}`} aria-label="Compass question" aria-busy={busy}>
        {body}
      </section>
    );
  };

  /** CS-79: a snoozed card rejoins the open queue now (cards.py restore). */
  const bringBack = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/__cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', id }),
      });
      if (!((await r.json()) as { ok?: boolean }).ok) setError('That did not save. Try again.');
      await load(true);
    } catch {
      setError('That did not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const browse = (index: number) => {
    editing.current = false;
    setReadingId(undefined);
    setListIndex(index);
    setError('');
  };
  const navigation = showAll && (
    <>
      <div role="group" aria-label="Compass navigation" className="cs-card-filters cs-card-navigation">
        {shown.length > 1 && <>
          <button type="button" aria-label="Previous question" disabled={busy || !currentIndex} onClick={() => browse(currentIndex - 1)}>‹ Previous</button>
          <span aria-live="polite">{currentIndex + 1} of {shown.length}</span>
          <button type="button" aria-label="Next question" disabled={busy || currentIndex + 1 >= shown.length} onClick={() => browse(currentIndex + 1)}>Next ›</button>
        </>}
        {snoozed.length > 0 && (snoozedOnly
          ? <span className="cs-card-snoozed-count">{snoozed.length} snoozed</span>
          : <button type="button" className="cs-card-snoozed" disabled={busy} onClick={() => { setShowSnoozed(!showSnoozed); browse(0); }}>
            {showSnoozed ? 'Waiting questions' : `${snoozed.length} snoozed`}
          </button>
        )}
      </div>
      {hiddenCount > 0 && <p className="cs-card-list-hidden">{hiddenCount} hidden while Hiding sensitive</p>}
    </>
  );

  if (!standalone && !expanded) {
    if (loadFailed) {
      return (
        <section className="cs-card-slot cs-compass-launcher" aria-label="Compass">
          <button type="button" ref={launcher} className="cs-card-expand cs-compass-open" aria-haspopup="dialog"
            onClick={() => { setCollapsedSaved(false); setExpanded(true); }}>
            Compass · Unavailable
          </button>
        </section>
      );
    }
    if (!card && !category && !queue.total && !snoozed.length) return null;
    // Collapse is Compass's own control; Hiding sensitive is the one app-wide privacy control.
    if (collapsed) {
      return (
        <button type="button" className="cs-card-slot-collapsed" aria-haspopup="dialog" onClick={() => {
          setCollapsedSaved(false);
          if (snoozedOnly) {
            browse(0);
            setShowAll(true);
          }
          setExpanded(true);
        }}>
          <span>Compass · {!queue.total && snoozed.length ? `${snoozed.length} snoozed` : `${queue.total} waiting`}</span>
          <span className="cs-card-slot-collapsed-hint">Open</span>
        </button>
      );
    }
    // CS-236: once every open question is answered, the Sheet keeps one labelled way back to the snoozed ones.
    if (snoozedOnly && !category && !queue.total) {
      return (
        <section className="cs-card-slot cs-compass-launcher" aria-label="Compass">
          <div className="cs-card-header">
            <button type="button" ref={launcher} className="cs-card-expand cs-card-snoozed-entry" aria-haspopup="dialog" aria-label={`Open snoozed questions, ${snoozed.length} snoozed`}
              onClick={() => { browse(0); setShowSnoozed(true); setShowAll(true); setExpanded(true); }}>
              <span>Snoozed</span>
              <span className="cs-card-filter-count">{snoozed.length}</span>
            </button>
            <button type="button" className="cs-card-hide" onClick={() => setCollapsedSaved(true)} title="Hide Compass until you open it again">
              Hide ▴
            </button>
          </div>
        </section>
      );
    }
    return (
      <section className="cs-card-slot cs-compass-launcher" aria-label="Compass">
        <div className="cs-card-header">
          <button type="button" ref={launcher} className="cs-card-expand cs-compass-open" aria-haspopup="dialog" aria-label={`Open Compass, ${queue.total} waiting`} onClick={() => { setShowSnoozed(false); setExpanded(true); }}>
            <img src="/assets/gear/quill-of-creativity.webp" alt="" />
            <span>Compass</span>
            <span className="cs-card-filter-count">{queue.total}</span>
          </button>
          {filters}
          <button type="button" className="cs-card-hide" onClick={() => setCollapsedSaved(true)} title="Hide Compass until you open it again">
            Hide ▴
          </button>
        </div>
      </section>
    );
  }

  if (changingTopic) {
    return wrapSlot('is-empty', 'Compass',
      <div className="cs-card-slot-main">
        {header}
        <p role="status">Loading questions…</p>
      </div>,
    );
  }

  if (loadFailed) {
    return wrapSlot('is-empty', 'Compass',
      <div className="cs-card-slot-main">
        {header}
        <p role="alert">Couldn’t load questions. Compass will try again automatically.</p>
        <button type="button" className="cs-btn cs-btn-gold" onClick={() => {
          setChangingTopic(true);
          void load(true);
        }}>Retry</button>
      </div>,
    );
  }

  if (showAll && (snoozedView || !current)) {
    // CS-236: one complete snoozed question, marked as snoozed, read only until Bring back.
    return wrapSlot(snoozedView ? 'is-snoozed' : 'is-empty', 'Compass',
      <div className="cs-card-slot-main">
        {header}
        {navigation}
        {error && <p className="cs-card-error">{error}</p>}
        {snoozedView && current ? (
          <article className="cs-card-snoozed-item" aria-label={`Snoozed question: ${current.title}`}>
            <p className="cs-card-snoozed-mark">
              <strong>Snoozed</strong>
              {current.snoozedUntil && <> · back on its own {new Date(current.snoozedUntil).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</>}
            </p>
            <h2 className="cs-card-slot-title">{current.title}</h2>
            {current.context && <CardContext text={current.context} />}
            {current.options?.length ? <p className="cs-card-snoozed-options">Choices: {current.options.map((o) => o.label).join(' · ')}</p> : null}
            <button type="button" className="cs-card-snoozed-back" disabled={busy} onClick={() => void bringBack(current.id)}>Bring back</button>
          </article>
        ) : <p className="cs-card-empty">{refined ? 'No questions match these filters.' : hiddenCount ? 'No visible questions while Hiding sensitive.' : 'Nothing waiting in Compass.'}</p>}
      </div>,
    );
  }

  if (!card) {
    return refined || category || hiddenWaiting
      ? wrapSlot(
          'is-empty',
          'Compass',
          <div className="cs-card-slot-main">
            {header}
            <p className="cs-card-empty">
              {refined ? 'No questions match these filters.' : hiddenWaiting ? `No visible questions${category ? ` in ${category}` : ''} while Hiding sensitive.` : `Nothing waiting in ${category}.`}
            </p>
          </div>,
        )
      : null;
  }

  const resolveDraft = (keep: boolean) => {
    if (busy || (keep && sensitiveHidden)) return;
    try {
      if (oldFeedback && feedback) writeFeedback(card.id, keep ? { ...feedback, questionVersion: version } : { text: '' });
      if (oldNote) writeDraft(card.id, keep ? note : '', version);
      setDrafts(readDrafts());
      setFeedbackVersion(v => v + 1);
      setError('');
    } catch {
      setError('Couldn’t update the drafts. Please try again.');
    }
  };

  const refreshQuestion = async () => {
    setError('Couldn’t save. Check the latest question and choose again.');
    await load(true);
  };

  const act = async (action: CardAction, option?: string) => {
    if (locked || saving.current) return;
    saving.current = true;
    setReceipt('');
    setBusy(true);
    setError('');
    try {
      if (action === 'answer' && failedDraft.current === card.id) {
        setError('Edit your feedback to save the draft before answering.');
        return;
      }
      const draft = action === 'answer' ? feedbackDraft(card.id) : null;
      if (option && draft && (draft.rating || draft.text.trim())) {
        await sendFeedback(card.id, { option, note: note.trim() || undefined }, sessionStorage, version);
      } else {
        const r = await fetch('/__cards', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, id: card.id, option, note: note.trim() || undefined,
            questionVersion: action === 'answer' ? version : undefined }),
        });
        if (r.status === 409) throw new QuestionConflict();
        const body = (await r.json()) as { ok?: boolean; chatPrompt?: string };
        if (!body.ok) {
          setError('That did not save. Try again.');
          return;
        }
        if (action === 'escalate') {
          setExpanded(false);
          onDiscuss?.({
            id: card.id,
            title: card.title,
            context: card.context,
            options: card.options.map((o) => o.label),
            chatPrompt: body.chatPrompt ?? card.chatPrompt,
            note: note.trim() || undefined,
          });
        }
      }
      if (JSON.stringify(readDrafts()[card.id]) === JSON.stringify(saved)) writeDraft(card.id, '');
      setDrafts(readDrafts());
      editing.current = false;
      await load(true);
    } catch (err) {
      if (err instanceof QuestionConflict) await refreshQuestion();
      else setError('That did not save. Try again.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const passOn = () => {
    const next = [...readPassed().filter((id) => id !== card.id), card.id];
    sessionStorage.setItem(PASSED_KEY, JSON.stringify(next));
    editing.current = false;
    setReadingId(undefined);
    setPassed(next);
  };

  const feedbackOnly = async () => {
    if (locked || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setReceipt('');
    try {
      const { rating } = feedbackDraft(card.id);
      await sendFeedback(card.id, undefined, sessionStorage, version);
      if (visibleId.current !== card.id) return;
      editingFeedback.current = false;
      setFeedbackVersion(v => v + 1);
      setReceipt('Feedback saved. Question still open.');
      if (rating === 'down') {
        if (showAll) browse((currentIndex + 1) % shown.length);
        else passOn();
      }
    } catch (err) {
      if (err instanceof QuestionConflict) await refreshQuestion();
      else if (visibleId.current === card.id) setError('Couldn’t confirm feedback. Try again.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const copyCommand = async () => {
    if (!card.command) return;
    await navigator.clipboard.writeText(card.command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const viewed = card.images?.some((i) => i.src === viewing) ? viewing : null;
  return wrapSlot(
    `is-${card.kind} ${viewed ? 'is-viewing-image' : ''}`,
    card.title,
    <>
      {viewed && <CardImageViewer images={card.images!} src={viewed} onPick={setViewing} onClose={closeImage} />}
      <div className="cs-card-slot-main">
        {header}
        {navigation}
        {!showAll && hiddenWaiting > 0 && <p className="cs-card-list-hidden">{hiddenWaiting} hidden while Hiding sensitive</p>}
        <>
          <h2 className="cs-card-slot-title">
            {card.title}
          </h2>
          {card.context && <CardContext text={card.context} />}
          {card.images?.length ? (() => {
            const layout = groupComparisonPairs(card.images);
            if (layout.kind === 'pair-columns') {
              return (
                <div
                  className="cs-card-images is-pair-columns"
                  style={{ '--cs-pair-cols': layout.pairs.length } as CSSProperties}
                  role="list"
                  aria-label="Visual comparison"
                >
                  {layout.pairs.map(([before, after]) => (
                    <div key={`${before.src}-${after.src}`} className="cs-card-image-pair" role="listitem">
                      <ComparisonTile img={before} asListItem={false} onOpen={openImage} />
                      <ComparisonTile img={after} asListItem={false} onOpen={openImage} />
                    </div>
                  ))}
                </div>
              );
            }
            return (
              <div
                className={`cs-card-images ${layout.isSinglePair ? 'is-pairs' : ''}`}
                role="list"
                aria-label="Visual comparison"
              >
                {layout.images.map((img) => (
                  <ComparisonTile key={img.src} img={img} asListItem onOpen={openImage} />
                ))}
              </div>
            );
          })() : null}
          {card.steps?.length ? <CardSteps steps={card.steps} /> : null}
          {card.command && !card.steps?.length ? (
            <div className="cs-card-command">
              <code>{card.command}</code>
              <button type="button" onClick={() => void copyCommand()} aria-label="Copy command">
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          ) : null}
          {review && <div role="alert">
            <p>Draft from an earlier question. {changedFields(original.current, card)} Review the current wording and choices before sending.</p>
            {sensitiveHidden ? <p>Show sensitive to review your drafts.</p> : <>
              <button type="button" className="cs-btn" disabled={busy} onClick={() => resolveDraft(true)}>Use drafts here</button>
              <button type="button" className="cs-card-quiet" disabled={busy} onClick={() => resolveDraft(false)}>Discard older drafts</button>
            </>}
          </div>}
          <div className="cs-card-slot-answers">
            {card.options.map((option, i) => (
              <button
                key={option.label}
                type="button"
                disabled={locked || (!onDiscuss && /^discuss\b/i.test(option.label))}
                className={`cs-card-option ${i === card.recommendation ? 'is-recommended' : ''}`}
                title={option.effect}
                onClick={() => void act(/^discuss\b/i.test(option.label) ? 'escalate' : 'answer', option.label)}
              >
                {i === card.recommendation && <span className="cs-card-pick">Recommended</span>}
                <span className="cs-card-option-label">{option.label}</span>
                {i === card.recommendation && option.why && <span className="cs-card-option-effect">{option.why}</span>}
                {option.effect ? <span className="cs-card-option-effect">{option.effect}</span> : null}
              </button>
            ))}
            <form
              className="cs-card-own"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim()) void act('answer', OTHER);
              }}
            >
              <GrowingTextarea
                className="cs-card-text"
                disabled={locked}
                value={review && sensitiveHidden ? '' : note}
                placeholder="Or answer in your own words"
                aria-label="Your own answer"
                onSubmitKey={() => {
                  if (note.trim() && !busy) void act('answer', OTHER);
                }}
                onFocus={() => (editing.current = true)}
                onBlur={() => (editing.current = note.trim().length > 0)}
                onChange={(e) => {
                  writeDraft(card.id, e.target.value, version);
                  setDrafts(readDrafts());
                }}
              />
              <div className="cs-card-own-actions">
                {onDiscuss && <button type="button" className="cs-card-discuss" disabled={locked} onClick={() => void act('escalate')} title="Opens the private Journal chat with this question">
                  Discuss in chat
                </button>}
                {!showAll && <button type="button" className="cs-card-quiet" disabled={busy} onClick={passOn} title="Show the next question; this one stays in the queue">
                  Next →
                </button>}
                <button type="submit" className="cs-btn cs-btn-gold" disabled={locked || !note.trim()}>
                  Submit
                </button>
              </div>
            </form>
            {!(review && sensitiveHidden) && <CardFeedback key={feedbackVersion} id={card.id} busy={locked}
              questionVersion={version} onDraft={() => refreshDraft(v => v + 1)}
              onEditing={active => { editingFeedback.current = active; }}
              onDraftError={failed => { failedDraft.current = failed ? card.id : null; }}
              onSend={() => void feedbackOnly()} />}
            {receipt && <p role="status">{receipt}</p>}
          </div>
          {error ? <p className="cs-card-error">{error}</p> : null}
        </>
      </div>
    </>
  );
}
