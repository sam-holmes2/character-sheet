// @verify-web-version: 1.0.0
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { test as base, expect, type BrowserContext, type Locator, type Page, type Response } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

export { expect };

export interface VerifyTarget {
  kind: 'dist' | 'static' | 'file';
  buildCommand?: string;
  buildEnv?: Record<string, string>;
  servedDir?: string;
  entry?: string;
  spaFallback?: boolean;
  watchPaths?: string[];
  buildStamp?: string;
  devUrl?: string;
  doctorTitle?: string;
  securityHeaders?: 'required' | 'if-headers-file' | 'off';
}

export interface VerifyViewport {
  name: string;
  width: number;
  height: number;
  isMobile?: boolean;
  hasTouch?: boolean;
  deviceScaleFactor?: number;
  reducedMotion?: 'reduce' | 'no-preference';
  fullOnly?: boolean;
}

export interface VerifyCrawlConfig {
  enabled?: boolean;
  maxLaunchersPerRoute?: number;
  launcherSelectors?: string[];
  ignoreSelectors?: string[];
  ignoreNames?: RegExp;
  primarySelectors?: string[];
  dialogLauncherSelector?: string;
  escapeFocusRestore?: boolean;
}

export interface VerifyConfig {
  appName?: string;
  target: VerifyTarget;
  allowedOrigins?: string[];
  ignoreConsoleErrors?: RegExp[];
  routes?: string[];
  readySelector?: string;
  viewports?: VerifyViewport[];
  crawl?: VerifyCrawlConfig;
  offlineCheck?: 'auto' | 'always' | 'off';
  expectServiceWorkerOffline?: boolean;
  setupMocks?: (ctx: {
    page: Page;
    context: BrowserContext;
    isMobile: boolean;
    projectName: string;
  }) => Promise<void> | void;
}

export function defineVerifyConfig(config: VerifyConfig): VerifyConfig {
  return config;
}

export function defaultViewports(): VerifyViewport[] {
  return [
    { name: 'desktop-chromium', width: 1440, height: 900 },
    { name: 'mobile-chromium', width: 412, height: 839, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    { name: 'narrow-mobile', width: 320, height: 568, isMobile: true, hasTouch: true, deviceScaleFactor: 2, fullOnly: true },
    { name: 'reduced-motion', width: 1440, height: 900, reducedMotion: 'reduce', fullOnly: true },
  ];
}

export function resolveServedDir(config: VerifyConfig, rootDir = process.cwd()): string {
  const defaultDir = config.target.kind === 'dist' ? 'dist' : '.';
  return resolve(rootDir, config.target.servedDir ?? defaultDir);
}

export function shouldCheckSecurityHeaders(config: VerifyConfig, rootDir = process.cwd()): boolean {
  const mode =
    config.target.securityHeaders ??
    (config.target.kind === 'dist' ? 'required' : config.target.kind === 'static' ? 'if-headers-file' : 'off');
  if (mode === 'off') return false;
  if (mode === 'required') return true;
  return existsSync(join(resolveServedDir(config, rootDir), '_headers'));
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const SECRET_RE = /AIza[0-9A-Za-z_-]{10,}|sk-[0-9A-Za-z_-]{10,}|ghp_[0-9A-Za-z]{10,}|ya29\.[0-9A-Za-z_-]{10,}|Bearer\s+[0-9A-Za-z._-]{10,}/;

interface HeaderRule {
  match: RegExp;
  headers: { name: string; value: string | null }[];
}

function compileHeaderPattern(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/:[A-Za-z0-9_]+/g, '[^/]+');
  return new RegExp(`^${escaped}$`);
}

export function parseHeadersFile(raw: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^\s/.test(line) && current) {
      if (trimmed.startsWith('!')) {
        current.headers.push({ name: trimmed.slice(1).trim().toLowerCase(), value: null });
        continue;
      }
      const colon = trimmed.indexOf(':');
      if (colon > 0) {
        current.headers.push({
          name: trimmed.slice(0, colon).trim().toLowerCase(),
          value: trimmed.slice(colon + 1).trim(),
        });
      }
    } else {
      current = { match: compileHeaderPattern(trimmed), headers: [] };
      rules.push(current);
    }
  }
  return rules;
}

