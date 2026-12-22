/** Read-only personal usage. The provider reports percent used, CS displays percent left. */
export interface AiUsageEntry {
  id: string;
  label: string;
  fiveHourUsed: number | null;
  weekUsed: number | null;
  fiveHourReset: string | null;
  weekReset: string | null;
  /** Seconds since the plugin last read this account, or null if unknown. */
  ageSec: number | null;
  status: 'ok' | 'warn' | 'bad' | 'stale';
  reason?: string | null;
  credits?: number | null;
  plan?: string | null;
}

/** Account labels as the plugin's config.json names them. Anything else is dropped. */
const LABEL = /^[A-Za-z][A-Za-z0-9 ]{0,23}$/;
/** A reading older than this is shown greyed as stale (plugin or Mac asleep). */
export const STALE_AFTER_SEC = 15 * 60;
const WARN_AT = 75;
const BAD_AT = 90;

const pct = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : null;
const iso = (v: unknown): string | null =>
  typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function pickAiUsage(usageState: unknown, nowMs: number = Date.now()): AiUsageEntry[] {
  const root = obj(usageState);
  if (!root) return [];
  const out: AiUsageEntry[] = [];
  for (const [label, raw] of Object.entries(root)) {
    if (!LABEL.test(label)) continue;
    const acct = obj(raw);
    const data = obj(acct?.data);
    if (!acct || !data) continue;
    const five = obj(data.five_hour);
    const week = obj(data.seven_day);
    const fiveHourUsed = pct(five?.utilization);
    const weekUsed = pct(week?.utilization);
    if (fiveHourUsed === null && weekUsed === null && !acct.reason) continue;
    const t = typeof acct.t === 'number' && Number.isFinite(acct.t) && acct.t > 0 && acct.t <= nowMs / 1000 ? acct.t : null;
    const ageSec = t === null ? null : Math.max(0, Math.round(nowMs / 1000 - t));
    const worst = Math.max(fiveHourUsed ?? 0, weekUsed ?? 0);
    out.push({
      id: `claude-${label.toLowerCase().replace(/\s+/g, '-')}`,
      label,
      fiveHourUsed,
      weekUsed,
      fiveHourReset: iso(five?.resets_at),
      weekReset: iso(week?.resets_at),
      ageSec,
      status:
        weekUsed === null || ageSec === null || ageSec > STALE_AFTER_SEC ? 'stale' : worst >= BAD_AT ? 'bad' : worst >= WARN_AT ? 'warn' : 'ok',
      ...(typeof acct.reason === 'string' ? { reason: acct.reason.slice(0, 120) } : {}),
    });
  }
  // Personal first: this is the personal lane's sheet.
  return out.sort((a, b) => Number(b.label === 'Personal') - Number(a.label === 'Personal') || a.label.localeCompare(b.label));
}

/**
 * Relative plan size per account label, so battery area can show real capacity.
 * Personal is Claude Pro (oauthAccount.organizationType in ~/.claude-personal); Work is Max 5x.
 * Unknown labels count as 1.
 */
export const PLAN_CAPACITY: Readonly<Record<string, number>> = { Personal: 1, Work: 5 };

/** Linear battery scale so battery AREA is proportional to plan capacity. */
export function batteryScale(label: string): number {
  return Math.sqrt(PLAN_CAPACITY[label] ?? 1);
}

/** Allowlisted personal Codex limits from the local usage reader. */
export function pickCodexUsage(value: unknown, nowMs: number = Date.now()): AiUsageEntry | null {
  const root = obj(value);
  const raw = obj(root?.Codex);
  if (!raw) return null;
  const data = obj(raw.data) ?? {};
  const five = obj(data.five_hour);
  const week = obj(data.seven_day);
  const fiveHourUsed = pct(five?.utilization);
  const weekUsed = pct(week?.utilization);
  const t = typeof raw.t === 'number' && Number.isFinite(raw.t) && raw.t > 0 && raw.t <= nowMs / 1000 ? raw.t : null;
  const ageSec = t === null ? null : Math.max(0, Math.round(nowMs / 1000 - t));
  const credits = typeof raw.credits === 'number' && Number.isFinite(raw.credits) && raw.credits >= 0 ? raw.credits : null;
  const worst = Math.max(fiveHourUsed ?? 0, weekUsed ?? 0);
  return {
    id: 'codex-personal', label: 'Codex', fiveHourUsed, weekUsed,
    fiveHourReset: iso(five?.resets_at), weekReset: iso(week?.resets_at), ageSec,
    status: weekUsed === null || ageSec === null || ageSec > STALE_AFTER_SEC ? 'stale' : worst >= BAD_AT ? 'bad' : worst >= WARN_AT ? 'warn' : 'ok',
    credits, plan: typeof raw.plan === 'string' ? raw.plan.slice(0, 40) : null,
    reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 120) : null,
  };
}
