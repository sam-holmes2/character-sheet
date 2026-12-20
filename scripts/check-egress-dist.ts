/**
 * Deploy gate for the public web build (CS-20). Run before any Cloudflare upload:
 *   node scripts/check-egress-dist.ts [distDir]
 * Fails (exit 1) if dist/ holds a file type outside the allowlist, a path from this Mac,
 * or any string value from local-data/*.json (the local sheet, usage counts, pending ops).
 * Default deny: new file types must be added to ALLOWED_FILE here, on purpose.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

export const ALLOWED_FILE: RegExp[] = [
  /^_headers$/,
  /^index\.html$/,
  /^manifest\.webmanifest$/,
  /^sw\.js$/,
  /^assets\/[\w./-]+\.(js|css|webp|png|jpe?g|svg|ico|woff2?|mp3|ogg)$/,
];

const TEXT_EXT = /\.(html|js|css|webmanifest|svg)$/;
const MIN_CANARY = 16;

export interface DistFile {
  rel: string;
  text?: string;
}

export function parseAllowlist(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

/** Collect distinctive string leaves from local data, skipping ones the source code or allowlist contains. */
export function canariesFrom(values: unknown[], sourceText: string, allowlist: Iterable<string> = []): string[] {
  const allowed = new Set<string>();
  for (const entry of allowlist) {
    const trimmed = entry.trim();
    if (trimmed) allowed.add(trimmed);
  }
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      const s = v.trim();
      if (s.length >= MIN_CANARY && !/^[\d\-:.TZ+]+$/.test(s) && !sourceText.includes(s) && !allowed.has(s)) out.add(s);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  values.forEach(walk);
  return [...out];
}

export function checkDist(files: DistFile[], canaries: string[], forbiddenLiterals: string[]): string[] {
  const violations: string[] = [];
  for (const f of files) {
    if (!ALLOWED_FILE.some((re) => re.test(f.rel))) violations.push(`file not allowlisted: ${f.rel}`);
    if (f.text === undefined) continue;
    for (const lit of forbiddenLiterals) {
      if (lit && f.text.includes(lit)) violations.push(`${f.rel} contains local path ${JSON.stringify(lit)}`);
    }
    for (const c of canaries) {
      if (f.text.includes(c)) violations.push(`${f.rel} contains local data: ${JSON.stringify(c.slice(0, 24))}...`);
    }
  }
  return violations;
}

function listFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}

/**
 * CS-34: what `/__story-sources` serves (TELOS, OBSERVATIONS, period accounts and their quotes)
 * must never reach a public build. Returns those strings so they join the canaries.
 */
export function storySourceValues(samosRoot: string): string[] {
  const out: string[] = [];
  for (const rel of ['TELOS.md', 'AISB/OBSERVATIONS.md']) {
    const file = path.join(samosRoot, rel);
    if (fs.existsSync(file)) out.push(...fs.readFileSync(file, 'utf8').split('\n').filter((l) => !l.startsWith('#')));
  }
  const review = path.join(samosRoot, 'AISB/state/review-state.json');
  if (fs.existsSync(review)) {
    try {
      const periods = (JSON.parse(fs.readFileSync(review, 'utf8')) as { reviewPipeline?: { periods?: Record<string, unknown> } }).reviewPipeline?.periods ?? {};
      for (const p of Object.values(periods)) {
        const account = (p as { account?: { paragraphs?: { text?: unknown }[]; sources?: { excerpt?: unknown }[] } }).account;
        for (const para of account?.paragraphs ?? []) if (typeof para.text === 'string') out.push(para.text);
        for (const src of account?.sources ?? []) if (typeof src.excerpt === 'string') out.push(src.excerpt);
      }
    } catch {
      // unreadable ledger: the local-data canaries still run
    }
  }
  return out;
}

function findSamosRoot(): string | null {
  if (process.env.CS_SAMOS_ROOT) return process.env.CS_SAMOS_ROOT;
  const cloud = path.join(os.homedir(), 'Library', 'CloudStorage');
  if (!fs.existsSync(cloud)) return null;
  for (const d of fs.readdirSync(cloud)) {
    const root = path.join(cloud, d, 'My Drive', 'SamOS');
    if (d.startsWith('GoogleDrive-') && fs.existsSync(root)) return root;
  }
  return null;
}

function readSourceText(root: string): string {
  return listFiles(path.join(root, 'src'))
    .filter((r) => /\.(ts|tsx)$/.test(r))
    .map((r) => fs.readFileSync(path.join(root, 'src', r), 'utf8'))
    .join('\n');
}

function main(): void {
  const root = process.cwd();
  const dist = path.resolve(root, process.argv[2] ?? 'dist');
  if (!fs.existsSync(dist)) {
    console.error(`egress gate: ${dist} not found; run the build first`);
    process.exit(1);
  }
  // A second checkout has no local-data of its own: point this at the main one.
  const localDir = process.env.CS_LOCAL_DATA ?? path.join(root, 'local-data');
  const localValues = fs.existsSync(localDir)
    ? fs
        .readdirSync(localDir)
        .filter((n) => n.endsWith('.json'))
        .map((n) => {
          try {
            return JSON.parse(fs.readFileSync(path.join(localDir, n), 'utf8')) as unknown;
          } catch {
            return null;
          }
        })
    : [];
  const allowPaths = new Set([path.join(localDir, 'push-allow.txt'), path.join(root, 'local-data', 'push-allow.txt')]);
  const allowlist = [...allowPaths]
    .filter((p) => fs.existsSync(p))
    .flatMap((p) => parseAllowlist(fs.readFileSync(p, 'utf8')));
  const samosRoot = findSamosRoot();
  const storyValues = samosRoot ? storySourceValues(samosRoot) : [];
  const canaries = canariesFrom([...localValues, storyValues], readSourceText(root), allowlist);
  const files: DistFile[] = listFiles(dist).map((rel) => ({
    rel,
    text: TEXT_EXT.test(rel) ? fs.readFileSync(path.join(dist, rel), 'utf8') : undefined,
  }));
  const violations = checkDist(files, canaries, [os.homedir(), root]);
  if (violations.length) {
    console.error(`egress gate FAILED (${violations.length}):\n  ${violations.slice(0, 40).join('\n  ')}`);
    process.exit(1);
  }
  console.log(`egress gate passed: ${files.length} files, ${canaries.length} local-data canaries checked`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) main();
