interface Stored {
  id: string;
  name: string;
  properties: Record<string, string>;
  createdTime: string;
  modifiedTime: string;
  text: string;
  rev: number;
  trashed: boolean;
}

/**
 * Test-only. Just enough of Drive's HTTP surface: property search, multipart create, media, v2 etags.
 * Shared by the unit tests and scripts/smoke.ts; never imported by the app.
 */
export class FakeDriveHttp {
  files: Stored[] = [];
  /** Throw away the reply to the next request matching this, after doing the work. */
  loseReplyTo: ((method: string, url: string) => boolean) | null = null;
  private clock = Date.parse('2026-12-14T10:00:00.000Z');

  readonly fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    if ((init.headers as Record<string, string>)?.Authorization !== 'Bearer tok') return new Response('', { status: 401 });
    const res = this.handle(method, url, init);
    if (this.loseReplyTo?.(method, url.href)) {
      this.loseReplyTo = null;
      throw new TypeError('network lost');
    }
    return res;
  }) as typeof fetch;

  private now(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  private add(meta: { name: string; properties: Record<string, string> }, text: string): Stored {
    const at = this.now();
    const f = { ...meta, id: `f${this.files.length}`, createdTime: at, modifiedTime: at, text, rev: 1, trashed: false };
    this.files.push(f);
    return f;
  }

  private handle(method: string, url: URL, init: RequestInit): Response {
    const id = /\/files\/([^/?]+)/.exec(url.pathname)?.[1];
    const json = (v: unknown) => new Response(JSON.stringify(v));
    if (!id && method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      const props = [...q.matchAll(/key='([^']+)' and value='([^']+)'/g)];
      const from = /modifiedTime >= '([^']+)'/.exec(q)?.[1];
      return json({
        files: this.files.filter(
          (f) => !f.trashed && props.every(([, k, v]) => f.properties[k] === v) && (!from || f.modifiedTime >= from),
        ),
      });
    }
    if (!id) {
      const body = String(init.body);
      if (!url.pathname.startsWith('/upload')) return json(this.add(JSON.parse(body), ''));
      const parts = body.split(/--cs_[0-9a-f-]+(?:--|\r\n)/).filter(Boolean).map((p) => p.slice(p.indexOf('\r\n\r\n') + 4, -2));
      return json(this.add(JSON.parse(parts[0]), parts[1]));
    }
    const f = this.files.find((x) => x.id === id);
    if (!f) return new Response('', { status: 404 });
    if (method === 'GET') return url.searchParams.get('alt') === 'media' ? new Response(f.text) : json({ etag: `"${f.rev}"` });
    const ifMatch = (init.headers as Record<string, string>)['If-Match'];
    if (ifMatch && ifMatch !== `"${f.rev}"`) return new Response('', { status: 412 });
    if (url.pathname.startsWith('/upload')) f.text = String(init.body);
    else Object.assign(f, JSON.parse(String(init.body)));
    f.rev += 1;
    f.modifiedTime = this.now();
    return json({ id: f.id });
  }
}
