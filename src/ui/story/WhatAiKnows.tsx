import { textSize } from '../textSize';
import { useEffect, useState } from 'react';
import type { ModelReadResponse, ModelReadSection } from '../../domain/storyBridge';
import { MarkdownText } from './MarkdownText';
import { useCapabilities } from '../capabilities';
import { useOneAtATime } from '../components/useOneAtATime';

/**
 * CS-34 Zero-Drift: exactly what a fresh chat reads about the user, with a Flag on every section
 * that raises a `flag` card naming the source. The private add-on supplies the files, their names
 * and the words about them; without it the Story tab never offers this view.
 */
export function WhatAiKnows() {
  const caps = useCapabilities();
  const [data, setData] = useState<ModelReadResponse | null | 'off'>(null);
  useEffect(() => {
    if (!caps.storySources) {
      setData('off');
      return;
    }
    let live = true;
    fetch('/__story-sources/model-read', { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
      .then((r) => (r.ok ? (r.json() as Promise<ModelReadResponse>) : null))
      .then((d) => live && setData(d?.ok ? d : 'off'))
      .catch(() => live && setData('off'));
    return () => {
      live = false;
    };
  }, [caps.storySources]);

  if (data === null) return <div className="cs-muted">Loading what AI knows…</div>;
  if (data === 'off')
    return (
      <div className="cs-panel" style={{ padding: '1rem' }}>
        <p className="cs-muted" style={{ margin: 0 }}>
          This did not load. Close it and try again.
        </p>
      </div>
    );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }} data-testid="what-ai-knows">
      <p className="cs-muted" style={{ margin: 0, fontSize: textSize('0.8rem') }}>
        This is what a fresh chat sees. If anything is off, Flag it: a card goes to your queue naming the exact file and section, and the fix
        is made there.
      </p>
      {data.files.map((g) => {
        const sections = data.sections.filter((s) => s.path === g.path);
        return (
          <section key={g.path}>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, color: 'var(--cs-quest-gold)' }}>{g.title ?? g.path}</h3>
              <code className="cs-muted" style={{ fontSize: textSize('0.72rem') }}>
                {g.path}
              </code>
              {g.modifiedAt && (
                <span className="cs-muted" style={{ fontSize: textSize('0.72rem') }}>
                  updated {new Date(g.modifiedAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <div className="cs-muted" style={{ fontSize: textSize('0.74rem'), marginBottom: '0.35rem' }}>
              {g.blurb}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {sections.map((s) => (
                <KnownSection key={s.heading} section={s} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function KnownSection({ section }: { section: ModelReadSection }) {
  const caps = useCapabilities();
  const [open, setOpen] = useState(section.highlight);
  const [flagging, setFlagging] = useState(false);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const once = useOneAtATime();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async () => {
    if (!note.trim() || !caps.cards) return;
    setStatus(null);
    setSending(true);
    const res = await fetch('/__cards', {
      signal: AbortSignal.timeout(30_000),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'flag', path: section.path, heading: section.heading, note }),
    })
      .then((r) => r.json() as Promise<{ ok: boolean; id?: string; result?: string }>)
      .catch(() => null);
    setSending(false);
    if (res?.ok) {
      setStatus({ ok: true, text: res.result === 'refreshed' ? 'Updated your open flag card.' : 'Flag card raised in your queue.' });
      setFlagging(false);
      setNote('');
    } else {
      setStatus({ ok: false, text: 'The card was not created. Try again, or say it in a chat.' });
    }
  };

  return (
    <article
      className="cs-story-entry"
      style={{ display: 'block', borderLeft: `2px solid ${section.highlight ? 'var(--cs-quest-gold)' : 'rgba(158, 202, 232, 0.5)'}`, paddingLeft: '0.6rem' }}
      data-testid="known-section"
    >
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--cs-ink)', fontWeight: 700, font: 'inherit', textAlign: 'left' }}
        >
          {open ? '▾' : '▸'} {section.heading}
        </button>
        <button type="button" className="cs-btn" style={{ fontSize: textSize('0.72rem') }} onClick={() => setFlagging((v) => !v)} data-testid="flag-section">
          {flagging ? 'Cancel' : 'Flag / Correct'}
        </button>
      </div>
      {open && (
        <div data-sensitive="">
          <MarkdownText className="cs-story-entry-prose" text={section.body} />
        </div>
      )}
      {flagging && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginTop: '0.35rem' }}>
          <textarea
            className="cs-textarea"
            rows={3}
            placeholder="What's wrong or missing, in your words"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="flag-note"
          />
          <button type="button" className="cs-btn cs-btn-gold" style={{ alignSelf: 'flex-end' }} disabled={!note.trim() || sending} onClick={() => void once(send)} data-testid="flag-send">
            {sending ? 'Sending…' : 'Send flag'}
          </button>
        </div>
      )}
      {status && (
        <div style={{ fontSize: textSize('0.76rem'), color: status.ok ? '#7fc26b' : '#f08b78', marginTop: '0.25rem' }} data-testid="flag-status">
          {status.text}
        </div>
      )}
    </article>
  );
}
