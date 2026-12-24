import { textSize } from '../textSize';
import { dayOf } from '../../domain/localDay';
import { addDays } from '../../domain/recurrence';
import { useEffect, useMemo, useRef, useState } from 'react';
import { lastDay } from '../../domain/lifeTimeline';
import { minutesByMode, modeSegments } from '../../domain/modeInference';
import { formatMinutes } from '../../domain/periodActivity';
import type { PeriodGranularity } from '../../domain/storyBridge';
import { hasSomething } from '../../domain/splitWorkouts';
import { isRecordedEntry, sessionName } from '../../domain/workout';
import type { JournalEntry, LifePeriod, TimelineCategory } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { LifeTimeline } from '../story/LifeTimeline';
import { MarkdownText } from '../story/MarkdownText';
import { groupJournal, onThisDay, parsePeriodChapter } from '../story/journalPeriods';
import { StoryDay, StoryPeriods } from '../story/StoryPeriods';
import { WhatAiKnows } from '../story/WhatAiKnows';
import { useCapabilities } from '../capabilities';
import { dropDraft, hasDraft, useKeptDraft } from '../useKeptDraft';

type StorySubView = 'journal' | 'timeline' | 'activity' | 'known';
type JournalMode = 'entries' | 'day' | PeriodGranularity;
const JOURNAL_MODES: [JournalMode, string][] = [
  ['day', 'Today'],
  ['week', 'Week'],
  ['month', 'Month'],
  ['quarter', 'Quarter'],
  ['year', 'Year'],
  ['entries', 'Entries'],
];

const CATEGORY_META: Record<TimelineCategory, { label: string; color: string }> = {
  air: { label: 'Reflection & Perspective', color: '#8090a8' },
  work: { label: 'Work & Learning', color: '#d4a948' },
  foundation: { label: 'Home & People', color: '#60a838' },
  pursuits: { label: 'Interests & Play', color: '#b684ff' },
};

type KindMeta = { label: string; color: string; bg: string };
/** Kinds offered in the composer. `combat-log` is retired: old entries still render, as `LEGACY_KIND`. */
const JOURNAL_KIND_META: Record<'experience' | 'reflection', KindMeta> = {
  experience: {
    label: 'Experience',
    color: '#e8c468',
    bg: 'rgba(212, 169, 72, 0.14)',
  },
  reflection: {
    label: 'Reflection',
    color: '#9ecae8',
    bg: 'rgba(124, 182, 217, 0.14)',
  },
};
const LEGACY_KIND: KindMeta = { label: 'Log', color: '#b0a08a', bg: 'rgba(176, 160, 138, 0.12)' };
const kindMeta = (kind: JournalEntry['kind']): KindMeta =>
  kind === 'experience' || kind === 'reflection' ? JOURNAL_KIND_META[kind] : LEGACY_KIND;
/** Imported history is owned by the Story importer (re-runs upsert it); only manual entries are editable here. */
const isManualEntry = (e: JournalEntry) => !e.id.startsWith('imp-') && !parsePeriodChapter(e);

function parseIsoUtc(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`);
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = parseIsoUtc(fromIso).getTime();
  const b = parseIsoUtc(toIso).getTime();
  return Math.round((b - a) / 86_400_000);
}

function formatRelativeAge(dateIso: string, todayIso: string): string {
  const days = diffDaysIso(dateIso, todayIso);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 0) return `In ${Math.abs(days)}d`;
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.round(days / 7)}wk ago`;
  if (days < 365) return `${Math.round(days / 30)}mo ago`;
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return `${years}y ago`;
}

