import { useEffect, useState } from 'react';
import { batteryScale, type AiUsageEntry } from '../../adapters/aiUsage';
import type React from 'react';
import { Tooltip } from '../components/Tooltip';
import { useCapabilities } from '../capabilities';

const POLL_MS = 60_000;
const AI_USAGE_TTL_MS = 30_000;
let aiUsageCache: { atMs: number; entries: AiUsageEntry[] } | null = null;
let aiUsageInflight: Promise<AiUsageEntry[]> | null = null;

async function fetchAiUsageCached(force = false): Promise<AiUsageEntry[]> {
  if (!force && aiUsageCache && Date.now() - aiUsageCache.atMs < AI_USAGE_TTL_MS) {
    return aiUsageCache.entries;
  }
  if (!force && aiUsageInflight) return aiUsageInflight;
  const job = (async () => {
    try {
      const body = (await (await fetch('/__local-ai-usage.json', { cache: 'no-store' })).json()) as {
        entries?: AiUsageEntry[];
      };
      const entries = body.entries ?? [];
      aiUsageCache = { atMs: Date.now(), entries };
      return entries;
    } catch {
      return aiUsageCache?.entries ?? [];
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
    if (!import.meta.env.DEV || !enabled) return;
    let cancelled = false;
    const poll = async (force: boolean) => {
      const next = await fetchAiUsageCached(force);
      if (!cancelled) setEntries(next);
    };
    void poll(false);
    const id = pollMs ? setInterval(() => void poll(true), pollMs) : null;
    return () => {
      cancelled = true;
      if (id) clearInterval(id);
    };
  }, [enabled, pollMs]);
  return enabled ? entries : [];
}

/** Headroom left (100% = untouched) as a battery reading. */
const left = (used: number | null) => (used === null ? null : 100 - used);
const shownLeft = (used: number | null) => (used === null ? '?' : `${100 - used}%`);

/**
 * Claude 5-hour and weekly headroom as batteries that drain from 100%: one colour-coded pill per
 * account beside "Synced", with battery area scaled to each plan's capacity.
 */
export function AiUsageStrip() {
  const caps = useCapabilities();
  const entries = useAiUsage(POLL_MS, caps.aiUsage);
  if (!caps.aiUsage || entries.length === 0) return null;

  return (
    <div className="cs-ai-usage" aria-label="Claude usage left" data-sensitive-exempt="" data-testid="ai-usage-strip">
      {entries.map((e) => (
        <Tooltip
          key={e.id}
          content={`Claude ${e.label}: ${shownLeft(e.fiveHourUsed)} of 5h left (resets in ${until(e.fiveHourReset)}), ${shownLeft(e.weekUsed)} of week left (resets in ${until(e.weekReset)})${e.status === 'stale' ? '. Reading is stale: is the SwiftBar usage plugin running?' : ''}`}
        >
          <span
            className={`cs-ai-usage-item is-${e.status} is-${e.id}`}
            style={{ '--batt-scale': batteryScale(e.label) } as React.CSSProperties}
            tabIndex={0}
            aria-label={`${e.label}: 5h ${shownLeft(e.fiveHourUsed)} left, week ${shownLeft(e.weekUsed)} left`}
          >
            <span className="cs-ai-usage-label">{e.label}</span>
            <Battery used={e.fiveHourUsed} resetIso={e.fiveHourReset} window="5h" />
            <Battery used={e.weekUsed} resetIso={e.weekReset} window="week" />
          </span>
        </Tooltip>
      ))}
    </div>
  );
}

function Battery({ used, resetIso, window }: { used: number | null; resetIso: string | null; window: string }) {
  const rest = left(used);
  const tier = rest === null ? '' : rest <= 10 ? ' is-bad' : rest <= 25 ? ' is-warn' : '';
  return (
    <span className="cs-ai-usage-cell">
      <span className={`cs-ai-usage-batt${tier}`}>
        <span style={{ width: `calc(${rest ?? 0}% - 2px)` }} />
        <b>{rest === null ? '?' : `${rest}%`}</b>
      </span>
      <span className="cs-ai-usage-reset" title={`${window} resets in ${until(resetIso)}`}>
        {until(resetIso)}
      </span>
    </span>
  );
}

/** Readable Claude usage table for the Stats Usage tab. */
export function AiUsagePanel() {
  const caps = useCapabilities();
  const entries = useAiUsage(null, caps.aiUsage);
  if (!caps.aiUsage) return null;
  return (
    <details className="cs-chart-box cs-ai-panel" data-sensitive-exempt="">
      <summary>Claude usage</summary>
      {entries.length === 0 ? (
        <p className="cs-muted">No usage data on this device.</p>
      ) : (
        <table className="cs-ai-table">
          <thead>
            <tr><th>Account</th><th>5-hour left</th><th>Week left</th><th>Week resets</th></tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className={`is-${e.status}`}>
                <td>{e.label}</td>
                <td>{shownLeft(e.fiveHourUsed)} <small>({until(e.fiveHourReset)})</small></td>
                <td>{shownLeft(e.weekUsed)}</td>
                <td>{until(e.weekReset)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="cs-muted">From the SwiftBar Claude usage plugin, refreshed every minute.</p>
    </details>
  );
}
