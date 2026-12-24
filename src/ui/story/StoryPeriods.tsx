import { textSize } from '../textSize';
import { useEffect, useMemo, useState } from 'react';
import { formatMinutes, periodActivity, type PeriodActivity } from '../../domain/periodActivity';
import {
  periodBounds,
  type MibQuote,
  type PeriodGranularity,
  type StoryPeriodSummary,
  type StorySnippetResponse,
  type StorySummaryResponse,
} from '../../domain/storyBridge';
import type { JournalEntry } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { parsePeriodChapter } from './journalPeriods';
import { MarkdownText } from './MarkdownText';
import { getCapabilities, useCapabilities } from '../capabilities';
import { useOneAtATime } from '../components/useOneAtATime';

/** Loopback bridge state: `off` on the public build or phone, where local plugin sources are not reachable. */
type Bridge = { state: 'loading' } | { state: 'off' } | { state: 'ok'; data: StorySummaryResponse };

let summaryCache: Promise<StorySummaryResponse | null> | null = null;

export function fetchStorySummary(force = false): Promise<StorySummaryResponse | null> {
  if (!summaryCache || force) {
    const asked = fetch('/__story-sources/summary?limit=200&indexLimit=0', { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
      .then((r) => (r.ok ? (r.json() as Promise<StorySummaryResponse>) : null))
      .then((d) => (d && d.ok && Array.isArray(d.periods) ? d : null))
      .catch(() => null);
    summaryCache = asked;
    // A failure is not kept, so the next look asks again.
    void asked.then((d) => {
      if (!d && summaryCache === asked) summaryCache = null;
    });
  }
  return summaryCache;
}

function useStoryBridge(): Bridge {
  const caps = useCapabilities();
  const [bridge, setBridge] = useState<Bridge>({ state: 'off' });
  useEffect(() => {
    if (!caps.storySources) {
      setBridge({ state: 'off' });
      return;
    }
    let live = true;
    setBridge({ state: 'loading' });
    void fetchStorySummary().then((d) => live && setBridge(d ? { state: 'ok', data: d } : { state: 'off' }));
    return () => {
      live = false;
    };
  }, [caps.storySources]);
  return bridge;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

export function periodTitle(p: { key: string; granularity: PeriodGranularity; start: string; end: string }): string {
  const y = p.key.slice(0, 4);
  if (p.granularity === 'week') return `Week ${Number(p.key.slice(6))} · ${dayLabel(p.start)} to ${dayLabel(p.end)} ${p.end.slice(0, 4)}`;
  if (p.granularity === 'month') return `${MONTHS[Number(p.key.slice(5, 7)) - 1]} ${y}`;
  if (p.granularity === 'quarter') return `${p.key.slice(5)} ${y} · ${dayLabel(p.start)} to ${dayLabel(p.end)}`;
  return y;
}

interface PeriodView {
  key: string;
  granularity: PeriodGranularity;
  start: string;
  end: string;
  /** `none`: no account yet; the card still shows what CS tracked in those dates. */
  status: 'confirmed' | 'draft' | 'none';
  /** Narrative from the sheet (confirmed Story summary) or the bridge account. */
  narrative: string | null;
  bridge: StoryPeriodSummary | null;
}

const SCALE_OF: Record<string, PeriodGranularity> = { week: 'week', month: 'month', year: 'year' };

/** Merges confirmed Story summaries in the sheet with bridge accounts and drafts for one granularity. */
export function mergePeriods(journal: readonly JournalEntry[], bridgePeriods: readonly StoryPeriodSummary[], g: PeriodGranularity): PeriodView[] {
  const out = new Map<string, PeriodView>();
  // Quarters and years without an account yet still get a card for every span the journal covers.
  if (g === 'quarter' || g === 'year') {
    for (const e of journal) {
      if (!/^\d{4}-\d{2}/.test(e.date)) continue;
      const key = g === 'year' ? e.date.slice(0, 4) : `${e.date.slice(0, 4)}-Q${Math.ceil(Number(e.date.slice(5, 7)) / 3)}`;
      const b = periodBounds(key);
      if (b && !out.has(key)) out.set(key, { key, granularity: g, ...b, status: 'none', narrative: null, bridge: null });
    }
  }
  for (const e of journal) {
    const ref = parsePeriodChapter(e);
    if (!ref || SCALE_OF[ref.scale] !== g) continue;
    const b = periodBounds(ref.key);
    if (!b) continue;
    out.set(ref.key, { key: ref.key, granularity: g, ...b, status: 'confirmed', narrative: e.text, bridge: out.get(ref.key)?.bridge ?? null });
  }
  for (const p of bridgePeriods) {
    if (p.granularity !== g) continue;
    const existing = out.get(p.key);
    if (existing && existing.status !== 'none') existing.bridge = p;
    else out.set(p.key, { key: p.key, granularity: g, start: p.start, end: p.end, status: p.status, narrative: null, bridge: p });
  }
  return [...out.values()].sort((a, b) => b.start.localeCompare(a.start));
}

/** Chapters that turn a Reflection into a summary (`parsePeriodChapter`). */
const CHAPTER_EXAMPLE = { week: '2026-W12', month: '2026-03', year: '2026' } as const;

export function StoryPeriods({ granularity }: { granularity: PeriodGranularity }) {
  const { sheet } = useSheetStore();
  const caps = useCapabilities();
  const bridge = useStoryBridge();
  const periods = useMemo(
    () => mergePeriods(sheet.story.journal, bridge.state === 'ok' ? bridge.data.periods : [], granularity),
    [sheet.story.journal, bridge, granularity],
  );
  const [shown, setShown] = useState(12);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }} data-testid="story-periods">
      {caps.storySources && bridge.state === 'off' && (
        <div className="cs-muted" style={{ fontSize: textSize('0.78rem') }}>
          Drafts did not load. Showing confirmed summaries only.
        </div>
      )}
      {bridge.state === 'loading' && <div className="cs-muted" style={{ fontSize: textSize('0.78rem') }}>Loading period accounts…</div>}
      {periods.length === 0 && bridge.state !== 'loading' && (
        <div className="cs-panel" style={{ textAlign: 'center', padding: '1.5rem' }}>
          <p className="cs-muted" style={{ margin: 0 }}>
            No {granularity} summaries yet.{granularity !== 'quarter' && ` To add one, record a Reflection with the chapter “${granularity}:${CHAPTER_EXAMPLE[granularity]}”.`}
          </p>
        </div>
      )}
      {periods.slice(0, shown).map((p) => (
        <PeriodCard key={`${p.granularity}:${p.key}`} period={p} />
      ))}
      {periods.length > shown && (
        <button type="button" className="cs-btn" onClick={() => setShown((n) => n + 12)} style={{ alignSelf: 'center' }}>
          Show older ({periods.length - shown} more)
        </button>
      )}
    </div>
  );
}