export async function serveDist(
  dir: string,
  opts: { spaFallback?: boolean; entry?: string } = {},
): Promise<{ url: string; close: () => Promise<void> }> {
  const root = resolve(dir);
  const entry = opts.entry ?? 'index.html';
  const spaFallback = opts.spaFallback ?? true;
  const headersPath = join(root, '_headers');
  const rules = existsSync(headersPath) ? parseHeadersFile(readFileSync(headersPath, 'utf8')) : [];

  const sendFile = (reqPath: string, filePath: string, res: ServerResponse) => {
    const ext = extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('content-type', MIME[ext] ?? 'application/octet-stream');
    for (const rule of rules) {
      if (!rule.match.test(reqPath)) continue;
      for (const h of rule.headers) {
        if (h.value === null) res.removeHeader(h.name);
        else res.setHeader(h.name, h.value);
      }
    }
    res.end(readFileSync(filePath));
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const cleanRel = urlPath === '/' ? entry : urlPath.replace(/^\/+/, '');
    const candidate = resolve(root, cleanRel);
    if (candidate !== root && !candidate.startsWith(`${root}/`)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      sendFile(urlPath, candidate, res);
      return;
    }
    const dirIndex = join(candidate, 'index.html');
    if (existsSync(candidate) && statSync(candidate).isDirectory() && existsSync(dirIndex)) {
      sendFile(urlPath, dirIndex, res);
      return;
    }
    const indexPath = join(root, entry);
    if (spaFallback && !urlPath.startsWith('/assets/') && !extname(urlPath) && existsSync(indexPath)) {
      sendFile(urlPath, indexPath, res);
      return;
    }
    res.statusCode = 404;
    res.end('Not found');
  });

  await new Promise<void>((resolveReady) => server.listen(0, '127.0.0.1', resolveReady));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((res, rej) => server.close((err) => (err ? rej(err) : res()))),
  };
}

export interface BlockedRequest {
  url: string;
  method: string;
  resourceType: string;
}

export interface VerifyOptions {
  allowedOrigins: string[];
  ignoreConsoleErrors: RegExp[];
}

export interface VerifyFixtures {
  _egressQueue: BlockedRequest[];
  consumeBlockedEgress: () => BlockedRequest[];
  _verifyGates: void;
}

