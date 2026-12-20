import { useEffect, useState } from 'react';
import type { ModelReadResponse, ModelReadSection } from '../../domain/storyBridge';
import { MarkdownText } from './MarkdownText';
import { useCapabilities } from '../capabilities';

/**
 * CS-34 Zero-Drift: exactly what a fresh chat reads about the user (TELOS.md and the newest
 * OBSERVATIONS.md entries), straight from the local vault, with a Flag on every section that
 * raises a `flag` card naming the source so the fix lands at the canonical file.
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
    fetch('/__story-sources/model-read', { cache: 'no-store' })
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
          What AI Knows reads your local TELOS.md and OBSERVATIONS.md files from the Mac dev server (127.0.0.1) and is not available here.
        </p>
      </div>
    );

  const groups: { path: ModelReadSection['path']; title: string; blurb: string }[] = [
    { path: 'TELOS.md', title: 'TELOS', blurb: 'Your own words. Every local chat loads this first.' },
    { path: 'AISB/OBSERVATIONS.md', title: 'Newest observations', blurb: 'Dated AI observations, subordinate to TELOS.' },
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }} data-testid="what-ai-knows">
      <p className="cs-muted" style={{ margin: 0, fontSize: '0.8rem' }}>
        This is what a fresh chat sees. If anything is off, Flag it: a card goes to your queue naming the exact file and section, and the fix
        is made there.
      </p>
      {groups.map((g) => {
        const file = data.files.find((f) => f.path === g.path);
        const sections = data.sections.filter((s) => s.path === g.path);
        return (
          <section key={g.path}>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, color: 'var(--cs-quest-gold)' }}>{g.title}</h3>
              <code className="cs-muted" style={{ fontSize: '0.72rem' }}>
                {g.path}
              </code>
              {file?.modifiedAt && (
                <span className="cs-muted" style={{ fontSize: '0.72rem' }}>
                  updated {new Date(file.modifiedAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <div className="cs-muted" style={{ fontSize: '0.74rem', marginBottom: '0.35rem' }}>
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
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async () => {
    if (!note.trim() || !caps.cards) return;
    setStatus(null);
    const res = await fetch('/__cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'flag', path: section.path, heading: section.heading, note }),
    })
      .then((r) => r.json() as Promise<{ ok: boolean; id?: string; result?: string }>)
      .catch(() => null);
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
        <button type="button" className="cs-btn" style={{ fontSize: '0.72rem' }} onClick={() => setFlagging((v) => !v)} data-testid="flag-section">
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
          <button type="button" className="cs-btn cs-btn-gold" style={{ alignSelf: 'flex-end' }} disabled={!note.trim()} onClick={() => void send()} data-testid="flag-send">
            Send flag
          </button>
        </div>
      )}
      {status && (
        <div style={{ fontSize: '0.76rem', color: status.ok ? '#7fc26b' : '#f08b78', marginTop: '0.25rem' }} data-testid="flag-status">
          {status.text}
        </div>
      )}
    </article>
  );
}