const CARD_STYLE: React.CSSProperties = {
  border: '1px solid rgba(124, 182, 217, 0.3)',
  background: 'rgba(124, 182, 217, 0.05)',
  borderRadius: 10,
  padding: '0.7rem 0.85rem',
};

function StatusBadge({ status }: { status: PeriodView['status'] }) {
  const c =
    status === 'confirmed'
      ? { color: '#7fc26b', label: 'Confirmed' }
      : status === 'draft'
        ? { color: '#e8c468', label: 'Draft' }
        : { color: '#9a9080', label: 'No summary yet' };
  return (
    <span className="cs-chip" style={{ color: c.color, borderColor: `${c.color}66`, background: `${c.color}14` }} data-testid={`period-status-${status}`}>
      {c.label}
    </span>
  );
}

function PeriodCard({ period }: { period: PeriodView }) {
  const { sheet } = useSheetStore();
  const activity = useMemo(() => periodActivity(sheet, period.start, period.end), [sheet, period.start, period.end]);
  const b = period.bridge;
  const [coverageOpen, setCoverageOpen] = useState(false);
  return (
    <article style={CARD_STYLE} data-testid="story-period-card">
      <header style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
        <strong style={{ color: 'var(--cs-ink)' }}>{periodTitle(period)}</strong>
        {b?.title && <span className="cs-muted" style={{ fontStyle: 'italic' }}>“{b.title}”</span>}
        <StatusBadge status={period.status} />
        {b?.origin === 'story-draft' && <span className="cs-chip">hand-written draft</span>}
        {b?.coverage && (
          <button type="button" className="cs-btn" style={{ fontSize: textSize('0.72rem'), padding: '0.05rem 0.45rem' }} onClick={() => setCoverageOpen((v) => !v)}>
            {coverageOpen ? 'Hide coverage' : 'Coverage'}
          </button>
        )}
      </header>
      {coverageOpen && b?.coverage && (
        <p className="cs-muted" style={{ fontSize: textSize('0.76rem'), margin: '0 0 0.4rem' }}>
          {b.coverage}
        </p>
      )}

      {period.narrative && <MarkdownText className="cs-story-entry-prose" text={period.narrative} />}
      {b && (!period.narrative || b.paragraphs.length > 0) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginTop: period.narrative ? '0.5rem' : 0 }}>
          {period.narrative && b.paragraphs.length > 0 && (
            <div style={{ fontSize: textSize('0.7rem'), textTransform: 'uppercase', letterSpacing: '0.07em', color: '#e8c468', fontWeight: 700 }}>
              Local journal account (draft, attributed)
            </div>
          )}
          {b.paragraphs.map((para, i) => (
            <div key={i}>
              <p style={{ margin: 0, color: 'var(--cs-ink)', lineHeight: 1.5 }}>{para.text}</p>
              {para.quotes.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', marginTop: '0.3rem' }}>
                  {para.quotes.map((qi) => (b.quotes[qi] ? <MibQuoteView key={qi} quote={b.quotes[qi]!} /> : null))}
                </div>
              )}
            </div>
          ))}
          {/* Quotes not tied to a paragraph (mibQuotes) */}
          {b.quotes
            .map((q, i) => ({ q, i }))
            .filter(({ i }) => !b.paragraphs.some((p) => p.quotes.includes(i)))
            .map(({ q, i }) => (
              <MibQuoteView key={`x${i}`} quote={q} />
            ))}
        </div>
      )}

      <ObjectiveSubjective activity={activity} />
    </article>
  );
}

