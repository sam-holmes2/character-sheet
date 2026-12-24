import type { DriveOpTransport, ShardInfo } from './opSync';

/**
 * CS-12: the real Google Drive behind DriveOpTransport (drive.file scope).
 *
 * Files are found by their public `properties` (csRoot + csPath), never by folder position,
 * so a duplicated or moved folder cannot split the log. Visible layout:
 *   <root>/ops/<deviceId>/<yyyy-mm>.jsonl   <root>/character-sheet-v2.json
 * Drive v3 has no conditional writes, so checkpoints go through v2, which has etags and
 * honours If-Match. `probeConditionalWrites` proves that before anyone relies on it.
 */

const V3 = 'https://www.googleapis.com/drive/v3/files';
const V2 = 'https://www.googleapis.com/drive/v2/files';
const UPLOAD_V3 = 'https://www.googleapis.com/upload/drive/v3/files';
const UPLOAD_V2 = 'https://www.googleapis.com/upload/drive/v2/files';
const FOLDER = 'application/vnd.google-apps.folder';
const CHECKPOINT = 'character-sheet-v2.json';
/** Re-list this far behind the cursor: Drive listings can lag, and the engine dedupes. */
const LIST_OVERLAP_MS = 5 * 60_000;

type Kind = 'shard' | 'checkpoint' | 'folder';

interface FileMeta {
  id: string;
  createdTime: string;
  modifiedTime: string;
  properties?: Record<string, string>;
}

export interface DriveOpTransportOptions {
  getToken: () => string | Promise<string>;
  /** Called once per request when Drive says the token is no good, before one retry. */
  rejectToken?: () => Promise<void>;
  /** Top folder name; also scopes every lookup, so a test root can never see real data. */
  root?: string;
  fetchImpl?: typeof fetch;
}

