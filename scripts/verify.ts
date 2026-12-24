// @verify-web-version: 1.0.0
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface VerifyTargetConfig {
  kind: 'dist' | 'static' | 'file';
  buildCommand?: string;
  buildEnv?: Record<string, string>;
  servedDir?: string;
  entry?: string;
  watchPaths?: string[];
  buildStamp?: string;
  devUrl?: string;
  doctorTitle?: string;
}

interface VerifyConfigShape {
  target: VerifyTargetConfig;
}

const args = process.argv.slice(2);
// Playwright's files read this too, so setting it by hand has to mean what it says.
let full = process.env.VERIFY_FULL === '1';
let dev = false;
let proof = false;
let json = false;
let buildOnly = false;
let filter = '';

for (let i = 0; i < args.length; i += 1) {
  const a = args[i]!;
  if (a === '--quick') full = false;
  else if (a === '--full') full = true;
  else if (a === '--dev') dev = true;
  else if (a === '--proof') proof = true;
  else if (a === '--json') json = true;
  else if (a === '--build-only') buildOnly = true;
  else if (a === '--filter') {
    const parts: string[] = [];
    while (i + 1 < args.length && !args[i + 1]!.startsWith('--')) parts.push(args[++i]!);
    filter = parts.join(' ');
  } else if (a.startsWith('--filter=')) {
    const parts = [a.slice('--filter='.length)];
    while (i + 1 < args.length && !args[i + 1]!.startsWith('--')) parts.push(args[++i]!);
    filter = parts.join(' ');
  }
}

function newestMtime(pathOrDir: string): number {
  if (!existsSync(pathOrDir)) return 0;
  const st = statSync(pathOrDir);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = st.mtimeMs;
  for (const ent of readdirSync(pathOrDir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'test-results') continue;
    const child = join(pathOrDir, ent.name);
    const m = ent.isDirectory() ? newestMtime(child) : statSync(child).mtimeMs;
    if (m > max) max = m;
  }
  return max;
}

const root = process.cwd();
const configPath = existsSync(resolve(root, 'verify.config.ts'))
  ? resolve(root, 'verify.config.ts')
  : resolve(root, 'tests', 'e2e', 'verify.config.ts');

if (!existsSync(configPath)) {
  console.error(`Missing verify.config.ts in ${root}. Run verify-init to scaffold it.`);
  process.exit(1);
}

const loaded = (await import(pathToFileURL(configPath).href)) as { default?: VerifyConfigShape };
const config = loaded.default;
if (!config?.target) {
  console.error(`Invalid ${configPath}: default export must include a target object.`);
  process.exit(1);
}

const target = config.target;
const entry = target.entry ?? 'index.html';

if (dev) {
  const url = process.env.VERIFY_BASE_URL || target.devUrl || 'http://127.0.0.1:5173';
  process.env.VERIFY_BASE_URL = url;
  const res = await fetch(url).catch((e) => {
    console.error(`Doctor check failed for ${url}: ${(e as Error).message}`);
    process.exit(1);
  });
  const html = await res.text();
  const titleRe = target.doctorTitle ? new RegExp(`<title>[^<]*${target.doctorTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^<]*</title>`, 'i') : null;
  if (!res.ok || (titleRe && !titleRe.test(html))) {
    const suffix = target.doctorTitle ? ` without title matching "${target.doctorTitle}"` : '';
    console.error(`Doctor check failed: ${url} returned ${res.status}${suffix}`);
    process.exit(1);
  }
} else {
  const outputArtifact =
    target.kind === 'file'
      ? resolve(root, entry)
      : join(resolve(root, target.servedDir ?? (target.kind === 'dist' ? 'dist' : '.')), entry);

  if (target.buildCommand) {
    const watchPaths = target.watchPaths ?? ['src', 'public', 'index.html', 'package.json'];
    const srcNewest = Math.max(...watchPaths.map((p) => newestMtime(resolve(root, p))), 0);
    const artifactMtime = existsSync(outputArtifact) ? statSync(outputArtifact).mtimeMs : 0;
    const stampPath = target.buildStamp ? resolve(root, target.buildStamp) : '';
    const stampOk = !stampPath || existsSync(stampPath);
    if (!existsSync(outputArtifact) || !stampOk || srcNewest > artifactMtime) {
      execFileSync('sh', ['-c', target.buildCommand], {
        cwd: root,
        env: { ...process.env, ...(target.buildEnv ?? {}) },
        stdio: json ? 'ignore' : 'inherit',
      });
      if (stampPath) {
        mkdirSync(dirname(stampPath), { recursive: true });
        writeFileSync(stampPath, `${new Date().toISOString()}\n`);
      }
    }
  }

  if (!existsSync(outputArtifact)) {
    console.error(`Verify target artifact not found: ${outputArtifact}`);
    process.exit(1);
  }
}

if (buildOnly) process.exit(0);

const pwBin = resolve(root, 'node_modules', '.bin', 'playwright');
if (!existsSync(pwBin)) {
  console.error(`Playwright CLI not found at ${pwBin}. Run: npm install`);
  process.exit(1);
}

const pwArgs = ['test', '-c', 'tests/e2e/playwright.config.ts'];
if (filter) pwArgs.push('-g', filter);

const res = spawnSync(pwBin, pwArgs, {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    VERIFY_FULL: full ? '1' : '0',
    VERIFY_PROOF: proof ? '1' : '0',
    VERIFY_JSON: json ? '1' : '0',
  },
});

process.exit(res.status ?? 1);
