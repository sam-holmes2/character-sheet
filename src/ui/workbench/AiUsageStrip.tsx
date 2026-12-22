import { useEffect, useRef, useState } from 'react';
import { batteryScale, type AiUsageEntry } from '../../adapters/aiUsage';
import type React from 'react';
import { Tooltip } from '../components/Tooltip';
import { useEscapeClose } from '../components/useEscapeClose';
import { useCapabilities } from '../capabilities';

const POLL_MS = 60_000;
const AI_USAGE_TTL_MS = 30_000;
let aiUsageCache: { atMs: number; entries: AiUsageEntry[] } | null = null;
let aiUsageInflight: Promise<AiUsageEntry[]> | null = null;

async function fetchAiUsageCached(force = false): Promise<AiUsageEntry[]> {
  if (!force && aiUsageCache && Date.now() - aiUsageCache.atMs < AI_USAGE_TTL_MS) {
    return aiUsageCache.entries;
  }
  if (aiUsageInflight) return aiUsageInflight;
  const job = (async () => {
    try {
      const response = await fetch('/__local-ai-usage.json', { cache: 'no-store', signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error('Usage unavailable');
      const body = (await response.json()) as {
        entries?: AiUsageEntry[];
      };
      const entries = body.entries ?? [];
      aiUsageCache = { atMs: Date.now(), entries };
      return entries;
    } catch {
      const previous = aiUsageCache;
      const entries = previous?.entries.map(e => ({ ...e, status: 'stale' as const, reason: 'Refresh failed' })) ?? [];
      aiUsageCache = { entries, atMs: 0 };
      return entries;
    } finally {
      aiUsageInflight = null;
    }
  })();
  aiUsageInflight = job;
  return job;
}

function until(iso: string | null): string {
  if (!iso) return 'unknown';
  const mins = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${mins % 60}m` : `${mins}m`;
}

function useAiUsage(pollMs: number | null, enabled: boolean): AiUsageEntry[] {
  const [entries, setEntries] = useState<AiUsageEntry[]>(() => aiUsageCache?.entries ?? []);
  useEffect(() => {
    // The capability probe is the only gate: no capability, no usage request.
    if (!enabled) return;
    let cancelled = false;
    const poll = async (force: boolean) => {
      const next = await fetchAiUsageCached(force);
      if (!cancelled) setEntries(next);
    };
    const refresh = () => { if (!document.hidden) void poll(false); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    void poll(false);
    const id = pollMs ? setInterval(refresh, pollMs) : null;
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      if (id) clearInterval(id);
    };
  }, [enabled, pollMs]);
  return enabled ? entries : [];
}

/** Headroom left (100% = untouched) as a battery reading. */
const left = (used: number | null) => (used === null ? null : 100 - used);
const shownLeft = (used: number | null) => (used === null ? '?' : `${100 - used}%`);

function credits(e: AiUsageEntry) {
  return e.credits == null ? 'credits unknown' : e.credits.toLocaleString('en-GB', { maximumFractionDigits: 2 }) + ' credits';
}

function description(e: AiUsageEntry) {
  const parts = [e.label === 'Codex' ? 'ChatGPT ' + (e.plan ?? '') : 'Claude ' + e.label];
  if (e.fiveHourUsed != null) parts.push('5h ' + shownLeft(e.fiveHourUsed) + ' left, resets in ' + until(e.fiveHourReset));
  parts.push('Week ' + shownLeft(e.weekUsed) + ' left, resets in ' + until(e.weekReset));
  if (e.label === 'Codex') parts.push(credits(e), creditScaleLabel(e.credits));
  if (e.ageSec != null && e.status !== 'stale') parts.push('Source age at refresh ' + e.ageSec + 's');
  if (e.status === 'stale') parts.push('Stale or unavailable');
  if (e.reason) parts.push(e.reason);
  return parts.join(' · ');
}

/** `compact` is the phone row by sync: same readings, equal-size batteries, window captions instead of reset times, credits left to the tooltip and Stats. */
export function AiUsageStrip({ compact = false }: { compact?: boolean }) {
  const caps = useCapabilities();
  const entries = useAiUsage(POLL_MS, caps.aiUsage);
  if (!caps.aiUsage || entries.length === 0) return null;
  return (
    <div className={compact ? 'cs-ai-usage is-compact' : 'cs-ai-usage'} style={{ gap: compact ? 4 : 2 }} aria-label="AI usage left" data-sensitive-exempt="" data-testid="ai-usage-strip">
      {entries.map(e => (
        <Tooltip key={e.id} content={description(e)}>
          <span
            className={`cs-ai-usage-item is-${e.status} is-${e.id}`}
            style={{ '--batt-scale': compact ? 1 : batteryScale(e.label) } as React.CSSProperties}
            tabIndex={0}
            aria-label={e.label + ': ' + description(e)}
          >
            <span className="cs-ai-usage-label">{e.label}</span>
            {e.fiveHourUsed != null && <Battery used={e.fiveHourUsed} resetIso={e.fiveHourReset} window="5h" compact={compact} />}
            <Battery used={e.weekUsed} resetIso={e.weekReset} window="week" compact={compact} />
            {e.label === 'Codex' && !compact && <CreditBattery balance={e.credits} />}
            {e.status === 'stale' && <span>Stale</span>}
          </span>
        </Tooltip>
      ))}
    </div>
  );
}

// The reader reports an absolute balance without a plan maximum.
function creditScale(balance?: number | null) {
  return Math.max(1, Math.ceil((balance ?? 0) / 50_000)) * 50_000;
}

function creditScaleLabel(balance?: number | null) {
  return 'Credit display scale 0–' + creditScale(balance).toLocaleString('en-GB');
}

function CreditBattery({ balance }: { balance?: number | null }) {
  const scale = creditScale(balance);
  const amount = balance == null ? '?' : balance > 0 && balance < 1 ? '<1' : Math.floor(balance).toLocaleString('en-GB');
  return (
    <span className="cs-ai-usage-cell" data-testid="credit-battery" title={creditScaleLabel(balance)}>
      <span className="cs-ai-usage-batt" style={{ width: '6em' }}>
        {balance != null && <span style={{ width: `calc(${100 * balance / scale}% - 2px)`, background: '#669ed7' }} />}
        <b>{amount}</b>
      </span>
      <span className="cs-ai-usage-reset-label">credits · {scale / 1000}k scale</span>
    </span>
  );
}

function Battery({ used, resetIso, window, compact = false }: { used: number | null; resetIso: string | null; window: string; compact?: boolean }) {
  const rest = left(used);
  const tier = rest === null ? ' is-unknown' : rest <= 10 ? ' is-bad' : rest <= 25 ? ' is-warn' : '';
  return (
    <span className="cs-ai-usage-cell">
      {compact && <span className="cs-ai-usage-window">{window === 'week' ? 'wk' : window}</span>}
      <span className={`cs-ai-usage-batt${tier}`}>
        <span style={{ width: `calc(${rest ?? 0}% - 2px)` }} />
        <b>{rest === null ? '?' : `${rest}%`}</b>
      </span>
      {!compact && (
        <span className="cs-ai-usage-reset" title={`${window} resets in ${until(resetIso)}`}>
          {until(resetIso)}
        </span>
      )}
    </span>
  );
}

/** Plan limits button for the Stats Words tab; its table opens as a pop-out, kept apart from the word counts below it. */
export function AiUsagePanel() {
  const caps = useCapabilities();
  const entries = useAiUsage(POLL_MS, caps.aiUsage);
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  // Returns focus to the Plan limits button on close; Escape is claimed in capture so the Stats dialog stays open.
  useEscapeClose(open, close);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    popRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
  if (!caps.aiUsage) return null;
  return (
    <div className="cs-chart-box cs-ai-panel" data-sensitive-exempt="">
      <button type="button" className="cs-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        Plan limits
      </button>
      {open && (
        <div className="cs-backdrop is-center" role="dialog" aria-modal="true" aria-label="Plan limits" onClick={close}>
          <div className="cs-modal" ref={popRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <strong>Plan limits</strong>
              <button type="button" className="cs-btn" onClick={close}>
                Close
              </button>
            </div>
            <PlanLimitsTable entries={entries} />
          </div>
        </div>
      )}
    </div>
  );
}

function PlanLimitsTable({ entries }: { entries: AiUsageEntry[] }) {
  return (
    <>
      {entries.length === 0 ? (
        <p className="cs-muted">No plan limit data on this device.</p>
      ) : (
        <table className="cs-ai-table">
          <thead>
            <tr><th>Account</th><th>5-hour left</th><th>Week left</th><th>Week resets</th></tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className={`is-${e.status}`}>
                <td title={description(e)}>{e.label}{e.label === 'Codex' && <small> · {credits(e)}</small>}
                  {e.status === 'stale' && <small> · Stale</small>}
                  {e.reason && <div><small>{e.reason}</small></div>}</td>
                <td>{shownLeft(e.fiveHourUsed)} <small>({until(e.fiveHourReset)})</small></td>
                <td>{shownLeft(e.weekUsed)}</td>
                <td>{until(e.weekReset)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="cs-muted">Plan limits refresh every minute. Credits are separate from plan limits.</p>
    </>
  );
}
