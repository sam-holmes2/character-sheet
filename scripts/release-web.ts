// @verify-web-version: 1.0.2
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
 *   RELEASE_GUARD         absolute path to the private offline checker
 *   RELEASE_APPROVE_VERIFY and RELEASE_APPROVE_MAIN are separate reviewed digests.
 *   No approval prints the required digest and stops before that upload.
 */
import { missingRelease } from './latest-release.ts';
import { releaseHold } from '../src/dev/releaseHold.ts';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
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
const outDir = target.servedDir ?? 'dist';
if (process.env.RELEASE_OUT_DIR) throw Error('Release directory overrides are disabled.');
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

// Copy regular files into a new private staging directory. Never upload a mutable build tree.
function digestTree(dir: string, copy?: string): string {
  if (!lstatSync(dir).isDirectory()) throw Error('Linked release directory refused.');
  const hash = createHash('sha256');
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const dest = copy && join(copy, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      if (dest) mkdirSync(dest);
      hash.update(JSON.stringify([name, 'dir', digestTree(path, dest)]));
    } else {
      if (!stat.isFile() || stat.nlink !== 1) throw Error('Unexpected release entry.');
      const bytes = readFileSync(path);
      if (dest) writeFileSync(dest, bytes, {flag: 'wx'});
      hash.update(JSON.stringify([name, 'file', createHash('sha256').update(bytes).digest('hex')]));
    }
  }
  return hash.digest('hex');
}

let previewDigest: string | undefined;
function deploy(branch: 'verify' | 'main'): string {
  const guard = process.env.RELEASE_GUARD;
  if (!guard || resolve(guard) !== guard || !lstatSync(guard).isFile()) throw Error('Private release guard required.');
  const stage = mkdtempSync(join(tmpdir(), 'web-review-'));
  let out: string;
  try {
    const digest = digestTree(outDir, stage);
    if (branch === 'main' && digest !== previewDigest) throw Error('Output changed since preview.');
    sh(process.execPath, [guard, project!, stage]);
    const approval = createHash('sha256').update(JSON.stringify([project, branch, digest])).digest('hex');
    if (process.env['RELEASE_APPROVE_' + branch.toUpperCase()] !== approval)
      throw Error('Review required before upload to ' + project + '/' + branch + ' ' + approval);
    if (digestTree(stage) !== digest) throw Error('Staged files changed during review.');
    previewDigest = digest;
    out = sh('npx', ['wrangler@4.173.1', 'pages', 'deploy', stage, '--project-name', project!, '--branch', branch, '--commit-dirty=true'],
      { WRANGLER_HIDE_BANNER: 'true' });
  } finally {
    rmSync(stage, {recursive: true, force: true});
  }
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

const missing = (commit === 'unknown' ? null : missingRelease()) ?? releaseHold();
if (missing) throw new Error(missing);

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