export class DriveHttpError extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(`Google Drive request failed (${status})${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }
}

const quote = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * How long one request may take. A stalled one must end, or syncing never starts again. But a whole sheet on a weak
 * signal is slow, not stalled: it gets two minutes, and an upload longer still, at 10 kB a second.
 */
export function timeLimit(url: string, body?: BodyInit | null): number {
  const size = typeof body === 'string' ? body.length : 0;
  return url.includes('/upload/') || url.includes('alt=media') ? 120_000 + Math.ceil(size / 10) : 30_000;
}

const SIGN_IN_MS = 30_000;

/** Android's sign-in waits on Google Play services, which may never answer. */
async function inTime<T>(work: T | Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Google sign-in timed out')), SIGN_IN_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export class GoogleDriveOpTransport implements DriveOpTransport {
  private readonly root: string;
  private readonly getToken: DriveOpTransportOptions['getToken'];
  private readonly rejectToken: DriveOpTransportOptions['rejectToken'];
  private readonly fetchImpl: typeof fetch;

  constructor(options: DriveOpTransportOptions) {
    this.root = options.root ?? 'Character Sheet';
    this.getToken = options.getToken;
    this.rejectToken = options.rejectToken;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, { ...init, signal: init?.signal }));
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const limit = timeLimit(url, init.body);
    const send = async () => {
      const token = await inTime(this.getToken()); // first, so it does not use up the request's own time
      return this.fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(limit),
        cache: 'no-store',
        headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
      });
    };
    let res = await send();
    if (res.status === 401 && this.rejectToken) {
      await inTime(this.rejectToken());
      res = await send();
    }
    if (!res.ok) throw new DriveHttpError(res.status, await res.text().catch(() => ''));
    return res;
  }

  /** Oldest first, so every device picks the same file if a race ever made two. */
  private async find(kind: Kind, path?: string, modifiedFrom?: string): Promise<FileMeta[]> {
    const has = (key: string, value: string) => `properties has { key=${quote(key)} and value=${quote(value)} }`;
    const q = ['trashed = false', has('csRoot', this.root), has('csKind', kind)];
    if (path !== undefined) q.push(has('csPath', path));
    if (modifiedFrom) q.push(`modifiedTime >= ${quote(modifiedFrom)}`);
    const out: FileMeta[] = [];
    let pageToken = '';
    do {
      const params = new URLSearchParams({
        q: q.join(' and '),
        fields: 'nextPageToken,files(id,createdTime,modifiedTime,properties)',
        spaces: 'drive',
        pageSize: '1000',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const page = (await (await this.request(`${V3}?${params}`)).json()) as {
        files?: FileMeta[];
        nextPageToken?: string;
      };
      out.push(...(page.files ?? []));
      pageToken = page.nextPageToken ?? '';
    } while (pageToken);
    return out.sort((a, b) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id));
  }

  private metadata(kind: Kind, path: string, name: string, parent?: string): Record<string, unknown> {
    return {
      name,
      properties: { csRoot: this.root, csKind: kind, csPath: path },
      ...(parent ? { parents: [parent] } : {}),
    };
  }

  private async ensureFolder(path: string, name: string, parent?: string): Promise<string> {
    const [existing] = await this.find('folder', path);
    if (existing) return existing.id;
    const res = await this.request(`${V3}?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...this.metadata('folder', path, name, parent), mimeType: FOLDER }),
    });
    return ((await res.json()) as { id: string }).id;
  }

  private async create(kind: Kind, path: string, name: string, parent: string, text: string): Promise<string> {
    const boundary = `cs_${crypto.randomUUID()}`;
    const part = (type: string, body: string) => `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\n\r\n${body}\r\n`;
    const res = await this.request(`${UPLOAD_V3}?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body:
        part('application/json', JSON.stringify(this.metadata(kind, path, name, parent))) +
        part('application/json', text) +
        `--${boundary}--`,
    });
    return ((await res.json()) as { id: string }).id;
  }

  private async readText(id: string): Promise<string> {
    return (await this.request(`${V3}/${encodeURIComponent(id)}?alt=media`)).text();
  }

  private async etagOf(id: string): Promise<string> {
    const { etag } = (await (await this.request(`${V2}/${encodeURIComponent(id)}?fields=etag`)).json()) as { etag?: string };
    if (!etag) throw new Error('Drive returned no etag; refusing to write without one');
    return etag;
  }

  async listShards(changedAfter: string | null): Promise<ShardInfo[]> {
    const from = changedAfter ? new Date(Date.parse(changedAfter) - LIST_OVERLAP_MS).toISOString() : undefined;
    const files = await this.find('shard', undefined, from);
    return files.flatMap((f) => (f.properties?.csPath ? [{ name: f.properties.csPath, modified: f.modifiedTime }] : []));
  }

  async readShard(name: string): Promise<string | null> {
    const files = await this.find('shard', name);
    if (files.length === 0) return null;
    return (await Promise.all(files.map((f) => this.readText(f.id)))).join('\n');
  }

  /** Drive cannot append, so this rewrites the shard. Safe: only its own device writes it. */
  async appendShard(name: string, lines: string[]): Promise<void> {
    const [existing] = await this.find('shard', name);
    if (existing) {
      const kept = (await this.readText(existing.id)).split('\n').filter((l) => l.trim());
      const have = new Set(kept);
      const fresh = lines.filter((l) => !have.has(l)); // a retry after a lost reply adds nothing
      if (fresh.length === 0) return;
      await this.request(`${UPLOAD_V3}/${encodeURIComponent(existing.id)}?uploadType=media&fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: `${[...kept, ...fresh].join('\n')}\n`,
      });
      return;
    }
    const [ops, device, file] = name.split('/');
    if (ops !== 'ops' || !device || !file) throw new Error(`Unexpected shard name ${name}`);
    const rootId = await this.ensureFolder('/', this.root);
    const opsId = await this.ensureFolder('ops', 'ops', rootId);
    const deviceId = await this.ensureFolder(`ops/${device}`, device, opsId);
    await this.create('shard', name, file, deviceId, `${lines.join('\n')}\n`);
  }

  async readCheckpoint(): Promise<{ text: string; etag: string } | null> {
    const [file] = await this.find('checkpoint', CHECKPOINT);
    if (!file) return null;
    // Text and etag are separate reads: only return a pair nothing changed between.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = await this.etagOf(file.id);
      const text = await this.readText(file.id);
      if ((await this.etagOf(file.id)) === before) return { text, etag: before };
    }
    throw new Error('Drive checkpoint kept changing while it was being read');
  }

  async writeCheckpoint(text: string, ifMatch: string | null): Promise<boolean> {
    const [existing] = await this.find('checkpoint', CHECKPOINT);
    if (ifMatch === null) {
      if (existing) return false;
      const rootId = await this.ensureFolder('/', this.root);
      const mine = await this.create('checkpoint', CHECKPOINT, CHECKPOINT, rootId, text);
      const [winner] = await this.find('checkpoint', CHECKPOINT);
      if (!winner || winner.id === mine) return true;
      // Two devices created the first checkpoint at once: the oldest stands, ours is binned.
      await this.request(`${V3}/${encodeURIComponent(mine)}?fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
      return false;
    }
    if (!existing) return false;
    try {
      await this.request(`${UPLOAD_V2}/${encodeURIComponent(existing.id)}?uploadType=media&fields=id`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': ifMatch },
        body: text,
      });
      return true;
    } catch (err) {
      if (err instanceof DriveHttpError && err.status === 412) return false;
      throw err;
    }
  }

  /** True only if Drive refuses a write carrying an out-of-date etag. Run on a test root. */
  async probeConditionalWrites(): Promise<boolean> {
    const first = await this.readCheckpoint();
    if (!first) throw new Error('Probe needs an existing checkpoint');
    if (!(await this.writeCheckpoint(`${first.text} `, first.etag))) return false;
    const staleAccepted = await this.writeCheckpoint(first.text, first.etag);
    return !staleAccepted;
  }
}
