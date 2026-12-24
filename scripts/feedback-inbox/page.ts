/** The feedback page as a Cloudflare Pages function, which has no counter of its own, so this keeps one. */
import handler, { type Env } from './worker';

export const MOST_A_MINUTE = 5;

/** Counts by sender in this copy's memory only, and forgets everyone each minute. Nothing is stored. */
export function minuteLimit(now: () => number = Date.now): Env['LIMIT'] {
  let since = 0;
  let seen = new Map<string, number>();
  return {
    async limit({ key }) {
      if (now() - since >= 60_000) { since = now(); seen = new Map(); }
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      return { success: count <= MOST_A_MINUTE };
    },
  };
}

const LIMIT = minuteLimit();
export const onRequest = ({ request, env }: { request: Request; env: Omit<Env, 'LIMIT'> }) => handler.fetch(request, { ...env, LIMIT });