function MibQuoteView({ quote }: { quote: MibQuote }) {
  const [open, setOpen] = useState(false);
  const [snippet, setSnippet] = useState<StorySnippetResponse | null>(null);
  const [full, setFull] = useState<{ lines: string[]; next: number | null; total: number } | null>(null);
  const once = useOneAtATime();
  const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');

  const load = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (snippet?.ok) return;
    setSnippet(null);
    if (!(await getCapabilities()).storySources) {
      setSnippet({ ok: false, error: 'Source not reachable from here' });
      return;
    }
    const q = new URLSearchParams({ path: quote.path, quote: quote.quote, context: '12' });
    if (quote.turnId) q.set('turn', quote.turnId);
    if (quote.line) q.set('line', String(quote.line));
    const res = await fetch(`/__story-sources/snippet?${q}`, { signal: AbortSignal.timeout(30_000) }).then((r) => r.json() as Promise<StorySnippetResponse>).catch(() => null);
    setSnippet(res ?? { ok: false, error: 'Source not reachable from here' });
  };

  const loadFull = async (offset: number) => {
    if (!(await getCapabilities()).storySources) return;
    setMore('loading');
    const q = new URLSearchParams({ path: quote.path, full: '1', offset: String(offset), limit: '200' });
    const res = await fetch(`/__story-sources/snippet?${q}`, { signal: AbortSignal.timeout(30_000) }).then((r) => r.json() as Promise<StorySnippetResponse>).catch(() => null);
    setMore(res?.ok && res.lines ? 'idle' : 'failed');
    if (!res?.ok || !res.lines) return;
    setFull((cur) => ({ lines: [...(offset > 1 ? (cur?.lines ?? []) : []), ...res.lines!], next: res.nextOffset ?? null, total: res.totalLines ?? 0 }));
  };

  return (
    <div style={{ borderLeft: '2px solid rgba(232, 196, 104, 0.6)', paddingLeft: '0.55rem' }}>
      <button
        type="button"
        onClick={() => void load()}
        data-testid="mib-quote"
        style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', color: 'var(--cs-ink)', font: 'inherit' }}
        title="Show the surrounding conversation"
      >
        <span data-sensitive="" style={{ fontStyle: 'italic' }}>“{quote.quote}”</span>{' '}
        <span className="cs-chip" style={{ fontSize: textSize('0.68rem') }}>
          {quote.date} · {quote.path.split('/')[1] ?? 'source'}
        </span>
      </button>
      {open && (
        <div style={{ marginTop: '0.3rem' }} data-testid="mib-snippet">
          {!snippet && <div className="cs-muted" style={{ fontSize: textSize('0.75rem') }}>Loading source…</div>}
          {snippet && !snippet.ok && <div className="cs-muted" style={{ fontSize: textSize('0.75rem') }}>{snippet.error}</div>}
          {snippet?.ok && snippet.lines && !full && (
            <SourceLines lines={snippet.lines} startLine={snippet.startLine ?? 1} matchLine={snippet.matchLine ?? null} />
          )}
          {full && <SourceLines lines={full.lines} startLine={1} matchLine={snippet?.matchLine ?? null} tall />}
          {snippet?.ok && (
            <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.3rem', alignItems: 'center', flexWrap: 'wrap' }}>
              {!full ? (
                <button type="button" className="cs-btn" style={{ fontSize: textSize('0.72rem') }} disabled={more === 'loading'} onClick={() => void once(() => loadFull(1))}>
                  {more === 'loading' ? 'Loading…' : 'Open full source'}
                </button>
              ) : (
                <>
                  {full.next && (
                    <button type="button" className="cs-btn" style={{ fontSize: textSize('0.72rem') }} disabled={more === 'loading'} onClick={() => void once(() => loadFull(full.next!))}>
                      {more === 'loading' ? 'Loading…' : `Load more (${full.lines.length} of ${full.total} lines)`}
                    </button>
                  )}
                  <button type="button" className="cs-btn" style={{ fontSize: textSize('0.72rem') }} onClick={() => setFull(null)}>
                    Back to quote
                  </button>
                </>
              )}
              {more === 'failed' && <span role="alert">That did not load. Try again.</span>}
              <code className="cs-muted" style={{ fontSize: textSize('0.68rem') }}>
                {quote.path}
              </code>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SourceLines({ lines, startLine, matchLine, tall }: { lines: string[]; startLine: number; matchLine: number | null; tall?: boolean }) {
  return (
    <pre
      data-sensitive=""
      style={{
        margin: 0,
        maxHeight: tall ? 420 : 260,
        overflow: 'auto',
        whiteSpace: 'pre-wrap',
        fontSize: textSize('0.74rem'),
        lineHeight: 1.45,
        background: 'rgba(0,0,0,0.25)',
        borderRadius: 6,
        padding: '0.4rem 0.55rem',
      }}
    >
      {lines.map((l, i) => {
        const n = startLine + i;
        return (
          <div key={n} style={n === matchLine ? { background: 'rgba(232, 196, 104, 0.18)' } : undefined}>
            <span className="cs-muted" style={{ userSelect: 'none', display: 'inline-block', width: '3.2em' }}>
              {n}
            </span>
            {l}
          </div>
        );
      })}
    </pre>
  );
}

export function ObjectiveSubjective({ activity }: { activity: PeriodActivity }) {
  const o = activity.objective;
  const s = activity.subjective;
  const hasObjective = o.modeMinutes.length > 0 || o.workouts > 0 || o.restMinutes > 0 || o.questCompletions > 0 || o.events.length > 0;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem', marginTop: '0.6rem' }} data-testid="objective-subjective">
      <section>
        <div style={{ fontSize: textSize('0.7rem'), textTransform: 'uppercase', letterSpacing: '0.07em', color: '#d4a948', fontWeight: 700 }}>Objective</div>
        {!hasObjective ? (
          <div className="cs-muted" style={{ fontSize: textSize('0.76rem') }}>Nothing tracked in CS for these dates.</div>
        ) : (
          <ul style={{ margin: '0.2rem 0 0', paddingLeft: '1rem', fontSize: textSize('0.8rem'), lineHeight: 1.5 }}>
            {o.modeMinutes.length > 0 && (
              <li>
                Time: {o.modeMinutes.slice(0, 5).map((m) => `${m.mode} ${formatMinutes(m.minutes)}`).join(' · ')}
              </li>
            )}
            {o.workouts > 0 && <li>Workouts: {o.workouts}</li>}
            {o.restMinutes > 0 && <li>Rest sessions: {formatMinutes(o.restMinutes)}</li>}
            {o.questCompletions > 0 && (
              <li>
                Quests done: {o.questCompletions} ({o.questsCompleted.slice(0, 4).map((q) => (q.count > 1 ? `${q.title} ×${q.count}` : q.title)).join(', ')}
                {o.questsCompleted.length > 4 ? ', …' : ''})
              </li>
            )}
            {o.events.length > 0 && (
              <li>
                Events: {o.events.slice(0, 4).map((e) => e.title).join(' · ')}
                {o.events.length > 4 ? ` · +${o.events.length - 4}` : ''}
              </li>
            )}
          </ul>
        )}
      </section>
      <section>
        <div style={{ fontSize: textSize('0.7rem'), textTransform: 'uppercase', letterSpacing: '0.07em', color: '#9ecae8', fontWeight: 700 }}>
          Subjective{s.checkIns ? ` · ${s.checkIns} Check-in${s.checkIns === 1 ? '' : 's'}` : ''}
        </div>
        {s.checkIns === 0 ? (
          <div className="cs-muted" style={{ fontSize: textSize('0.76rem') }}>No Check-ins in these dates.</div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.2rem' }}>
              {s.elements.map((el) => (
                <span key={el.id} style={{ fontSize: textSize('0.8rem') }}>
                  <span style={{ color: el.color, fontWeight: 700 }}>{el.label}</span> {el.mean ?? '—'}
                </span>
              ))}
            </div>
            {s.notes.slice(0, 3).map((n) => (
              <div key={n.date + n.note.slice(0, 12)} className="cs-muted" style={{ fontSize: textSize('0.76rem'), marginTop: '0.2rem' }} data-sensitive="">
                {n.date}: {n.note}
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  );
}

/** Today / Day rollup: objective activity and Check-ins for one day, plus that day's entries. */
export function StoryDay() {
  const { sheet, todayIso } = useSheetStore();
  const [day, setDay] = useState(todayIso);
  const activity = useMemo(() => periodActivity(sheet, day, day), [sheet, day]);
  const entries = sheet.story.journal.filter((e) => e.date === day && !parsePeriodChapter(e));
  return (
    <div style={CARD_STYLE} data-testid="story-day">
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ color: 'var(--cs-ink)' }}>{day === todayIso ? 'Today' : day}</strong>
        <input type="date" className="cs-input" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} style={{ padding: '0.2rem 0.4rem', fontSize: textSize('0.8rem') }} />
        {day !== todayIso && (
          <button type="button" className="cs-btn" onClick={() => setDay(todayIso)}>
            Today
          </button>
        )}
      </div>
      <ObjectiveSubjective activity={activity} />
      {entries.length > 0 && (
        <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
          {entries.map((e) => (
            <MarkdownText key={e.id} className="cs-story-entry-prose" text={e.text} />
          ))}
        </div>
      )}
    </div>
  );
}