function formatMonthHeading(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const dt = new Date(Date.UTC(y, m - 1, 15));
  return dt.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function periodOverlapsMonth(period: LifePeriod, ym: string, todayIso: string): boolean {
  const monthStart = `${ym}-01`;
  const monthEnd = `${ym}-31`;
  const pStart = period.startDate.slice(0, 10);
  const pEnd = lastDay(period.endDate ?? todayIso);
  return pStart <= monthEnd && pEnd >= monthStart;
}

export function StoryView() {
  const caps = useCapabilities();
  const [subview, setSubview] = useState<StorySubView>('timeline');
  const tabs: readonly [StorySubView, string][] = caps.storySources
    ? [
        ['timeline', 'Timeline'],
        ['journal', 'Journal'],
        ['activity', 'Activity'],
        ['known', 'What AI Knows'],
      ]
    : [
        ['timeline', 'Timeline'],
        ['journal', 'Journal'],
        ['activity', 'Activity'],
      ];

  return (
    <div className="cs-story-view">
      <nav className="cs-stats-subnav" aria-label="Story views">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`cs-btn ${subview === id ? 'cs-btn-gold' : ''}`}
            onClick={() => setSubview(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {subview === 'journal' && <JournalView />}
      {subview === 'timeline' && <LifeTimeline />}
      {subview === 'activity' && <StoryActivityFeed />}
      {subview === 'known' && <WhatAiKnows />}
    </div>
  );
}

function JournalView() {
  const { sheet } = useSheetStore();
  const caps = useCapabilities();
  const [picked, setMode] = useState<JournalMode | null>(null);
  // Weeks open first only where there are summaries to read; otherwise the entries themselves.
  const mode: JournalMode = picked ?? (caps.storySources || sheet.story.journal.some(parsePeriodChapter) ? 'week' : 'entries');
  const [composeOnOpen, setComposeOnOpen] = useState(false);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }} role="tablist" aria-label="Journal period">
        {JOURNAL_MODES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            className={`cs-btn ${mode === id ? 'cs-btn-gold' : ''}`}
            onClick={() => setMode(id)}
            data-testid={`journal-mode-${id}`}
          >
            {label}
          </button>
        ))}
        {mode !== 'entries' && (
          <button
            type="button"
            className="cs-btn"
            style={{ marginLeft: 'auto' }}
            onClick={() => {
              setComposeOnOpen(true);
              setMode('entries');
            }}
          >
            + Record
          </button>
        )}
      </div>
      {mode === 'entries' && <JournalReadingRail startComposing={composeOnOpen} />}
      {mode === 'day' && <StoryDay />}
      {mode !== 'entries' && mode !== 'day' && <StoryPeriods granularity={mode} />}
    </div>
  );
}

type JournalScope = { kind: 'all' } | { kind: 'year'; year: string } | { kind: 'month'; ym: string };

const SUMMARY_STYLE: React.CSSProperties = {
  border: '1px solid rgba(124, 182, 217, 0.35)',
  background: 'rgba(124, 182, 217, 0.08)',
  borderRadius: 8,
  padding: '0.55rem 0.75rem',
  margin: '0.35rem 0 0.6rem',
};

/** Index rows sit inside per-year wrappers, so they must stretch for label and count to separate. */
const INDEX_LINK_STYLE: React.CSSProperties = { width: '100%', gap: '0.5rem' };

function PeriodSummaryCard({ label, entry }: { label: string; entry: JournalEntry }) {
  return (
    <div style={SUMMARY_STYLE}>
      <div style={{ fontSize: textSize('0.72rem'), textTransform: 'uppercase', letterSpacing: '0.07em', color: '#9ecae8', fontWeight: 700 }}>
        {label}
      </div>
      <MarkdownText className="cs-story-entry-prose" text={entry.text} />
    </div>
  );
}

