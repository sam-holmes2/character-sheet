import { textSize } from '../textSize';
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import {
  LocalDeterministicTriageAdapter,
  describeSheetOperation,
} from '../../adapters/ai';
import { makeId } from '../../domain/actions';
import { isExampleSheet } from '../../domain/exampleSheet';
import type { InboxEntry, OutlineNode, SheetOperation } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { Tooltip } from '../components/Tooltip';
import { comesFirst } from '../../domain/emergency';
import { ChatHelp } from '../chat/ChatHelp';
import { SECTION_EMBLEMS } from '../format';
import './inboxReading.css';

interface InboxBarProps {
  onChatFromEntry: (entry: InboxEntry) => void;
  onChatFromText: (text: string) => void;
}

interface ProposedTriageBatch {
  operations: SheetOperation[];
  descriptions: string[];
  matchedIndices: number[];
  summariesByIndex: Map<number, string>;
  fromOutline: boolean;
  directEntryId?: string;
}

const DRAFT_STORAGE_KEY = 'cs-inbox-outline-draft-v2';
const EXAMPLE_DRAFT_STORAGE_KEY = 'cs-inbox-outline-draft-example';
const MAX_DEPTH = 3;

function createBlankNode(depth = 0): OutlineNode {
  return { id: makeId('ol'), text: '', depth };
}

/** What a list puts in front of a line: a dash or number, and an empty tick box. A ticked box stays, so nothing finished looks new. */
const BULLET = /^\s*(?:(?:[-*•◦▪–—]|\d+[.)])\s+)?(?:(?:\[\s?\]|☐)(?:\s+|$))?/;

/**
 * Parse multi-line clipboard text (e.g. from Dynalist or Markdown) into nested bullets.
 * Returns null if the paste is single-line so ordinary inline paste stays untouched.
 */
export function parsePastedOutlineLines(
  rawText: string,
  baseDepth = 0,
  maxDepth = MAX_DEPTH,
): { text: string; depth: number }[] | null {
  if (!/[\r\n]/.test(rawText)) return null;
  const rawLines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (rawLines.length <= 1) {
    const single = rawLines[0]?.replace(BULLET, '').trim();
    return single ? [{ text: single, depth: baseDepth }] : null;
  }

  const parsed = rawLines.map((line) => {
    const indentMatch = /^([ \t]*)/.exec(line);
    const indentStr = indentMatch?.[1] ?? '';
    const indentUnits = indentStr.replace(/\t/g, '  ').length;
    const text = line.replace(BULLET, '').trim();
    return { indentUnits, text };
  }).filter((item) => item.text.length > 0);

  if (parsed.length === 0) return null;
  const minIndent = Math.min(...parsed.map((p) => p.indentUnits));

  return parsed.map((p) => {
    const relSteps = Math.round((p.indentUnits - minIndent) / 2);
    return {
      text: p.text,
      depth: Math.max(0, Math.min(maxDepth, baseDepth + relSteps)),
    };
  });
}

function loadDraftNodes(storageKey: string): OutlineNode[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [createBlankNode(0)];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [createBlankNode(0)];
    const valid = parsed.filter(
      (n): n is OutlineNode =>
        Boolean(n) &&
        typeof n === 'object' &&
        typeof (n as OutlineNode).id === 'string' &&
        typeof (n as OutlineNode).text === 'string' &&
        typeof (n as OutlineNode).depth === 'number',
    );
    return valid.length > 0 ? valid : [createBlankNode(0)];
  } catch {
    return [createBlankNode(0)];
  }
}

function formatOutlineAsText(nodes: readonly OutlineNode[]): string {
  return nodes
    .filter((n) => n.text.trim().length > 0)
    .map((n) => `${'  '.repeat(Math.max(0, n.depth))}• ${n.text.trim()}`)
    .join('\n');
}