export const test = base.extend<VerifyOptions & VerifyFixtures>({
  allowedOrigins: [[], { option: true }],
  ignoreConsoleErrors: [[], { option: true }],
  baseURL: async ({ baseURL }, use) => {
    await use(baseURL || process.env.VERIFY_BASE_URL || undefined);
  },
  _egressQueue: async ({}, use) => {
    const queue: BlockedRequest[] = [];
    await use(queue);
  },
  consumeBlockedEgress: async ({ _egressQueue }, use) => {
    await use(() => _egressQueue.splice(0, _egressQueue.length));
  },
  _verifyGates: [
    async ({ page, context, baseURL, allowedOrigins, ignoreConsoleErrors, _egressQueue }, use) => {
      const isFileBase = Boolean(baseURL && baseURL.startsWith('file://'));
      const ownOrigin = baseURL && !isFileBase ? new URL(baseURL).origin : '';
      const allowed = new Set(allowedOrigins);
      const pageErrors: string[] = [];
      const consoleErrors: string[] = [];

      await context.route('**/*', async (route) => {
        const req = route.request();
        const url = req.url();
        if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) {
          await route.continue();
          return;
        }
        if (isFileBase && url.startsWith('file://')) {
          await route.continue();
          return;
        }
        const origin = new URL(url).origin;
        if ((ownOrigin && origin === ownOrigin) || allowed.has(origin)) {
          await route.continue();
          return;
        }
        _egressQueue.push({ url, method: req.method(), resourceType: req.resourceType() });
        await route.abort('blockedbyclient');
      });

      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const txt = msg.text();
        if (!ignoreConsoleErrors.some((re) => re.test(txt))) consoleErrors.push(txt);
      });

      await use();

      if (!page.isClosed() && (page.url().startsWith('http') || page.url().startsWith('file:'))) {
        const leaks = await page.evaluate((reSrc) => {
          const re = new RegExp(reSrc);
          const found: string[] = [];
          for (const [name, getter] of [
            ['localStorage', () => window.localStorage],
            ['sessionStorage', () => window.sessionStorage],
          ] as const) {
            try {
              const store = getter();
              for (let i = 0; i < store.length; i += 1) {
                const k = store.key(i);
                if (k && re.test(store.getItem(k) ?? '')) found.push(`${name}[${k}]`);
              }
            } catch {
              // Opaque/file origins may forbid storage access.
            }
          }
          return found;
        }, SECRET_RE.source);
        expect(leaks, `Secrets found in web storage: ${leaks.join(', ')}`).toEqual([]);
      }

      expect(pageErrors, `Uncaught pageerror(s): ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error(s): ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(_egressQueue, `Unexpected egress blocked: ${_egressQueue.map((b) => `${b.method} ${b.url}`).join(', ')}`).toEqual([]);
    },
    { auto: true },
  ],
});

export async function expectHealthyLayout(page: Page, opts: { primary?: Locator[] } = {}): Promise<void> {
  const layout = await page.evaluate(async () => {
    // Lazy images below the fold never start loading; only wait for and judge images the user can see now.
    const inViewport = (img: HTMLImageElement) => {
      const r = img.getBoundingClientRect();
      return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
    };
    const pending = (img: HTMLImageElement) => !img.complete && (img.loading !== 'lazy' || inViewport(img));
    await Promise.all(
      Array.from(document.querySelectorAll('img')).map((img) => {
        if (!pending(img)) return Promise.resolve();
        return new Promise<void>((resolveReady) => {
          const timer = setTimeout(resolveReady, 3000);
          img.addEventListener('load', () => { clearTimeout(timer); resolveReady(); }, { once: true });
          img.addEventListener('error', () => { clearTimeout(timer); resolveReady(); }, { once: true });
        });
      }),
    );
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const brokenImages: string[] = [];
    for (const img of document.querySelectorAll('img')) {
      const rect = img.getBoundingClientRect();
      const style = getComputedStyle(img);
      const visible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      const failed = img.complete && img.naturalWidth === 0;
      const stuck = !img.complete && (img.loading !== 'lazy' || inViewport(img));
      if (visible && (failed || stuck)) {
        brokenImages.push(img.getAttribute('src') ?? '(no src)');
      }
    }
    return { overflow, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, brokenImages };
  });
  expect(layout.overflow, `Horizontal overflow: scrollWidth=${layout.scrollWidth} > innerWidth=${layout.innerWidth}`).toBeLessThanOrEqual(0);
  expect(layout.brokenImages, `Broken visible images: ${layout.brokenImages.join(', ')}`).toEqual([]);

  for (const locator of opts.primary ?? []) {
    await expect(locator).toBeVisible();
    await locator.scrollIntoViewIfNeeded();
    const hit = await locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2);
      const cy = Math.round(r.top + r.height / 2);
      const top = document.elementFromPoint(cx, cy);
      return { ok: Boolean(top && (el === top || el.contains(top))), cx, cy, blocker: top?.className || top?.tagName || 'none' };
    });
    expect(hit.ok, `Primary control occluded at (${hit.cx}, ${hit.cy}) by ${hit.blocker}`).toBe(true);
  }
}

export async function expectA11yClean(
  page: Page,
  opts: { exclude?: string[]; disableRules?: string[]; baseline?: Record<string, number> } = {},
): Promise<Record<string, number>> {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']);
  for (const sel of opts.exclude ?? []) builder = builder.exclude(sel);
  if (opts.disableRules?.length) builder = builder.disableRules(opts.disableRules);
  const results = await builder.analyze();
  const counts: Record<string, number> = {};
  for (const v of results.violations) counts[v.id] = v.nodes.length;
  const baseline = opts.baseline ?? {};
  const baselined = Object.entries(counts).reduce((sum, [id, c]) => sum + Math.min(c, baseline[id] ?? 0), 0);
  if (baselined > 0) {
    try {
      test.info().annotations.push({ type: 'a11y-baselined', description: String(baselined) });
    } catch {
      // Called outside a Playwright test runner context.
    }
  }
  const regressions = Object.entries(counts).filter(([id, count]) => count > (baseline[id] ?? 0));
  expect(
    regressions.map(([id, c]) => `${id}: ${c} (baseline ${baseline[id] ?? 0})`),
    'New or increased WCAG 2.1 AA violations',
  ).toEqual([]);
  return counts;
}

export function expectSecurityHeaders(response: Response | null): void {
  expect(response, 'Missing navigation response').not.toBeNull();
  const h = response!.headers();
  const csp = h['content-security-policy'] ?? '';
  expect(csp, 'Missing Content-Security-Policy header').toContain('frame-ancestors');
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain('base-uri');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options'], 'Missing X-Frame-Options header').toBeTruthy();
  expect(h['referrer-policy'], 'Missing Referrer-Policy header').toBeTruthy();
  expect(h['permissions-policy'], 'Missing Permissions-Policy header').toBeTruthy();
}
