/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { DEFAULT_CAPABILITIES } from './src/domain/capabilities';
import { devRequestAllowed } from './src/dev/requestGuard';

interface DevReq {
  method?: string;
  url?: string;
  socket?: { remoteAddress?: string };
  headers: Record<string, string | undefined>;
}

interface DevRes {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

function devGuardPlugin(): Plugin {
  return {
    name: 'cs-dev-request-guard',
    configureServer(server) {
      // Registered first: blocks foreign Host/Origin and non-JSON writes on every `/__*` route.
      server.middlewares.use((rawReq, rawRes, next) => {
        const req = rawReq as unknown as DevReq;
        if (!(req.url ?? '').startsWith('/__')) {
          next();
          return;
        }
        const allowed = devRequestAllowed({
          method: req.method,
          remote: req.socket?.remoteAddress,
          host: req.headers.host,
          origin: req.headers.origin,
          contentType: req.headers['content-type'],
        });
        if (allowed) {
          next();
          return;
        }
        const res = rawRes as unknown as DevRes;
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ ok: false, error: 'forbidden' }));
      });
    },
  };
}

function defaultCapabilitiesPlugin(): Plugin {
  return {
    name: 'cs-default-capabilities',
    configureServer(server) {
      server.middlewares.use('/__capabilities', (rawReq, rawRes, next) => {
        const req = rawReq as unknown as DevReq;
        const res = rawRes as unknown as DevRes;
        if (req.method !== 'GET') {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(DEFAULT_CAPABILITIES));
      });
    },
  };
}

/**
 * Raise this when something of the owner's moves out of the core into their private add-on, together with
 * the add-on's `coreContract`. An older add-on would otherwise start and quietly drop what moved.
 */
const NEEDS_ADDON = 2;

async function loadOptionalPlugin(): Promise<Plugin> {
  const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
    existsSync(p: string): boolean;
    readFileSync(p: string, enc: string): string;
  };
  const path = (await import(/* @vite-ignore */ 'node:' + 'path')) as { resolve(...parts: string[]): string };
  const url = (await import(/* @vite-ignore */ 'node:' + 'url')) as {
    fileURLToPath(u: string): string;
    pathToFileURL(p: string): { href: string };
  };
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const dir = path.resolve(url.fileURLToPath(import.meta.url), '..');
  if (!env.CS_PLUGIN) return defaultCapabilitiesPlugin();
  const candidate = path.resolve(dir, env.CS_PLUGIN);
  if (!fs.existsSync(candidate)) throw Error('Configured local plugin is missing');
  const modSymbol = Symbol.for('cs.tsEsbuildLoader');
  const g = globalThis as Record<symbol, boolean>;
  if (!g[modSymbol]) {
    g[modSymbol] = true;
    const nodeMod = (await import(/* @vite-ignore */ 'node:' + 'module')) as {
      registerHooks?: (hooks: {
        resolve(specifier: string, context: unknown, next: (s: string, c: unknown) => unknown): unknown;
        load(specifier: string, context: unknown, next: (s: string, c: unknown) => unknown): unknown;
      }) => void;
    };
    const esbuild = (await import(/* @vite-ignore */ 'esbuild')) as {
      transformSync(code: string, opts: { loader: 'ts'; format: 'esm'; sourcefile: string }): { code: string };
    };
    nodeMod.registerHooks?.({
      resolve(specifier, context, next) {
        // The private overlay imports the core it runs under as `@cs-core/...`, never by a relative path.
        if (specifier.startsWith('@cs-core/')) {
          const target = url.pathToFileURL(path.resolve(dir, 'src', specifier.slice('@cs-core/'.length))).href;
          try {
            return next(target, context);
          } catch {
            return next(`${target}.ts`, context);
          }
        }
        try {
          return next(specifier, context);
        } catch (err) {
          if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier)) {
            return next(`${specifier}.ts`, context);
          }
          throw err;
        }
      },
      load(specifier, context, next) {
        if (specifier.startsWith('file://') && specifier.endsWith('.ts') && !specifier.includes('/node_modules/')) {
          const filePath = url.fileURLToPath(specifier);
          const out = esbuild.transformSync(fs.readFileSync(filePath, 'utf8'), {
            loader: 'ts',
            format: 'esm',
            sourcefile: filePath,
          });
          return { format: 'module', shortCircuit: true, source: out.code };
        }
        return next(specifier, context);
      },
    });
  }
  const mod = (await import(/* @vite-ignore */ url.pathToFileURL(candidate).href)) as {
    localDevSheetPlugin?: () => Plugin;
    default?: () => Plugin;
    coreContract?: number;
  };
  if ((mod.coreContract ?? 1) < NEEDS_ADDON) {
    throw Error('The private add-on is older than this app and would drop personal defaults. Update the add-on, then start again. Nothing was changed.');
  }
  const factory = mod.localDevSheetPlugin ?? mod.default;
  return factory ? factory() : defaultCapabilitiesPlugin();
}

function productionBoundary(): Plugin {
  let root = '';
  return {
    name: 'core-only',
    enforce: 'pre' as const,
    configResolved(config) {
      root = config.root + '/';
    },
    load(id: string) {
      const path = id.split('?')[0].replaceAll('\\', '/');
      if (path.startsWith('/') && !path.includes('/node_modules/') &&
        (!path.startsWith(root) || /^(personal|local-data|AISB)\//i.test(path.slice(root.length)))) {
        throw Error('Private module excluded from production build');
      }
    },
  };
}

export default defineConfig(async ({ command, isPreview, mode }) => ({
  // Only the loopback development server has a private overlay.
  envDir: command === 'build' ? false as const : undefined,
  envPrefix: 'VITE_DEFAULT_SHEET',
  plugins: command === 'serve' && !isPreview && mode !== 'demo-build'
    ? [react(), devGuardPlugin(), await loadOptionalPlugin()]
    : [react(), productionBoundary()],
  // Playwright specs run through `npm run verify`, never through Vitest.
  test: { alias: { '@cs-core/': decodeURIComponent(new URL('./src/', import.meta.url).pathname) }, exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**', 'personal/public-export/**'] },
  server: {
    host: '127.0.0.1',
    // Keep open pages stable during local edits; refresh manually to pick up changes.
    hmr: false,
    // Keep Vite's default secret exclusions and deny the private trees even on loopback.
    // Vitest reads the overlay's test files through Vite without serving them to browsers.
    fs: process.env.VITEST ? undefined : { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/local-data/**', '**/AISB/**', '**/personal/samos-plugin/**', '**/personal/public-export/**', '**/personal/*.ts'] },
  },
  preview: {
    host: '127.0.0.1',
  },
}));
