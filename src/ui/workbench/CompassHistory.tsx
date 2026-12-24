import './historyPanel.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { receiptEvidence } from '../../domain/receiptEvidence';

const responseLabels = {
  pending: 'Waiting for action', archived: 'Archived', feedback: 'Feedback only',
  recorded: 'Outcome reported', acknowledged: 'Acknowledged', unverified: 'Action unverified',
};
const reviews = { pending: 'Awaiting review', reviewed: 'Reviewed', historical: 'Reviewed in the historical audit' };
const edits = {
  verified: 'Wording verified now', 'changed-or-missing': 'Wording changed or missing',
  unchecked: 'Unchecked', unavailable: 'Unavailable',
};
type Note = { at?: string | null; note?: string | null };
export interface CompassReceipt {
  id: string;
  title: string;
  response: keyof typeof responseLabels;
  relayed: boolean;
  answer: Note & { option?: string | null };
  notes: Note[];
  feedback: {
    at?: string | null;
    rating?: 'up' | 'down' | null;
    text?: string | null;
    question?: {
      title: string;
      context?: string | null;
      recommendation?: number;
      options: { label: string; effect?: string; why?: string }[];
    };
  }[];
  outcomes: {
    at?: string | null; previous: boolean; reported: string[]; reason?: string | null;
    mentions?: { id: string; stage: string }[];
    followups: { id: string; state: string }[];
  }[];
  dreaming: keyof typeof reviews;
  tickets: { id: string; stage: string }[];
  /** Work the answer started that is still to be built. Absent from an older reader. */
  planned?: string[];
  plannedEdits: { owner?: string; status: keyof typeof edits }[];
  batches: { id: string; status: string; operations: number | null }[];
  handoffs: string[];
  ownerReferences: string[];
}
type Page = { items: CompassReceipt[]; next: number | null };
interface Access {
  read: (offset: number, limit: 1, signal: AbortSignal) => Promise<Page>;
  compare: (id: string) => ReturnType<typeof receiptEvidence>;
}

function When({ at }: { at?: string | null }) {
  if (!at || !Number.isFinite(Date.parse(at))) return null;
  return <small> · <time dateTime={at}>{new Date(at).toLocaleString()}</time></small>;
}

function agreement(batch: CompassReceipt['batches'][number], compare: Access['compare']) {
  const result = batch.status === 'in-queue' ? compare(batch.id) : null;
  if (!result?.length || result.length !== batch.operations) return 'Current Sheet agreement unknown';
  const counts = result.reduce((acc, op) => {
    acc.matched += op.matches;
    acc.total += op.matches + op.different + op.missing + op.ambiguous + op.unsupported;
    return acc;
  }, { matched: 0, total: 0 });
  return counts.matched + ' of ' + counts.total + ' targets match this Sheet now';
}

function HistoryPanel({ label, children }: { label: string; children: ReactNode }) {
  const panel = useRef<HTMLDialogElement>(null);
  return <>
    <button className="cs-btn cs-history-open" type="button" aria-haspopup="dialog"
      onClick={() => panel.current?.showModal()}>{label}</button>
    <dialog className="cs-history-panel" ref={panel} aria-label={label}
      onKeyDown={event => {
        // The parent Compass reader also listens for Escape on window.
        if (event.key === 'Escape') event.stopPropagation();
      }}>
      <header>
        <button type="button" className="cs-btn" onClick={() => panel.current?.close()}>Close</button>
      </header>
      <div className="cs-history-content" tabIndex={0}>
        <h3>{label}</h3>
        {children}
      </div>
    </dialog>
  </>;
}

/** The one line under an answer: what came of its latest version, never what an earlier version did. */
export function whatCame(item: CompassReceipt): string | null {
  const now = item.outcomes.filter(o => !o.previous && (o.reported.length || o.reason));
  const latest = now[now.length - 1];
  if (!latest) return null;
  const more = latest.reported.length - 1;
  return latest.reported.length ? latest.reported[0] + (more > 0 ? ` (and ${more} more)` : '') : latest.reason ?? null;
}