// CS-487: Chrome sizes bullets with CSS (inboxReading.css). CS-6: measuring scrollHeight in every render's ref
// forced a layout per bullet on each app update, so a bullet the stylesheet already sizes is not measured.
function fitHeight(el: HTMLTextAreaElement) {
  if ((getComputedStyle(el) as CSSStyleDeclaration & { fieldSizing?: string }).fieldSizing === 'content') return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

export function InboxBar({ onChatFromEntry, onChatFromText }: InboxBarProps) {
  const { sheet, todayIso, submitInboxOutline, removeInboxEntry, applyOperations } = useSheetStore();
  // An unsent draft belongs to one sheet. App remounts this when the sheet swaps to or from Steve.
  const [storageKey] = useState(() => (isExampleSheet(sheet) ? EXAMPLE_DRAFT_STORAGE_KEY : DRAFT_STORAGE_KEY));
  const [nodes, setNodes] = useState<OutlineNode[]>(() => loadDraftNodes(storageKey));
  const [focusId, setFocusId] = useState<string | null>(null);
  const [proposed, setProposed] = useState<ProposedTriageBatch | null>(null);
  const [noMatchMsg, setNoMatchMsg] = useState<string | null>(null);
  const [helpWith, setHelpWith] = useState<string | null>(null);
  const inputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());

  const syncHeights = () => {
    for (const el of inputRefs.current.values()) fitHeight(el);
  };

  useEffect(() => {
    syncHeights();
  }, [nodes]);

  // CS-487: without CSS content sizing, a narrower Camp wraps bullets onto more lines than their
  // measured height shows, so re-measure whenever the outline's width changes.
  const outlinerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = outlinerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      syncHeights();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(nodes));
    } catch {
      // Ignore storage quota errors on draft persistence.
    }
  }, [nodes, storageKey]);

  useEffect(() => {
    if (!focusId) return;
    const el = inputRefs.current.get(focusId);
    if (el) {
      el.focus();
      setFocusId(null);
    }
  }, [focusId, nodes]);

  const hasOutlineText = useMemo(
    () => nodes.some((n) => n.text.trim().length > 0),
    [nodes],
  );

  const pendingEntries = useMemo(
    () => sheet.inbox.filter((e) => e.status === 'pending'),
    [sheet.inbox],
  );

  const orderedPending = useMemo(() => {
    const roots = pendingEntries.filter((e) => !e.parentId);
    const byParent = new Map<string, InboxEntry[]>();
    for (const item of pendingEntries) {
      if (!item.parentId) continue;
      const list = byParent.get(item.parentId) ?? [];
      list.push(item);
      byParent.set(item.parentId, list);
    }
    const result: InboxEntry[] = [];
    for (const root of roots) {
      result.push(root);
      const children = byParent.get(root.id);
      if (children) result.push(...children);
    }
    for (const item of pendingEntries) {
      if (item.parentId && !result.some((r) => r.id === item.id)) {
        result.push(item);
      }
    }
    return result;
  }, [pendingEntries]);

  const updateText = (id: string, text: string) => {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, text } : n)));
  };

  const adjustDepth = (idx: number, delta: number) => {
    setNodes((prev) => {
      const target = prev[idx];
      if (!target) return prev;
      const maxAllowed = idx === 0 ? 0 : Math.min(MAX_DEPTH, prev[idx - 1].depth + 1);
      const nextDepth = Math.max(0, Math.min(maxAllowed, target.depth + delta));
      if (nextDepth === target.depth) return prev;
      return prev.map((n, i) => (i === idx ? { ...n, depth: nextDepth } : n));
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>, idx: number) => {
    const node = nodes[idx];
    if (!node) return;

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const fresh = createBlankNode(node.depth);
      setNodes((prev) => {
        const next = [...prev];
        next.splice(idx + 1, 0, fresh);
        return next;
      });
      setFocusId(fresh.id);
      return;
    }

    if (e.key === 'Tab') {
      // Tab only indents when the bullet can move; otherwise it moves focus, so the outline is never a keyboard trap.
      const maxAllowed = idx === 0 ? 0 : Math.min(MAX_DEPTH, nodes[idx - 1].depth + 1);
      const canMove = e.shiftKey ? node.depth > 0 : node.depth < maxAllowed;
      if (!canMove) return;
      e.preventDefault();
      adjustDepth(idx, e.shiftKey ? -1 : 1);
      return;
    }

    if (e.key === 'Backspace' && node.text === '' && nodes.length > 1) {
      e.preventDefault();
      const prevNode = nodes[Math.max(0, idx - 1)];
      setNodes((prev) => prev.filter((_, i) => i !== idx));
      if (prevNode) setFocusId(prevNode.id);
      return;
    }

    if (e.key === 'ArrowUp' && idx > 0 && e.currentTarget.selectionStart === 0) {
      e.preventDefault();
      inputRefs.current.get(nodes[idx - 1].id)?.focus();
      return;
    }

    if (e.key === 'ArrowDown' && idx < nodes.length - 1 && e.currentTarget.selectionEnd === node.text.length) {
      e.preventDefault();
      inputRefs.current.get(nodes[idx + 1].id)?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>, idx: number) => {
    const raw = e.clipboardData.getData('text/plain');
    const parsed = parsePastedOutlineLines(raw, nodes[idx]?.depth ?? 0);
    if (!parsed || parsed.length === 0) return;

    e.preventDefault();
    const inserted: OutlineNode[] = parsed.map((p) => ({
      id: makeId('ol'),
      text: p.text,
      depth: p.depth,
    }));

    setNodes((prev) => {
      const target = prev[idx];
      const next = [...prev];
      if (target && target.text.trim() === '') {
        next.splice(idx, 1, ...inserted);
      } else {
        next.splice(idx + 1, 0, ...inserted);
      }
      return next;
    });
    setFocusId(inserted[inserted.length - 1].id);
  };

  const getContextForNode = (idx: number): string => {
    const node = nodes[idx];
    if (!node) return '';
    if (node.depth === 0) return node.text.trim();
    for (let i = idx - 1; i >= 0; i -= 1) {
      if (nodes[i].depth < node.depth && nodes[i].text.trim()) {
        return `${nodes[i].text.trim()} — ${node.text.trim()}`;
      }
    }
    return node.text.trim();
  };

  const handleSaveOutlineOnly = () => {
    if (!hasOutlineText) return;
    submitInboxOutline(nodes);
    setNodes([createBlankNode(0)]);
    setProposed(null);
    setNoMatchMsg(null);
  };

  // Help shows as soon as it is typed, and stays once the words are saved or cleared.
  useEffect(() => {
    const urgent = nodes.find((n) => comesFirst(n.text));
    if (urgent) setHelpWith(urgent.text);
  }, [nodes]);

  const previewOutlineTriage = async () => {
    if (nodes.some((n) => comesFirst(n.text))) return;
    const nonEmpty = nodes
      .map((n, idx) => ({ node: n, idx, text: n.text.trim() }))
      .filter((x) => x.text.length > 0);
    if (nonEmpty.length === 0) return;

    setNoMatchMsg(null);
    const ai = new LocalDeterministicTriageAdapter(() => todayIso);
    const operations: SheetOperation[] = [];
    const descriptions: string[] = [];
    const matchedIndices: number[] = [];
    const summariesByIndex = new Map<number, string>();
    const seenOpKeys = new Set<string>();

    for (let itemIdx = 0; itemIdx < nonEmpty.length; itemIdx += 1) {
      const { idx, text } = nonEmpty[itemIdx];
      // CS-169: roster lines ("New enemy: x") only from the bullet's own text, never parent context.
      let proposal = await ai.proposeInboxOperations(text, sheet);
      if (proposal.operations.length === 0 && nodes[idx]?.depth > 0) {
        const combined = getContextForNode(idx);
        if (combined !== text) {
          proposal = await ai.proposeSheetOperations(combined, sheet);
        }
      }

      const freshOps = proposal.operations.filter((op) => {
        const key = JSON.stringify(op);
        if (seenOpKeys.has(key)) return false;
        seenOpKeys.add(key);
        return true;
      });

      if (freshOps.length > 0) {
        for (const op of freshOps) {
          operations.push(op);
          descriptions.push(describeSheetOperation(op, sheet, todayIso));
        }
        matchedIndices.push(itemIdx);
        summariesByIndex.set(itemIdx, proposal.summary);
      }
    }

    if (operations.length === 0) {
      setProposed(null);
      setNoMatchMsg('No automatic schedule or quest diff matched — Save to Log or open Chat on the outline.');
      return;
    }

    setProposed({
      operations,
      descriptions,
      matchedIndices,
      summariesByIndex,
      fromOutline: true,
    });
  };

  const previewSavedEntryTriage = async (entry: InboxEntry) => {
    setNoMatchMsg(null);
    const ai = new LocalDeterministicTriageAdapter(() => todayIso);
    const proposal = await ai.proposeInboxOperations(entry.text, sheet);
    if (comesFirst(entry.text)) {
      setProposed(null);
      setHelpWith(entry.text);
      return;
    }
    if (proposal.operations.length === 0) {
      setProposed(null);
      setNoMatchMsg(`No automatic diff matched "${entry.text}" — open Chat to discuss.`);
      return;
    }
    setProposed({
      operations: proposal.operations,
      descriptions: proposal.operations.map((op) => describeSheetOperation(op, sheet, todayIso)),
      matchedIndices: [0],
      summariesByIndex: new Map([[0, proposal.summary]]),
      fromOutline: false,
      directEntryId: entry.id,
    });
  };

  const handleApplyProposed = () => {
    if (!proposed) return;

    if (proposed.fromOutline) {
      const created = submitInboxOutline(nodes);
      const ops: SheetOperation[] = [...proposed.operations];
      for (const itemIdx of proposed.matchedIndices) {
        const createdEntry = created[itemIdx];
        const summary = proposed.summariesByIndex.get(itemIdx);
        if (createdEntry) {
          ops.push({
            type: 'markInboxStatus',
            entryId: createdEntry.id,
            status: 'triaged',
            resolutionNote: summary,
          });
        }
      }
      applyOperations(ops, todayIso);
      setNodes([createBlankNode(0)]);
    } else if (proposed.directEntryId) {
      const summary = proposed.summariesByIndex.get(0);
      applyOperations(
        [
          ...proposed.operations,
          {
            type: 'markInboxStatus',
            entryId: proposed.directEntryId,
            status: 'triaged',
            resolutionNote: summary,
          },
        ],
        todayIso,
      );
    }

    setProposed(null);
    setNoMatchMsg(null);
  };

  const handleChatOutline = () => {
    const formatted = formatOutlineAsText(nodes);
    if (formatted) {
      onChatFromText(formatted);
    } else {
      onChatFromText('');
    }
  };

  return (
    <section className="cs-panel" aria-label="Inbox">
      <div className="cs-panel-title">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <img
            className="cs-section-emblem"
            src={SECTION_EMBLEMS.inbox}
            alt=""
          />
          <span>Inbox</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
          <Tooltip content="Talk through the whole outline in Chat">
            <button
              type="button"
              className="cs-link-action is-gold"
              onClick={handleChatOutline}
            >
              Chat
            </button>
          </Tooltip>
          <Tooltip content="Snapshot outline into immutable raw log & pending inbox">
            <button
              type="button"
              className="cs-btn"
              disabled={!hasOutlineText}
              onClick={handleSaveOutlineOnly}
              style={{ fontSize: textSize('0.76rem'), padding: '0.18rem 0.52rem' }}
            >
              Save to Log
            </button>
          </Tooltip>
          <Tooltip content="Snapshot outline & propose structured quest/schedule updates">
            <button
              type="button"
              className="cs-btn cs-btn-gold"
              disabled={!hasOutlineText}
              onClick={() => void previewOutlineTriage()}
              style={{ fontSize: textSize('0.76rem'), padding: '0.18rem 0.55rem' }}
            >
              Triage outline
            </button>
          </Tooltip>
        </div>
      </div>

      <div ref={outlinerRef} className="cs-outliner" role="list" aria-label="Editable Inbox outliner">
        {nodes.map((node, idx) => (
          <div
            key={node.id}
            role="listitem"
            className="cs-outline-row"
            style={{ paddingLeft: `${node.depth * 1.35}rem` }}
          >
            <span className="cs-outline-bullet" aria-hidden="true">
              {node.depth === 0 ? '•' : node.depth === 1 ? '◦' : '▪'}
            </span>
            <textarea
              ref={(el) => {
                if (el) {
                  inputRefs.current.set(node.id, el);
                  fitHeight(el);
                } else {
                  inputRefs.current.delete(node.id);
                }
              }}
              rows={1}
              className="cs-outline-input"
              value={node.text}
              onChange={(e) => updateText(node.id, e.target.value)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              onPaste={(e) => handlePaste(e, idx)}
              placeholder={
                idx === 0
                  ? 'Brain dump freely — or paste multi-line notes...'
                  : 'Nested or next thought...'
              }
              aria-label={`Inbox bullet ${idx + 1}`}
            />
            <div className="cs-outline-row-actions">
              {node.depth > 0 && (
                <button
                  type="button"
                  className="cs-link-action"
                  onClick={() => adjustDepth(idx, -1)}
                  title="Outdent (Shift+Tab)"
                  aria-label="Outdent bullet"
                >
                  ←
                </button>
              )}
              {idx > 0 && node.depth < MAX_DEPTH && node.depth <= nodes[idx - 1].depth && (
                <button
                  type="button"
                  className="cs-link-action"
                  onClick={() => adjustDepth(idx, 1)}
                  title="Indent (Tab)"
                  aria-label="Indent bullet"
                >
                  →
                </button>
              )}
              {node.text.trim() && (
                <button
                  type="button"
                  className="cs-link-action is-gold"
                  onClick={() => onChatFromText(getContextForNode(idx))}
                >
                  Chat
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {proposed && (
        <div className="cs-diff-preview" role="region" aria-label="Proposed triage diff">
          <div style={{ fontSize: textSize('0.82rem'), fontWeight: 700, color: 'var(--cs-quest-gold)' }}>
            Proposed Triage Updates ({proposed.operations.length})
          </div>
          <ul className="cs-diff-list">
            {proposed.descriptions.map((desc, idx) => (
              <li key={`${desc}-${idx}`}>{desc}</li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button type="button" className="cs-btn cs-btn-gold" onClick={handleApplyProposed}>
              Apply
            </button>
            <button type="button" className="cs-btn" onClick={() => setProposed(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      <ChatHelp said={helpWith ? [helpWith] : nodes.map((n) => n.text)} playerName={sheet.name} />
      {noMatchMsg && (
        <div className="cs-diff-preview" style={{ borderLeftColor: 'var(--cs-brass)' }}>
          <div className="cs-muted" style={{ fontSize: textSize('0.82rem') }}>{noMatchMsg}</div>
          <div>
            <button type="button" className="cs-btn" onClick={() => setNoMatchMsg(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {orderedPending.length > 0 && (
        <div className="cs-inbox-list">
          {orderedPending.map((entry) => (
            <div
              key={entry.id}
              className={`cs-inbox-item ${entry.parentId ? 'is-nested' : ''}`}
            >
              <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                <span>• {entry.text}</span>
              </div>
              <div className="cs-inbox-actions">
                <button
                  type="button"
                  className="cs-link-action"
                  onClick={() => void previewSavedEntryTriage(entry)}
                >
                  Triage
                </button>
                <button
                  type="button"
                  className="cs-link-action is-gold"
                  onClick={() => onChatFromEntry(entry)}
                >
                  Chat
                </button>
                <Tooltip content="Remove from Inbox (Undo available; raw log stays intact)">
                  <button
                    type="button"
                    className="cs-link-action is-danger"
                    onClick={() => removeInboxEntry(entry.id)}
                    aria-label={`Remove "${entry.text}" from Inbox`}
                  >
                    ×
                  </button>
                </Tooltip>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
