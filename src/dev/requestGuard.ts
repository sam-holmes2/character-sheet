/** Same rule as `/__journal-chat`: a same-origin page on 127.0.0.1 or localhost, from this Mac. */
export function isLoopbackRequest(
  remote: string | undefined,
  host: string | undefined,
  origin: string | undefined,
): boolean {
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote ?? '');
  const h = (host ?? '').replace(/:\d+$/, '');
  const hostOk = h === '127.0.0.1' || h === 'localhost';
  const originOk = !origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  return loopback && hostOk && originOk;
}

export interface GuardInput {
  method?: string;
  remote?: string;
  host?: string;
  origin?: string;
  contentType?: string;
}

/**
 * One rule for every `/__*` dev endpoint: a loopback socket, a loopback Host (blocks DNS
 * rebinding) and no foreign Origin. Writes must be `application/json`, which a cross-site
 * page cannot send without a CORS preflight this server never grants.
 */
export function devRequestAllowed({ method, remote, host, origin, contentType }: GuardInput): boolean {
  if (!isLoopbackRequest(remote, host, origin)) return false;
  const m = (method ?? 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD') return true;
  return /^application\/json\b/i.test(contentType ?? '');
}
