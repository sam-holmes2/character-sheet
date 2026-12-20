// @verify-web-version: 1.0.0
/**
 * Gated web release: build, deploy to a preview address, run `scripts/verify.ts` against that
 * live preview as a visitor would, and promote to the main address only if every check passes.
 * Proof (summary.json, plus screenshots when specs honour VERIFY_PROOF) goes to RELEASE_PROOF_DIR,
 * default test-results/release/<timestamp>.
 *
 * Hosting: Cloudflare Pages via Wrangler (`npx wrangler login` once).
 *   CF_PAGES_PROJECT      required: the Pages project name
 *   RELEASE_BUILD         build command; default: verify.config target.buildCommand
 *   RELEASE_SMOKE_FILTER  test-title filter for the post-promotion check; default: the full run
 *   RELEASE_OUT_DIR       folder to upload; default: verify.config target.servedDir or dist
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface Target {
  buildCommand?: string;
  buildEnv?: Record<string, string>;
  servedDir?: string;
}

const project = process.env.CF_PAGES_PROJECT;
if (!project) {
  console.error('release-web: set CF_PAGES_PROJECT to the Cloudflare Pages project name.');
  process.exit(1);
}

const root = process.cwd();
const configPath = ['verify.config.ts', 'tests/e2e/verify.config.ts'].map((p) => resolve(root, p)).find(existsSync);
const target: Target = configPath
  ? (((await import(pathToFileURL(configPath).href)) as { default?: { target?: Target } }).default?.target ?? {})
  : {};
const buildCommand = process.env.RELEASE_BUILD ?? target.buildCommand;
const outDir = process.env.RELEASE_OUT_DIR ?? target.servedDir ?? 'dist';
const smokeFilter = process.env.RELEASE_SMOKE_FILTER;

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const proofDir = resolve(process.env.RELEASE_PROOF_DIR ?? join('test-results', 'release', stamp));
mkdirSync(proofDir, { recursive: true });

function sh(cmd: string, args: string[], env: Record<string, string> = {}): string {
  const res = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env } });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  if (res.status !== 0) {
    console.error(out);
    throw new Error(`${cmd} ${args.join(' ')} failed (${res.status})`);
  }
  return out;
}

function deploy(branch: string): string {
  const out = sh(
    'npx',
    ['wrangler@4', 'pages', 'deploy', outDir, '--project-name', project!, '--branch', branch, '--commit-dirty=true'],
    { WRANGLER_HIDE_BANNER: 'true' },
  );
  const url = out.match(/https:\/\/[a-z0-9.-]+\.pages\.dev/)?.[0];
  if (!url) throw new Error(`No deployment URL in wrangler output:\n${out}`);
  return url;
}

interface VerifySummary {
  ok: boolean;
  passed: number;
  failed: number;
  failures: { project: string; location: string; title: string; error: string }[];
}

function verifyAt(url: string, extra: string[], dir: string): VerifySummary {
  const res = spawnSync('node', ['scripts/verify.ts', '--dev', '--json', ...extra], {
    encoding: 'utf8',
    env: { ...process.env, VERIFY_BASE_URL: url, CODEX_QA_OUTPUT_DIR: dir },
  });
  const line = (res.stdout ?? '').trim().split('\n').reverse().find((l) => l.startsWith('{"ok"'));
  if (!line) {
    console.error(res.stdout, res.stderr);
    return { ok: false, passed: 0, failed: 0, failures: [{ project: '-', location: '-', title: 'verify did not run', error: (res.stderr ?? '').trim() }] };
  }
  return JSON.parse(line) as VerifySummary;
}

let commit = 'unknown';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  /* not a git checkout */
}

if (buildCommand) {
  console.log(`release-web: building (${commit})`);
  sh('sh', ['-c', buildCommand], target.buildEnv ?? {});
}

console.log('release-web: deploying to the preview address');
const previewUrl = deploy('verify');

console.log(`release-web: checking ${previewUrl} as a visitor`);
const preview = verifyAt(previewUrl, ['--proof'], join(proofDir, 'preview'));
const record: Record<string, unknown> = { at: new Date().toISOString(), commit, project, previewUrl, preview };

if (!preview.ok) {
  writeFileSync(join(proofDir, 'summary.json'), `${JSON.stringify({ ...record, released: false }, null, 2)}\n`);
  console.error(`release-web: BLOCKED. ${preview.failed} visitor check(s) failed on the preview:`);
  for (const f of preview.failures) console.error(`  [${f.project}] ${f.title}: ${f.error}`);
  console.error(`  proof: ${proofDir}`);
  process.exit(1);
}

console.log(`release-web: ${preview.passed} checks passed; promoting to main`);
const mainUrl = deploy('main');
const live = verifyAt(mainUrl, smokeFilter ? ['--filter', smokeFilter] : [], join(proofDir, 'main'));
writeFileSync(join(proofDir, 'summary.json'), `${JSON.stringify({ ...record, mainUrl, live, released: live.ok }, null, 2)}\n`);
if (!live.ok) {
  console.error(`release-web: promoted, but the live check failed at ${mainUrl}. Proof: ${proofDir}`);
  process.exit(1);
}
console.log(`release-web: released ${commit}. Proof: ${join(proofDir, 'summary.json')}`);
