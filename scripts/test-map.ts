/**
 * node scripts/in-turn.ts mac node scripts/test-map.ts    note which browser tests run which lines of the app
 *
 * Runs every browser test once against this commit and keeps the answer beside the repository, shared by all its
 * checkouts. check.ts reads it to pick the tests a change can affect. Make a new one after a big join: an old one
 * still works, because a change is compared with the commit the map was made from.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1e8 }).trim();

/**
 * For each source file, each test file and the lines of it that ran, as [first, last] pairs. `specs` are the test files
 * followed from start to finish. The rest ran at least what is written here, and maybe more.
 */
export interface TestMap { commit: string; specs: string[]; files: Record<string, Record<string, [number, number][]>> }

export const mapFile = () => join(resolve(git('rev-parse', '--git-common-dir')), 'checked', 'browser-tests-by-line.json');

export function runs(lines: Iterable<number>): [number, number][] {
  const out: [number, number][] = [];
  for (const n of [...new Set(lines)].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && n <= last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

/** A test on a page of its own making is out of sight. */
export const outOfSight = (source: string) => /\b(newContext|newPage)\(|waitForEvent\(['"](page|popup)/.test(source);

export function buildMap(commit: string, notes: { spec: string; lines: string[]; cut?: boolean }[], partly: string[] = []): TestMap {
  const seen = new Map<string, Map<string, Set<number>>>();
  for (const { spec, lines } of notes) {
    for (const line of lines) {
      const cut = line.lastIndexOf(':');
      const file = line.slice(0, cut);
      if (!seen.has(file)) seen.set(file, new Map());
      const bySpec = seen.get(file)!;
      if (!bySpec.has(spec)) bySpec.set(spec, new Set());
      bySpec.get(spec)!.add(Number(line.slice(cut + 1)));
    }
  }
  return {
    commit,
    specs: [...new Set(notes.map((n) => n.spec))].filter((s) => !partly.includes(s) && !notes.some((n) => n.spec === s && n.cut)).sort(),
    files: Object.fromEntries([...seen].map(([file, bySpec]) => [file, Object.fromEntries([...bySpec].map(([s, l]) => [s, runs(l)]))])),
  };
}

if (import.meta.main) {
  // A pack from cloud-pack.ts has no history, but says which commit it is. Its map is left in the folder to bring back.
  const pack = existsSync('CLOUD-COMMIT.txt') ? readFileSync('CLOUD-COMMIT.txt', 'utf8').trim().split(' ').pop()! : null;
  if (!pack && git('status', '--porcelain')) throw Error('Commit first: the map belongs to one commit.');
  const commit = pack ?? git('rev-parse', 'HEAD');
  const home = pack ? resolve('browser-test-map.json') : mapFile();
  const env = { ...process.env, VITE_DEFAULT_SHEET: 'steve', PATH: `${resolve('node_modules/.bin')}:${process.env.PATH}` };
  const folder = mkdtempSync(join(tmpdir(), 'cs-map-'));
  const told = `${folder}.notes.jsonl`;
  try {
    execFileSync('vite', ['build', '--sourcemap', '--outDir', 'dist'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
    mkdirSync('.vite', { recursive: true });
    writeFileSync('.vite/verify-steve', 'for the test map\n');
    // A failing test still says what it ran, so the map is made either way.
    const run = spawnSync('node', ['scripts/verify.ts', ...process.argv.slice(2)], { env: { ...env, VERIFY_COVERED: folder, VERIFY_NOTES: told, VERIFY_ALL_FAILURES: '1' }, stdio: 'inherit' });
    const notes = readdirSync(folder).flatMap((f) => readFileSync(join(folder, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { spec: string; lines: string[]; cut?: boolean }));
    if (!notes.length) throw Error('No test noted anything.');
    // A test that failed or never ran did not get to show all it uses.
    const outcomes = readFileSync(told, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { spec: string; outcome: string });
    if (!outcomes.some((o) => o.spec === '(end)')) throw Error('The browser tests stopped part way, so there is no map.');
    const partly = [...outcomes.filter((o) => o.outcome === 'failed' || o.outcome === 'not run').map((o) => o.spec), ...readdirSync('tests/e2e').filter((f) => f.endsWith('.spec.ts') && outOfSight(readFileSync(join('tests/e2e', f), 'utf8')))];
    const map = buildMap(commit, notes, partly);
    mkdirSync(join(home, '..'), { recursive: true });
    const partial = process.argv.length > 2;
    const out = partial ? `${home}.partial` : home;
    writeFileSync(`${out}.new`, JSON.stringify(map));
    renameSync(`${out}.new`, out);
    console.log(`Tests ${run.status === 0 ? 'passed' : 'had failures'}. ${map.specs.length} test files followed to the end, ${Object.keys(map.files).length} source files: ${out}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(told, { force: true });
    // This build has source maps, so nothing else may use it.
    if (existsSync('.vite/verify-steve')) rmSync('.vite/verify-steve');
  }
}
