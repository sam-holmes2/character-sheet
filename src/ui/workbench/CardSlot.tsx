import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { allCardsView, CARD_CATEGORIES, type CardCategory, type CardImage, type CardQueue, groupComparisonPairs, NOT_SURE, OTHER, type CardAction, type CsCard } from '../../domain/cardBridge';
import type { JournalCard } from '../../domain/journalModes';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { useEscapeClose } from '../components/useEscapeClose';
import { useSensitiveHidden } from '../sensitiveMode';
import { useCapabilities } from '../capabilities';
import { CardSteps } from './CardSteps';
import './cardList.css';

const POLL_MS = 5 * 60_000;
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

function readDrafts(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function writeDraft(id: string, text: string) {
  const drafts = readDrafts();
  if (text) drafts[id] = text;
  else delete drafts[id];
  localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts));
}

interface CardSlotProps {
  /** CS-52: opens the private Journal chat with this card as its header. */
  onDiscuss: (card: JournalCard) => void;
}

function ComparisonTile({ img, asListItem }: { img: CardImage; asListItem: boolean }) {
  return (
    <figure className="cs-card-image-tile" role={asListItem ? 'listitem' : undefined}>
      <div className="cs-card-image-stage">
        <img src={img.src} alt={img.label ?? 'Comparison option'} loading="lazy" />
      </div>
      {img.label || img.caption ? (
        <figcaption className="cs-card-image-meta">
          {img.label ? <strong>{img.label}</strong> : null}
          {img.caption ? <span>{img.caption}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** The single top card from the local card store (CS-48); every action goes back through cards.py. */
export function CardSlot({ onDiscuss }: CardSlotProps) {
  const caps = useCapabilities();
  const [card, setCard] = useState<CsCard | null>(null);
  /** CS-79: every open card, best first; the All chip lists them all, the default view shows one. */
  const [allCards, setAllCards] = useState<CsCard[]>([]);
  const [snoozed, setSnoozed] = useState<CsCard[]>([]);
  const [showAll, setShowAll] = useState(false);
  /** A card opened from the All list; it stays in the slot until acted on or moved on. */
  const focusId = useRef<string | null>(null);
  const [queue, setQueue] = useState<Pick<CardQueue, 'total' | 'counts'>>({ total: 0, counts: {} });
  const [note, setNote] = useState('');
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  const [expanded, setExpanded] = useState(false);
  const setCollapsedSaved = (v: boolean) => {
    setCollapsed(v);
    if (v) setExpanded(false);
    localStorage.setItem(COLLAPSED_KEY, v ? '1' : '0');
  };
  const [category, setCategory] = useState<CardCategory | ''>(() => (localStorage.getItem(CATEGORY_KEY) as CardCategory | null) ?? '');
  const pickCategory = (c: CardCategory | '') => {
    setCategory(c);
    localStorage.setItem(CATEGORY_KEY, c);
  };
  const [busy, setBusy] = useState(false);
  const [passed, setPassed] = useState<string[]>(readPassed);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const editing = useRef(false);
  const [sensitiveHidden] = useSensitiveHidden();

  const load = useCallback(async (force = false) => {
    if (!import.meta.env.DEV || !caps.cards) return;
    // Never swap the card while typing a note.
    if (!force && editing.current) return;
    try {
      const q = category ? `?category=${encodeURIComponent(category)}` : '';
      const body = (await (await fetch(`/__cards${q}`, { cache: 'no-store' })).json()) as {
        cards?: CsCard[];
        total?: number;
        counts?: CardQueue['counts'];
        snoozed?: CsCard[];
      };
      const list = body.cards ?? [];
      const seen = readPassed();
      // Next cycles: the first card not passed yet, or start the round again.
      const fresh = list.find((c) => !seen.includes(c.id));
      if (!fresh && seen.length) {
        sessionStorage.setItem(PASSED_KEY, '[]');
        setPassed([]);
      }
      const focused = focusId.current ? list.find((c) => c.id === focusId.current) : undefined;
      if (!focused) focusId.current = null;
      const next = focused ?? fresh ?? list[0] ?? null;
      setAllCards(list);
      setSnoozed(body.snoozed ?? []);
      setQueue({ total: body.total ?? 0, counts: body.counts ?? {} });
      if (!next && !category) setExpanded(false);
      setCard((prev) => {
        if (prev?.id !== next?.id) {
          setNote(next ? (readDrafts()[next.id] ?? '') : '');
        }
        return next;
      });
    } catch {
      setCard(null);
    }
  }, [caps.cards, category, passed]);

  useEffect(() => {
    if (!caps.cards) {
      setCard(null);
      return;
    }
    void load();
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [caps.cards, load]);

  const filters = (
    <div className="cs-card-filters" role="group" aria-label="Card topics">
      {(['', ...CARD_CATEGORIES] as const)
        // Empty topics are noise; the chosen one stays so the user can step back out of it.
        .filter((c) => c === '' || c === category || (queue.counts[c] ?? 0) > 0)
        .map((c) => {
          const n = c ? (queue.counts[c] ?? 0) : queue.total;
          // All opens the whole waiting list; a topic chip goes back to one card at a time.
          const on = c ? category === c : showAll;
          const choose = () => {
            focusId.current = null;
            if (c) setShowAll(false);
            else setShowAll((prev) => (category ? true : !prev));
            pickCategory(c);
          };
          return (
            <button key={c || 'all'} type="button" className={on ? 'is-on' : ''} aria-pressed={on} title={c ? undefined : 'List every waiting card'} onClick={choose}>
              {c || 'All'}
              <span className="cs-card-filter-count">{n}</span>
            </button>
          );
        })}
    </div>
  );

  const dialogOpen = expanded && !collapsed && Boolean(card || category || showAll);
  useEscapeClose(dialogOpen, () => setExpanded(false));

  const header = (
    <div className="cs-card-header">
      {filters}
      {card || expanded || showAll ? (
        <button
          type="button"
          className={`cs-card-expand ${expanded ? 'is-active' : ''}`}
          aria-expanded={expanded}
          aria-label={expanded ? 'Exit fullscreen' : 'Expand card to fullscreen'}
          title={expanded ? 'Return to inline card (Esc)' : 'View card fullscreen'}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <>Collapse<span className="csm-esc"> (Esc)</span></>
          ) : (
            'Expand ⤢'
          )}
        </button>
      ) : null}
    </div>
  );

  const wrapSlot = (kindClass: string, label: string, body: ReactNode) => {
    if (expanded) {
      return (
        <div
          className="cs-backdrop is-center cs-backdrop-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label={label}
          onClick={() => setExpanded(false)}
        >
          <section
            className={`cs-fullscreen-modal cs-card-slot is-fullscreen ${kindClass}`}
            aria-label="Top card"
            aria-busy={busy}
            onClick={(e) => e.stopPropagation()}
          >
            {body}
          </section>
        </div>
      );
    }
    return (
      <section className={`cs-card-slot ${kindClass}`} aria-label="Top card" aria-busy={busy}>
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

  const openFromList = (c: CsCard) => {
    focusId.current = c.id;
    setShowAll(false);
    setCard(c);
    setNote(readDrafts()[c.id] ?? '');
  };

  if (showAll && !collapsed) {
    const { shown, hidden: hiddenCount } = allCardsView(allCards, sensitiveHidden);
    return wrapSlot(
      'is-list',
      'All waiting cards',
      <div className="cs-card-slot-main">
        {header}
        {error ? <p className="cs-card-error">{error}</p> : null}
        {shown.length ? (
          <ol className="cs-card-list" aria-label="All waiting cards">
            {shown.map((c) => (
              <li key={c.id} className="cs-card-list-item">
                <div className="cs-card-list-text">
                  <strong className="cs-card-list-title">{c.title}</strong>
                  {c.context ? <span className="cs-card-list-why">{c.context}</span> : null}
                </div>
                <button type="button" className="cs-card-list-open" onClick={() => openFromList(c)}>
                  Answer
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="cs-card-empty">Nothing waiting.</p>
        )}
        {hiddenCount ? <p className="cs-card-list-hidden">{hiddenCount} hidden while Sensitive is on</p> : null}
        {snoozed.length ? (
          <details className="cs-card-snoozed">
            <summary>{snoozed.length} snoozed</summary>
            <ol className="cs-card-list" aria-label="Snoozed cards">
              {allCardsView(snoozed, sensitiveHidden).shown.map((c) => (
                <li key={c.id} className="cs-card-list-item cs-card-snoozed-item">
                  <div className="cs-card-list-text">
                    <strong className="cs-card-list-title">{c.title}</strong>
                    {c.snoozedUntil ? <span className="cs-card-list-why">Back on its own {new Date(c.snoozedUntil).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span> : null}
                  </div>
                  <button type="button" className="cs-card-list-open cs-card-snoozed-back" disabled={busy} onClick={() => void bringBack(c.id)}>
                    Bring back
                  </button>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </div>,
    );
  }

  if (!card) {
    return category && !collapsed
      ? wrapSlot(
          'is-empty',
          'Cards',
          <div className="cs-card-slot-main">
            {header}
            <p className="cs-card-empty">Nothing waiting in {category}.</p>
          </div>,
        )
      : null;
  }

  const act = async (action: CardAction, option?: string) => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/__cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id: card.id, option, note: note.trim() || undefined }),
      });
      const body = (await r.json()) as { ok?: boolean; chatPrompt?: string };
      if (!body.ok) {
        setError('That did not save. Try again.');
        return;
      }
      if (action === 'escalate') {
        setExpanded(false);
        onDiscuss({
          id: card.id,
          title: card.title,
          context: card.context,
          options: card.options.map((o) => o.label),
          chatPrompt: body.chatPrompt ?? card.chatPrompt,
          note: note.trim() || undefined,
        });
      }
      writeDraft(card.id, '');
      setNote('');
      editing.current = false;
      await load(true);
    } catch {
      setError('That did not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  // Showing all means showing all: only the Private toggle hides a sensitive card.
  const hidden = card.sensitive && sensitiveHidden;

  const passOn = () => {
    focusId.current = null;
    const next = [...readPassed().filter((id) => id !== card.id), card.id];
    sessionStorage.setItem(PASSED_KEY, JSON.stringify(next));
    editing.current = false;
    setPassed(next);
  };

  const copyCommand = async () => {
    if (!card.command) return;
    await navigator.clipboard.writeText(card.command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (collapsed) {
    return (
      <button type="button" className="cs-card-slot-collapsed" onClick={() => setCollapsedSaved(false)}>
        <span>{queue.total} {queue.total === 1 ? 'card' : 'cards'} waiting</span>
        <span className="cs-card-slot-collapsed-hint">Show</span>
      </button>
    );
  }

  return wrapSlot(
    `is-${card.kind}`,
    card.title,
    <>
      <div className="cs-card-slot-main">
        {header}
        {hidden ? (
          <button type="button" className="cs-card-reveal" disabled>
            Sensitive card (hidden for now)
          </button>
        ) : (
          <>
            <h2 className="cs-card-slot-title">{card.title}</h2>
            {card.context ? <p className="cs-card-slot-why">{card.context}</p> : null}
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
                        <ComparisonTile img={before} asListItem={false} />
                        <ComparisonTile img={after} asListItem={false} />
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
                    <ComparisonTile key={img.src} img={img} asListItem />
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
            <div className="cs-card-slot-answers">
              {card.options.map((option, i) => (
                <button
                  key={option.label}
                  type="button"
                  disabled={busy}
                  className={`cs-card-option ${i === (card.recommendation ?? 0) ? 'is-recommended' : ''}`}
                  title={option.effect}
                  onClick={() => void act(/^discuss\b/i.test(option.label) ? 'escalate' : 'answer', option.label)}
                >
                  <span className="cs-card-option-label">{option.label}</span>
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
                  value={note}
                  placeholder="Or answer in your own words"
                  aria-label="Your own answer"
                  onSubmitKey={() => {
                    if (note.trim() && !busy) void act('answer', OTHER);
                  }}
                  onFocus={() => (editing.current = true)}
                  onBlur={() => (editing.current = note.trim().length > 0)}
                  onChange={(e) => {
                    setNote(e.target.value);
                    writeDraft(card.id, e.target.value);
                  }}
                />
                <button type="submit" className="cs-btn cs-btn-gold" disabled={busy || !note.trim()}>
                  Submit
                </button>
              </form>
            </div>
            {error ? <p className="cs-card-error">{error}</p> : null}
          </>
        )}
      </div>
      <div className="cs-card-slot-side">
        <div className="cs-card-corner">
          <button type="button" className="cs-card-hide" disabled={busy} onClick={() => void act('skip')} title="Hide this card for a couple of days">
            Not now
          </button>
          <button type="button" className="cs-card-hide" onClick={() => setCollapsedSaved(true)} title="Hide cards until you open them again">
            Hide ▴
          </button>
        </div>
        <button type="button" className="cs-card-discuss" disabled={busy} onClick={() => void act('escalate')} title="Opens the private Journal chat with this card">
          Discuss in chat
        </button>
        <div className="cs-card-quiet-row">
          <button type="button" className="cs-card-quiet" disabled={busy || hidden} onClick={() => void act('answer', NOT_SURE)}>
            {NOT_SURE}
          </button>
          <button type="button" className="cs-card-quiet" disabled={busy} onClick={passOn} title="Show the next card; this one stays in the queue">
            Next →
          </button>
        </div>
      </div>
    </>
  );
}