export function ReceiptView({ item, compare }: { item: CompassReceipt; compare: Access['compare'] }) {
  const { answer } = item;
  const came = whatCame(item);
  return (
    <article style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
      <h3>{item.title}</h3>
      <p><strong>{responseLabels[item.response] ?? 'Unknown status'}</strong></p>
      {(answer.option || answer.note) && <p><strong>{item.relayed ? 'Relayed answer' : 'Answer'}</strong>
        <When at={answer.at} /><br />{[answer.option, answer.note].filter(Boolean).join('\n')}</p>}
      {item.notes.map((n, i) => <p key={i}><strong>Update</strong><When at={n.at} /><br />{n.note}</p>)}
      {came && <p><strong>What came of it</strong><br />{came}</p>}
      {!!item.planned?.length && <p><strong>Planned, not built yet</strong><br />{item.planned.join(' · ')}</p>}
      {item.feedback.map(({ at, rating, text, question }, i) => <section key={i}>
        <p><strong>Question feedback</strong><When at={at} /><br />
          {rating === 'down' ? 'Thumbs down ' : rating === 'up' ? 'Thumbs up ' : ''}{text}</p>
        {question?.title ? <HistoryPanel label={'At the time · ' + question.title}>
          {question.context && <p>{question.context}</p>}
          <ol>{question.options.map((option, index) => <li key={index}>
            <strong>{option.label}</strong>{index === question.recommendation && ' (recommended)'}
            {option.effect && <div>{option.effect}</div>}
            {option.why && <div>{option.why}</div>}
          </li>)}</ol>
        </HistoryPanel> : <small>Original wording unavailable</small>}
      </section>)}
      <HistoryPanel label="Details">
      <p>AI review · {reviews[item.dreaming] ?? 'Unknown'}</p>
      {item.outcomes.map((o, i) => <section key={i}>
        <strong>{o.previous ? 'Before your update' : 'Reported outcome'}</strong><When at={o.at} />
        {o.reported.map((change, j) => <p key={j}>{change}</p>)}
        {o.reason && <p>{o.reason}</p>}
        {!!o.mentions?.length && <div>
          <small>Mentioned in this report · current status only</small>
          {o.mentions.map(t => <p key={t.id}>{t.id} · {t.stage}</p>)}
        </div>}
        {o.followups.map(f => <p key={f.id}>Follow-up {f.id} · {f.state}</p>)}
      </section>)}
      {item.plannedEdits.map((e, i) => <p key={i}>{e.owner ?? 'Edit'} · {edits[e.status]}</p>)}
      {item.tickets.map(t => <p key={t.id}>Ticket {t.id} · {t.stage}</p>)}
      {item.handoffs.map(h => <p key={h}>Handoff · {h}</p>)}
      {item.batches.map(b => <p key={b.id}>Sheet · {agreement(b, compare)}<br />
        <small>Batch {b.id} · {b.status}</small></p>)}
      {!!(item.tickets.length || item.handoffs.length || item.batches.length) &&
        <small>Work records and current matches alone can’t confirm delivery.</small>}
      </HistoryPanel>
      {!!item.ownerReferences.length && <HistoryPanel label="References">
        {item.ownerReferences.map(ref => <p key={ref}>{ref}</p>)}
      </HistoryPanel>}
    </article>
  );
}

// Supply access only while the private reader is open. Closing discards the entire session.
export function CompassHistory({ access }: { access: Access | null }) {
  return access ? <Reader {...access} /> : null;
}

function Reader({ read, compare }: Access) {
  const [offset, move] = useState(0);
  const [attempt, retry] = useState(0);
  return <Entry key={offset + '/' + attempt} {...{ read, compare, offset, move }} retry={() => retry(attempt + 1)} />;
}

function Entry({ read, compare, offset, move, retry }: Access & {
  offset: number; move: (n: number) => void; retry: () => void;
}) {
  const [result, setResult] = useState<{ page: Page | null; reader: Access['read'] }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const page = await read(offset, 1, signal);
        if (!Array.isArray(page.items) || page.items.length > 1 ||
            (page.next !== null && (!page.items.length || page.next !== offset + 1))) throw Error();
        if (!signal.aborted) setResult({ page, reader: read });
      } catch {
        if (!signal.aborted) setResult({ page: null, reader: read });
      }
    }
    void load();
    return () => controller.abort();
  }, [read, offset]);
  const page = result?.reader === read ? result.page : undefined;
  return <section aria-label="Response history">
    <nav aria-label="Response navigation">
      <button type="button" disabled={!offset} onClick={() => move(offset - 1)}>Newer</button>
      <button type="button" disabled={page?.next == null} onClick={() => move(offset + 1)}>Older</button>
    </nav>
    {page === undefined ? <p role="status">Loading response…</p>
      : !page ? <p role="alert">Couldn’t read this response. <button type="button" onClick={retry}>Retry</button></p>
      : page.items.length ? <ReceiptView item={page.items[0]} compare={compare} />
      : <p>No saved response here.</p>}
  </section>;
}