function JournalReadingRail({ startComposing = false }: { startComposing?: boolean }) {
  const { sheet, todayIso, addJournalEntry } = useSheetStore();
  const years = useMemo(() => groupJournal(sheet.story.journal), [sheet.story.journal]);
  const ordinary = useMemo(
    () => years.flatMap((y) => y.months.flatMap((m) => m.entries)),
    [years],
  );

  const [scope, setScope] = useState<JournalScope>({ kind: 'all' });
  const [pendingScroll, setPendingScroll] = useState<string | null>(null);
  const [jumpedTo, setJumpedTo] = useState<string | null>(null);

  const [jumpDate, setJumpDate] = useState(todayIso);
  const [composerOpen, setComposerOpen] = useState(startComposing);
  const blankEntry = { date: todayIso, kind: 'experience' as JournalEntry['kind'], chapter: '', text: '' };
  const [fresh, setFresh] = useKeptDraft('journal:new', blankEntry);
  const [revisitIdx, setRevisitIdx] = useState(0);

  const topRef = useRef<HTMLDivElement | null>(null);
  const anchorRefs = useRef<Map<string, HTMLElement>>(new Map());
  const anchor = (id: string) => (el: HTMLElement | null) => {
    if (el) anchorRefs.current.set(id, el);
    else anchorRefs.current.delete(id);
  };

  useEffect(() => {
    if (!pendingScroll) return;
    anchorRefs.current.get(pendingScroll)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setPendingScroll(null);
  }, [pendingScroll, scope]);

  const anniversaries = useMemo(() => onThisDay(sheet.story.journal, todayIso), [sheet.story.journal, todayIso]);

  const revisitPool = useMemo(() => {
    const older = ordinary.filter((e) => e.date < todayIso);
    return older.length > 0 ? older : ordinary;
  }, [ordinary, todayIso]);

  const revisitEntry = useMemo(() => {
    if (revisitPool.length === 0) return null;
    return revisitPool[Math.abs(revisitIdx) % revisitPool.length];
  }, [revisitIdx, revisitPool]);

  const activeYm =
    scope.kind === 'month' ? scope.ym : scope.kind === 'year' ? (years.find((y) => y.year === scope.year)?.months[0]?.ym ?? `${scope.year}-01`) : (years[0]?.months[0]?.ym ?? todayIso.slice(0, 7));
  const activeYear = scope.kind === 'year' ? scope.year : activeYm.slice(0, 4);

  const activePeriods = useMemo(
    () => sheet.story.lifePeriods.filter((p) => periodOverlapsMonth(p, activeYm, todayIso)),
    [sheet.story.lifePeriods, activeYm, todayIso],
  );

  const visibleYears = useMemo(() => {
    if (scope.kind === 'all') return years;
    if (scope.kind === 'year') return years.filter((y) => y.year === scope.year);
    return years
      .filter((y) => y.year === scope.ym.slice(0, 4))
      .map((y) => ({ ...y, months: y.months.filter((m) => m.ym === scope.ym) }));
  }, [years, scope]);

  /** Drills to the entry's month and scrolls to it once rendered. */
  const goToEntry = (entry: JournalEntry) => {
    setScope({ kind: 'month', ym: entry.date.slice(0, 7) });
    setPendingScroll(`e:${entry.id}`);
  };

  const handleJump = () => {
    if (ordinary.length === 0 || !jumpDate) return;
    let best = ordinary[0];
    let bestDist = Math.abs(diffDaysIso(best.date, jumpDate));
    for (const e of ordinary) {
      const dist = Math.abs(diffDaysIso(e.date, jumpDate));
      if (dist < bestDist) {
        best = e;
        bestDist = dist;
      }
    }
    goToEntry(best);
    setJumpedTo(best.date);
  };

  const handleSaveEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = fresh.text.trim();
    if (!trimmed) return;
    addJournalEntry({
      date: fresh.date || todayIso,
      kind: fresh.kind,
      text: trimmed,
      chapter: fresh.chapter.trim() || undefined,
    });
    setFresh(blankEntry);
    dropDraft('journal:new');
    setComposerOpen(false);
    setScope({ kind: 'month', ym: (fresh.date || todayIso).slice(0, 7) });
  };

  const handleRandomiseRevisit = () => {
    if (revisitPool.length <= 1) return;
    const cur = Math.abs(revisitIdx) % revisitPool.length;
    const next = Math.floor(Math.random() * (revisitPool.length - 1));
    setRevisitIdx(next >= cur ? next + 1 : next);
  };

  const scopeLabel =
    scope.kind === 'all' ? 'All years' : scope.kind === 'year' ? scope.year : formatMonthHeading(scope.ym);

  return (
    <div ref={topRef} className="cs-story-journal-wrap">
      <div className="cs-story-topbar">
        <div className="cs-story-jump" style={years.length ? undefined : { display: 'none' }}>
          <label className="cs-muted" htmlFor="cs-story-jump-date" style={{ fontSize: textSize('0.78rem') }}>
            Jump to
          </label>
          <input
            id="cs-story-jump-date"
            type="date"
            className="cs-input"
            value={jumpDate}
            onChange={(e) => setJumpDate(e.target.value)}
            style={{ padding: '0.22rem 0.45rem', fontSize: textSize('0.82rem') }}
          />
          <button type="button" className="cs-btn" onClick={handleJump}>
            Go
          </button>
          <button
            type="button"
            className="cs-btn"
            onClick={() => {
              setScope({ kind: 'all' });
              topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            Now
          </button>
          <span className="cs-muted" style={{ fontSize: textSize('0.78rem') }}>
            Showing {scopeLabel}
            {jumpedTo && scope.kind === 'month' && scope.ym === jumpedTo.slice(0, 7) ? ` · nearest entry ${jumpedTo}` : ''}
          </span>
        </div>

        <button
          type="button"
          className={`cs-btn ${composerOpen ? 'cs-btn-active' : 'cs-btn-gold'}`}
          onClick={() => setComposerOpen((v) => !v)}
        >
          {composerOpen ? 'Cancel' : '+ Record'}
        </button>
      </div>

      {composerOpen && (
        <form className="cs-story-composer" onSubmit={handleSaveEntry}>
          <div className="cs-story-composer-row">
            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: textSize('0.78rem') }}>
              <span className="cs-muted">Date</span>
              <input type="date" className="cs-input" value={fresh.date} onChange={(e) => setFresh({ date: e.target.value })} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: textSize('0.78rem') }}>
              <span className="cs-muted">Kind</span>
              <select
                className="cs-select"
                value={fresh.kind}
                onChange={(e) => setFresh({ kind: e.target.value as JournalEntry['kind'] })}
              >
                <option value="experience">Experience</option>
                <option value="reflection">Reflection</option>
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: textSize('0.78rem'), flex: '1 1 160px' }}>
              <span className="cs-muted">Chapter (optional)</span>
              <input
                type="text"
                className="cs-input"
                placeholder="e.g. Spring Reset"
                value={fresh.chapter}
                onChange={(e) => setFresh({ chapter: e.target.value })}
              />
            </label>
          </div>
          <textarea
            className="cs-textarea"
            rows={3}
            placeholder="What happened, or what are you thinking?"
            value={fresh.text}
            onChange={(e) => setFresh({ text: e.target.value })}
            required
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.4rem' }}>
            <button type="button" className="cs-btn" onClick={() => setComposerOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="cs-btn cs-btn-gold">
              Save Entry
            </button>
          </div>
        </form>
      )}

      {anniversaries.length > 0 && (
        <div className="cs-story-revisit">
          {anniversaries.map(({ entry, yearsAgo }) => (
            <div key={entry.id} style={{ display: 'flex', gap: '0.6rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span style={{ fontSize: textSize('0.76rem'), textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--cs-quest-gold)', fontWeight: 700 }}>
                ✦ {yearsAgo} {yearsAgo === 1 ? 'year' : 'years'} ago today
              </span>
              <MarkdownText className="cs-story-revisit-text" text={entry.text} />
              <button type="button" className="cs-btn" onClick={() => goToEntry(entry)}>
                Jump
              </button>
            </div>
          ))}
        </div>
      )}

      {revisitEntry && (
        <div className="cs-story-revisit">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: textSize('0.76rem'), textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--cs-quest-gold)', fontWeight: 700 }}>
              ✦ Revisit · {revisitEntry.date} ({formatRelativeAge(revisitEntry.date, todayIso)})
            </span>
            <div style={{ display: 'flex', gap: '0.35rem' }}>
              <button type="button" className="cs-btn" onClick={() => goToEntry(revisitEntry)}>
                Jump
              </button>
              <button type="button" className="cs-btn" onClick={handleRandomiseRevisit}>
                Randomise
              </button>
            </div>
          </div>
          <MarkdownText className="cs-story-revisit-text" text={revisitEntry.text} />
        </div>
      )}

      <div className="cs-story-rail">
        <aside className="cs-story-index" aria-label="Journal index" style={years.length ? undefined : { display: 'none' }}>
          <div className="cs-story-context-card">
            <div className="cs-story-context-title">Month in context</div>
            <div style={{ fontWeight: 700, color: 'var(--cs-ink)', fontSize: textSize('0.92rem') }}>
              {formatMonthHeading(activeYm)}
            </div>
            {activePeriods.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.28rem', marginTop: '0.35rem' }}>
                {activePeriods.map((p) => {
                  const cat = CATEGORY_META[p.category];
                  return (
                    <div key={p.id} style={{ borderLeft: `2px solid ${cat.color}`, paddingLeft: '0.4rem', fontSize: textSize('0.78rem') }}>
                      <div style={{ fontWeight: 600, color: 'var(--cs-ink)' }}>{p.name}</div>
                      <div className="cs-muted" style={{ fontSize: textSize('0.72rem') }}>
                        {cat.label}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="cs-muted" style={{ fontSize: textSize('0.74rem'), marginTop: '0.25rem' }}>
                No overlapping life period recorded.
              </div>
            )}
          </div>

          <div className="cs-story-months-list">
            <button
              type="button"
              className={`cs-story-month-link ${scope.kind === 'all' ? 'is-active' : ''}`}
              onClick={() => setScope({ kind: 'all' })}
              style={INDEX_LINK_STYLE}
            >
              <span>All years</span>
              <span className="cs-muted" style={{ fontSize: textSize('0.72rem') }}>· {ordinary.length}</span>
            </button>
            {years.length === 0 ? (
              <div className="cs-muted" style={{ fontSize: textSize('0.76rem'), padding: '0.25rem' }}>
                No entries yet
              </div>
            ) : (
              years.map((y) => (
                <div key={y.year}>
                  <button
                    type="button"
                    className={`cs-story-month-link ${scope.kind === 'year' && scope.year === y.year ? 'is-active' : ''}`}
                    onClick={() => {
                      setScope({ kind: 'year', year: y.year });
                      setPendingScroll(`y:${y.year}`);
                    }}
                    style={{ ...INDEX_LINK_STYLE, fontWeight: 700 }}
                  >
                    <span>
                      {y.year}
                      {y.summary ? ' ✦' : ''}
                    </span>
                    <span className="cs-muted" style={{ fontSize: textSize('0.72rem') }}>· {y.entryCount}</span>
                  </button>
                  {y.year === activeYear && scope.kind !== 'all' &&
                    y.months.map((m) => (
                      <button
                        key={m.ym}
                        type="button"
                        className={`cs-story-month-link ${scope.kind === 'month' && scope.ym === m.ym ? 'is-active' : ''}`}
                        onClick={() => {
                          setScope({ kind: 'month', ym: m.ym });
                          setPendingScroll(`m:${m.ym}`);
                        }}
                        style={{ ...INDEX_LINK_STYLE, paddingLeft: '1rem' }}
                      >
                        <span>
                          {formatMonthHeading(m.ym)}
                          {m.summary ? ' ✦' : ''}
                        </span>
                        <span className="cs-muted" style={{ fontSize: textSize('0.72rem') }}>· {m.entries.length}</span>
                      </button>
                    ))}
                </div>
              ))
            )}
          </div>
        </aside>

        <div className="cs-story-entries">
          {years.length === 0 ? (
            <div className="cs-panel" style={{ textAlign: 'center', padding: '2rem 1rem' }}>
              <p className="cs-muted" style={{ margin: 0 }}>
                Nothing here yet. Tap <strong>+ Record</strong> to write your first entry.
              </p>
            </div>
          ) : (
            visibleYears.map((y) => (
              <section key={y.year} ref={anchor(`y:${y.year}`)}>
                <h3
                  style={{ margin: '0.4rem 0 0.2rem', color: 'var(--cs-quest-gold)', cursor: 'pointer' }}
                  onClick={() => setScope({ kind: 'year', year: y.year })}
                >
                  {y.year}
                  <span className="cs-muted" style={{ fontSize: textSize('0.78rem'), fontWeight: 400, marginLeft: '0.5rem' }}>
                    {y.entryCount} {y.entryCount === 1 ? 'entry' : 'entries'}
                  </span>
                </h3>
                {y.summary && <PeriodSummaryCard label={`${y.year} in summary`} entry={y.summary} />}
                {y.months.map((m) => (
                  <section key={m.ym} ref={anchor(`m:${m.ym}`)}>
                    <h4
                      style={{ margin: '0.6rem 0 0.2rem', color: 'var(--cs-ink)', cursor: 'pointer' }}
                      onClick={() => setScope({ kind: 'month', ym: m.ym })}
                    >
                      {formatMonthHeading(m.ym)}
                      <span className="cs-muted" style={{ fontSize: textSize('0.76rem'), fontWeight: 400, marginLeft: '0.5rem' }}>
                        {formatRelativeAge(`${m.ym}-01`, todayIso)}
                      </span>
                    </h4>
                    {m.summary && <PeriodSummaryCard label={`${formatMonthHeading(m.ym)} in summary`} entry={m.summary} />}
                    {m.entries.map((entry) => (
                      <JournalEntryRow key={entry.id} entry={entry} todayIso={todayIso} anchorRef={anchor(`e:${entry.id}`)} />
                    ))}
                  </section>
                ))}
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function JournalEntryRow({
  entry,
  todayIso,
  anchorRef,
}: {
  entry: JournalEntry;
  todayIso: string;
  anchorRef: (el: HTMLElement | null) => void;
}) {
  const { applyOperations } = useSheetStore();
  const period = parsePeriodChapter(entry);
  const meta = kindMeta(entry.kind);
  const manual = isManualEntry(entry);
  const draftKey = `journal:${entry.id}`;
  const [editing, setEditing] = useState(() => hasDraft(draftKey));
  const [draft, setDraft] = useKeptDraft(draftKey, { date: entry.date, text: entry.text, chapter: entry.chapter ?? '', kind: entry.kind });
  const stopEdit = () => {
    dropDraft(draftKey);
    setEditing(false);
  };
  const [confirmDelete, setConfirmDelete] = useState(false);

  const startEdit = () => {
    setDraft({ date: entry.date, text: entry.text, chapter: entry.chapter ?? '', kind: entry.kind });
    setEditing(true);
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.text.trim()) return;
    applyOperations([
      { type: 'upsertJournalEntry', entry: { ...entry, date: draft.date || entry.date, text: draft.text, kind: draft.kind, chapter: draft.chapter.trim() || undefined } },
    ]);
    stopEdit();
  };

  return (
    <article ref={anchorRef} className="cs-story-entry" style={period ? SUMMARY_STYLE : undefined} data-testid="journal-entry">
      <div className="cs-story-entry-date">
        <div className="cs-story-entry-iso">{entry.date}</div>
        <div className="cs-story-entry-age">{formatRelativeAge(entry.date, todayIso)}</div>
      </div>
      <div className="cs-story-entry-body">
        <div className="cs-story-entry-meta">
          <span className="cs-chip" style={{ color: meta.color, background: meta.bg, borderColor: `${meta.color}55` }}>
            {period ? `Week ${period.key.slice(6)} summary` : meta.label}
          </span>
          {entry.chapter && !period && <span className="cs-chip">{entry.chapter}</span>}
          {manual && !editing && (
            <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: '0.25rem' }}>
              <button type="button" className="cs-btn" style={{ fontSize: textSize('0.7rem'), padding: '0.05rem 0.45rem' }} onClick={startEdit} data-testid="journal-edit">
                Edit
              </button>
              {confirmDelete ? (
                <>
                  <button
                    type="button"
                    className="cs-btn"
                    style={{ fontSize: textSize('0.7rem'), padding: '0.05rem 0.45rem', color: '#f08b78' }}
                    onClick={() => applyOperations([{ type: 'removeJournalEntry', entryId: entry.id }])}
                    data-testid="journal-delete-confirm"
                  >
                    Delete (undo-able)
                  </button>
                  <button type="button" className="cs-btn" style={{ fontSize: textSize('0.7rem'), padding: '0.05rem 0.45rem' }} onClick={() => setConfirmDelete(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button type="button" className="cs-btn" style={{ fontSize: textSize('0.7rem'), padding: '0.05rem 0.45rem' }} onClick={() => setConfirmDelete(true)} data-testid="journal-delete">
                  Delete
                </button>
              )}
            </span>
          )}
        </div>
        {editing ? (
          <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              <input type="date" className="cs-input" value={draft.date} onChange={(e) => setDraft({ date: e.target.value })} />
              <select className="cs-select" value={draft.kind === 'combat-log' ? 'experience' : draft.kind} onChange={(e) => setDraft({ kind: e.target.value as JournalEntry['kind'] })}>
                <option value="experience">Experience</option>
                <option value="reflection">Reflection</option>
              </select>
              <input type="text" className="cs-input" placeholder="Chapter (optional)" value={draft.chapter} onChange={(e) => setDraft({ chapter: e.target.value })} />
            </div>
            <textarea className="cs-textarea" rows={4} value={draft.text} onChange={(e) => setDraft({ text: e.target.value })} data-testid="journal-edit-text" />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.35rem' }}>
              <button type="button" className="cs-btn" onClick={stopEdit}>
                Cancel
              </button>
              <button type="submit" className="cs-btn cs-btn-gold" data-testid="journal-edit-save">
                Save
              </button>
            </div>
          </form>
        ) : (
          <MarkdownText className="cs-story-entry-prose" text={entry.text} />
        )}
      </div>
    </article>
  );
}

interface ActivityFeedItem {
  id: string;
  date: string;
  sortKey: string;
  badge: string;
  color: string;
  title: string;
  detail?: string;
}

function StoryActivityFeed() {
  const { sheet, todayIso } = useSheetStore();

  const grouped = useMemo(() => {
    const items: ActivityFeedItem[] = [];

    for (const xp of sheet.xpLog) {
      const date = xp.date.slice(0, 10);
      items.push({
        id: `xp-${xp.id}`,
        date,
        sortKey: `${date}T12:00:00`,
        badge: `+${xp.amount} XP`,
        color: '#b684ff',
        title: xp.reason,
        detail: `Source: ${xp.sourceType}`,
      });
    }

    for (const reading of sheet.checkInHistory) {
      const date = reading.date.slice(0, 10);
      const count = Object.keys(reading.measures).length;
      items.push({
        id: `ci-${date}`,
        date,
        sortKey: `${date}T18:00:00`,
        badge: 'Check-in',
        color: '#7cb6d9',
        title: `Recorded ${count} measure${count === 1 ? '' : 's'}`,
        detail: reading.note,
      });
    }

    for (const raw of sheet.rawLog) {
      const date = dayOf(raw.at);
      items.push({
        id: `raw-${raw.id}`,
        date,
        sortKey: raw.at,
        badge: raw.status === 'triaged' ? 'Triaged' : raw.status === 'chatted' ? 'Chatted' : 'Inbox',
        color: '#d4a948',
        title: raw.text,
        detail: raw.resolutionNote,
      });
    }

    for (const w of sheet.workoutLog ?? []) {
      if (!hasSomething(w)) continue;
      const sets = w.entries.filter(isRecordedEntry).length;
      items.push({
        id: `wo-${w.id}`,
        date: w.date,
        sortKey: w.startedAt,
        badge: 'Workout',
        color: '#e2563c',
        title: w.workoutId ? sessionName(sheet.workoutPlan, w) : `${sessionName(sheet.workoutPlan, w)} workout`,
        detail: [sets ? `${sets} exercise${sets === 1 ? '' : 's'}` : '', w.note ?? ''].filter(Boolean).join(' · ') || undefined,
      });
    }

    for (const r of sheet.restLog ?? []) {
      const mins = r.minutes ?? (r.endedAt ? Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60_000) : 0);
      if (!(mins > 0)) continue;
      items.push({
        id: `rest-${r.startedAt}`,
        date: dayOf(r.startedAt),
        sortKey: r.startedAt,
        badge: 'Rest',
        color: '#8fa3c4',
        title: `${r.kind === 'rest' ? 'Rest' : r.kind.charAt(0).toUpperCase() + r.kind.slice(1)} · ${formatMinutes(mins)}`,
        detail: r.backfilled ? 'Logged after the fact' : undefined,
      });
    }

    // Live completions already show as their +XP line; only add history the XP log doesn't hold.
    const questXp = new Set(sheet.xpLog.filter((x) => x.sourceType === 'quest').map((x) => `${x.sourceId}|${x.date.slice(0, 10)}`));
    for (const q of sheet.quests) {
      for (const d of q.completedDates) {
        if (questXp.has(`${q.id}|${d.slice(0, 10)}`)) continue;
        items.push({
          id: `qd-${q.id}-${d}`,
          date: d.slice(0, 10),
          sortKey: `${d.slice(0, 10)}T19:00:00`,
          badge: 'Quest done',
          color: '#6fbf4a',
          title: q.title,
        });
      }
    }

    // Mode time: one compact line per day (Sleep left out), never the raw transitions.
    const modeLog = sheet.modeLog ?? [];
    if (modeLog.length) {
      const days = new Set(modeLog.map((m) => dayOf(m.startedAt)));
      for (const date of days) {
        const from = new Date(`${date}T00:00:00`).getTime();
        const mins = minutesByMode(modeSegments(modeLog, from, Math.min(Date.now(), new Date(`${addDays(date, 1)}T00:00:00`).getTime())));
        const top = Object.entries(mins)
          .filter(([mode, m]) => mode !== 'Sleep' && (m ?? 0) >= 10)
          .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
          .slice(0, 4);
        if (!top.length) continue;
        items.push({
          id: `mode-${date}`,
          date,
          sortKey: `${date}T23:59:00`,
          badge: 'Time',
          color: '#c9a86a',
          title: top.map(([mode, m]) => `${mode} ${formatMinutes(m ?? 0)}`).join(' · '),
        });
      }
    }

    for (const entry of sheet.story.journal) {
      const date = entry.date.slice(0, 10);
      const kind = kindMeta(entry.kind);
      items.push({
        id: `jr-${entry.id}`,
        date,
        sortKey: `${date}T20:00:00`,
        badge: kind.label,
        color: kind.color,
        title: entry.text,
        detail: entry.chapter ? `Chapter: ${entry.chapter}` : undefined,
      });
    }

    items.sort((a, b) => b.sortKey.localeCompare(a.sortKey) || b.id.localeCompare(a.id));

    const groups = new Map<string, ActivityFeedItem[]>();
    for (const item of items) {
      const list = groups.get(item.date);
      if (list) list.push(item);
      else groups.set(item.date, [item]);
    }
    return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [sheet.xpLog, sheet.checkInHistory, sheet.rawLog, sheet.story.journal, sheet.workoutLog, sheet.workoutPlan, sheet.restLog, sheet.quests, sheet.modeLog]);

  const [daysShown, setDaysShown] = useState(30);

  if (grouped.length === 0) {
    return (
      <div className="cs-panel" style={{ textAlign: 'center', padding: '1.75rem' }}>
        <p className="cs-muted" style={{ margin: 0 }}>
          No cross-domain activity logged yet.
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      {grouped.slice(0, daysShown).map(([date, dayItems]) => (
        <section key={date} className="cs-story-activity-day">
          <div className="cs-story-activity-day-head">
            <span style={{ fontWeight: 700, color: 'var(--cs-ink)' }}>{date}</span>
            <span className="cs-muted" style={{ fontSize: textSize('0.78rem') }}>
              {formatRelativeAge(date, todayIso)} · {dayItems.length}{' '}
              {dayItems.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.32rem' }}>
            {dayItems.map((item) => (
              <div key={item.id} className="cs-story-activity-row">
                <span
                  className="cs-chip"
                  style={{
                    color: item.color,
                    borderColor: `${item.color}55`,
                    flexShrink: 0,
                  }}
                >
                  {item.badge}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: 'var(--cs-ink)', fontSize: textSize('0.9rem') }}>{item.title}</div>
                  {item.detail && (
                    <div className="cs-muted" style={{ fontSize: textSize('0.76rem') }}>
                      {item.detail}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      {grouped.length > daysShown && (
        <button type="button" className="cs-btn" style={{ alignSelf: 'center' }} onClick={() => setDaysShown((n) => n + 30)}>
          Show older days ({grouped.length - daysShown} more)
        </button>
      )}
    </div>
  );
}
