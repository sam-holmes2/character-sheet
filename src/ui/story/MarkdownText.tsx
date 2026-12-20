import type { ReactNode } from 'react';

/**
 * Tiny, safe Markdown renderer for journal prose: headings, blockquotes, lists, bold, italic, code.
 * Builds React elements only (text is escaped by React); never injects HTML.
 */

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'para'; lines: string[] };

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const QUOTE_RE = /^>\s?(.*)$/;
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*\d+[.)]\s+(.*)$/;

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const last = blocks.at(-1);
    if (!line.trim()) {
      blocks.push({ kind: 'para', lines: [] });
      continue;
    }
    const h = HEADING_RE.exec(line);
    if (h) {
      blocks.push({ kind: 'heading', level: h[1].length, text: h[2].replace(/\s#+\s*$/, '') });
      continue;
    }
    const q = QUOTE_RE.exec(line);
    if (q) {
      if (last?.kind === 'quote') last.lines.push(q[1]);
      else blocks.push({ kind: 'quote', lines: [q[1]] });
      continue;
    }
    const ul = UL_RE.exec(line);
    const ol = ul ? null : OL_RE.exec(line);
    if (ul || ol) {
      const ordered = !!ol;
      const text = (ul ?? ol)![1];
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(text);
      else blocks.push({ kind: 'list', ordered, items: [text] });
      continue;
    }
    if (last?.kind === 'para' && last.lines.length) last.lines.push(line);
    else blocks.push({ kind: 'para', lines: [line] });
  }
  return blocks.filter((b) => b.kind !== 'para' || b.lines.length > 0);
}

const INLINE_RE = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`)/g;

export function renderInline(text: string): ReactNode[] {
  return text.split(INLINE_RE).map((part, i) => {
    if (!part) return null;
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__')))
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.length > 2 && ((part.startsWith('*') && part.endsWith('*')) || (part.startsWith('_') && part.endsWith('_'))))
      return <em key={i}>{part.slice(1, -1)}</em>;
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    return part;
  });
}

const HEADING_SIZE = ['1.1rem', '1rem', '0.95rem', '0.9rem', '0.88rem', '0.86rem'];

export function MarkdownText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className}>
      {parseBlocks(text).map((b, i) => {
        switch (b.kind) {
          case 'heading':
            return (
              <div key={i} role="heading" aria-level={b.level} style={{ fontWeight: 700, fontSize: HEADING_SIZE[b.level - 1], margin: '0.45rem 0 0.2rem', color: 'var(--cs-ink)' }}>
                {renderInline(b.text)}
              </div>
            );
          case 'quote':
            return (
              <blockquote key={i} style={{ margin: '0.35rem 0', padding: '0.1rem 0 0.1rem 0.7rem', borderLeft: '2px solid var(--cs-border)', fontStyle: 'italic' }}>
                {b.lines.map((l, j) => (
                  <div key={j}>{renderInline(l)}</div>
                ))}
              </blockquote>
            );
          case 'list': {
            const items = b.items.map((it, j) => <li key={j}>{renderInline(it)}</li>);
            const style = { margin: '0.3rem 0', paddingLeft: '1.3rem' };
            return b.ordered ? <ol key={i} style={style}>{items}</ol> : <ul key={i} style={style}>{items}</ul>;
          }
          case 'para':
            return (
              <p key={i} style={{ margin: '0.3rem 0' }}>
                {b.lines.map((l, j) => (
                  <span key={j}>
                    {j > 0 && <br />}
                    {renderInline(l)}
                  </span>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
