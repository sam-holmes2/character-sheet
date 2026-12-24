/**
 * npm run check:quick   while building: only what your change touches
 * npm run check         before joining: everything, one part at a time so short runs slip in between (--first for a
 *                       release). A pass is remembered for that exact code, which `npm run join` asks for.
 *                       With --reuse, after an earlier full check, only the browser tests that failed there or that
 *                       the change since can affect run again, unless it touches something only the full set can
 *                       clear. That stays off until it has been proved on real failures. A test that fails and then passes alone counts as passed, and is
 *                       written down in flaky.jsonl beside the passes so someone mends it.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { linesSince, needsEverything, pick, readMap, type Picked } from './pick-tests.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1e8 }).trim();
const lines = (text: string) => text.split('\n').filter(Boolean);

export interface Change {
  files: string[];
  /** The changed lines of the app with the code around them. */
  near: string;
}

/** What is uncommitted, plus commits no other branch has yet. Merges bring other people's work, so they don't count. */
export function ownChange(): Change {
  const branch = git('branch', '--show-current');
  const own = ['log', '--no-merges', '--format=', 'HEAD', '--not', ...(branch ? [`--exclude=${branch}`] : []), '--branches'];
  const added = lines(git('ls-files', '--others', '--exclude-standard'));
  const files = [...lines(git('log', '--name-only', ...own.slice(1))), ...lines(git('diff', '--name-only', 'HEAD')), ...added];
  const near = [git('log', '-p', '-U15', ...own.slice(1), '--', 'src'), git('diff', '-U15', 'HEAD', '--', 'src'), ...added.filter((f) => /^src\/.*\.(tsx?|css)$/.test(f)).map((f) => readFileSync(f, 'utf8'))];
  return { files: [...new Set(files)].sort(), near: near.join('\n') };
}

/** Where a full pass is remembered, shared by every checkout of this repository. */
export const passFor = (tree: string) => join(resolve(git('rev-parse', '--git-common-dir')), 'checked', tree);
const checkedFolder = () => join(passFor('x'), '..');
export const treeOf = (ref: string) => git('rev-parse', `${ref}^{tree}`);

export interface Note { spec: string; title: string; project?: string; outcome: 'ok' | 'failed' | 'skipped' | 'not run'; error?: string }
/** A check that ran every browser test: its commit, and the test files that were not clean. */
export interface FullRun { commit: string; notClean: string[] }

export const notClean = (notes: Note[]) => [...new Set(notes.filter((n) => n.outcome === 'failed' || n.outcome === 'not run').map((n) => n.spec))].sort();
const fileFilter = (specs: string[]) => `(${specs.map((s) => s.replace(/^.*\//, '').replace(/\.spec\.ts$/, '')).join('|')})\\.spec\\.ts`;
const readNotes = (file: string): Note[] => existsSync(file) ? lines(readFileSync(file, 'utf8')).map((l) => JSON.parse(l) as Note) : [];

const failures = (notes: Note[]) => notes.filter((n) => n.outcome === 'failed');
const sameTest = (n: Note) => `${n.spec} ${n.project} ${n.title}`;
/** Whether every one of `runs` browser runs got to its own end. One that was killed, or broke outside a test, did not. */
export const finished = (notes: Note[], runs: number) => notes.filter((n) => n.spec === '(end)' && n.outcome === 'ok').length === runs;
/** One more go each, alone, for a few failures when everything else is accounted for. Many at once is a real fault. */
export const mayRetry = (notes: Note[], runs: number) => finished(notes, runs) && !notes.some((n) => n.outcome === 'not run') && failures(notes).length > 0 && failures(notes).length <= 5;
/** The failures that passed alone. None, unless the second run got to its end. */
export const passedAlone = (first: Note[], second: Note[]) => finished(second, 1) ? failures(first).filter((f) => second.some((s) => sameTest(s) === sameTest(f) && s.outcome === 'ok') && !failures(second).some((s) => sameTest(s) === sameTest(f))) : [];

/** The newest full run this commit was built from. */
function lastFullRun(): FullRun | null {
  const folder = checkedFolder();
  if (!existsSync(folder)) return null;
  const files = readdirSync(folder).filter((f) => f.endsWith('.full.json')).map((f) => join(folder, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const file of files) {
    const run = JSON.parse(readFileSync(file, 'utf8')) as FullRun;
    if (spawnSync('git', ['merge-base', '--is-ancestor', run.commit, 'HEAD'], { stdio: 'ignore' }).status === 0) return run;
  }
  return null;
}

/** The browser tests still to run after an earlier full run, or null when only all of them will do. */
export function stillToRun(run: FullRun, files: string[], picked: Picked, specs: string[]): string[] | null {
  // Styles, pictures and lines most tests run reach any page, nobody knows what a file missing from the map reaches, and a test that is new or changed has no earlier answer.
  if (needsEverything(files).length || picked.shared.length || picked.unseen.length || files.some((f) => /^(src|public)\//.test(f) && !/\.tsx?$/.test(f))) return null;
  const again = new Set([...run.notClean, ...picked.specs.map((s) => s.replace(/^.*\//, ''))]);
  return specs.filter((s) => again.has(s.replace(/^.*\//, '')) || files.includes(s));
}

/** A heavy step, in a turn of its own that keeps the place the whole check has in the queue. A check started again can bring its old one. */
const place = process.env.CS_TURN_PLACE ?? `${BigInt(Date.now()) * 1_000_000n}`;
const flags = process.argv.slice(2).filter((a) => a === '--first');
const heavy = (name: string, ...command: string[]) => step(name, 'node', 'scripts/in-turn.ts', 'mac', ...flags, ...command);

/** What this exits with: 1 when something is wrong with the code, and this when the only trouble is a step that never got to its end. */
export const NOT_FINISHED = 75;
/** Stopped at a time limit (124) or by a signal, which says nothing about the code. */
export const wasStopped = (status: number | null) => status === null || status === 124 || status > 128;
/** Every step but the browser runs, whose exit cannot tell a failed test from a part that broke off. Their notes can. */
const steps: (number | null)[] = [];

/** What a check that did not pass exits with. A real failure counts, whatever else was cut short. */
export function verdict(done: { steps: (number | null)[]; browserOk: boolean; notes: Note[]; runs: number }): number {
  if (done.steps.some((s) => s !== 0 && !wasStopped(s)) || failures(done.notes).length) return 1;
  // Every test passed and got to run, so a browser run that still said no found something else, such as a blocked request.
  if (!done.browserOk && finished(done.notes, done.runs) && !done.notes.some((n) => n.outcome === 'not run')) return 1;
  return NOT_FINISHED;
}

function step(name: string, command: string, ...args: string[]): boolean {
  const start = Date.now();
  console.log(`\n== ${name}`);
  const { status } = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, CS_TURN_PLACE: place } });
  const ok = status === 0;
  if (!args.some((a) => a.startsWith('VERIFY_NOTES='))) steps.push(status);
  results.push(`${ok ? 'ok  ' : 'FAIL'} ${name} (${Math.round((Date.now() - start) / 1000)}s)`);
  return ok;
}
const specFiles = () => readdirSync('tests/e2e').filter((f) => f.endsWith('.spec.ts')).map((f) => `tests/e2e/${f}`);
const readSpecs = (files: string[]) => new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
const PARTS = 4;
const results: string[] = [];
/** The private add-on has its own step. */
const CORE_ONLY = ['--exclude', 'personal/**'];

if (import.meta.main) {
  // A release check takes one turn for all of it, so no other run gets in between its parts.
  if (flags.length && !process.env.CS_CHECK_IN_TURN) {
    const whole = spawnSync('node', ['scripts/in-turn.ts', 'mac', '--first', '--limit=180', 'node', 'scripts/check.ts', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, CS_CHECK_IN_TURN: '1' } });
    process.exit(wasStopped(whole.status) ? NOT_FINISHED : whole.status!);
  }
  const quick = process.argv.includes('--quick');
  let browserRun = { browserOk: true, notes: [] as Note[], runs: 0 };
  const tree = treeOf('HEAD');
  const clean = () => git('status', '--porcelain') === '';
  const startedClean = clean();
  const commit = git('rev-parse', 'HEAD');
  /** Whether what was tested is still exactly what this started from. */
  const same = () => startedClean && clean() && treeOf('HEAD') === tree;
  let ok = step('types', 'node', 'scripts/types.ts');
  // The type check leaves browser tests out, and one bad import stops them all from loading.
  const loads = step('browser tests load', 'npx', 'playwright', 'test', '-c', 'tests/e2e/playwright.config.ts', '--list', '--reporter=dot');
  if (!loads) results.push('FAIL the browser tests were left out, because they cannot load. The first error above says which file');
  ok = loads && ok;
  if (quick) {
    const change = ownChange();
    const changed = change.files.filter((f) => existsSync(f));
    console.log(`Changed: ${changed.join(', ') || 'nothing'}`);
    const code = changed.filter((f) => /\.(tsx?|json|css)$/.test(f) && !f.startsWith('tests/e2e/'));
    if (code.length) ok = step('unit tests that use the changed files', 'npx', 'vitest', 'related', '--run', '--passWithNoTests', ...CORE_ONLY, ...code) && ok;
    ok = step('private boundary', 'node', 'scripts/check-boundary.ts') && ok;
    const all = specFiles();
    const map = readMap();
    if (!map) console.log('There is no map of what each browser test runs yet, so this goes by names. Make one: node scripts/in-turn.ts mac node scripts/test-map.ts');
    const { specs, unseen, shared } = pick({ files: changed, near: change.near, lines: linesSince(map, change.files), map, specs: readSpecs(all) });
    if (unseen.length) console.log(`No browser test is known to run: ${unseen.join(', ')}`);
    const risky = needsEverything(change.files);
    if (shared.length) results.push(`NOTE most browser tests run the changed lines in ${shared.slice(0, 4).join(', ')}, so only the full check can clear it`);
    if (risky.length) results.push(`NOTE this touches ${risky.slice(0, 4).join(', ')}${risky.length > 4 ? ' and more' : ''}, so only the full check can clear it`);
    if (changed.some((f) => /^(src|public|index\.html)/.test(f)) && !specs.includes('tests/e2e/smoke.spec.ts')) specs.push('tests/e2e/smoke.spec.ts');
    if (specs.length && loads) {
      console.log(`Browser tests: ${specs.length} of ${all.length} files`);
      ok = step('browser tests near the change', 'node', 'scripts/verify.ts', '--filter', fileFilter(specs)) && ok;
    }
  } else {
    // Every step runs even after a failure, so one check finds everything.
    ok = step('newest release is included', 'node', 'scripts/latest-release.ts') && ok;
    ok = heavy('unit tests', 'npx', 'vitest', 'run', ...CORE_ONLY) && ok;
    ok = step('private boundary', 'node', 'scripts/check-boundary.ts') && ok;
    // Vitest cannot load the add-on's tests through a link yet (claude/overlay-tests fixes that), so say so plainly.
    if (existsSync('personal') && lstatSync('personal').isSymbolicLink()) results.push('SKIP private add-on: linked here, so its tests run only in the main checkout');
    else ok = step('private add-on', 'node', 'scripts/samos-checks.ts') && ok;
    const notes = join(mkdtempSync(join(tmpdir(), 'cs-check-')), 'notes.jsonl');
    const browser = (name: string, ...rest: string[]) => heavy(name, 'env', `VERIFY_NOTES=${notes}`, ...rest);
    const specs = specFiles();
    const earlier = process.argv.includes('--reuse') ? lastFullRun() : null;
    const map = readMap();
    const since = earlier && map ? lines(git('diff', '--name-only', '--no-renames', earlier.commit, 'HEAD')) : [];
    const picked = earlier && map ? pick({ files: since, near: git('diff', '-U15', earlier.commit, 'HEAD', '--', 'src'), lines: linesSince(map, since), map, specs: readSpecs(specs) }) : { specs: [], shared: [], unseen: [] };
    const some = earlier && map ? stillToRun(earlier, since, picked, specs) : null;
    // Its own step, so a build that fails, or is stopped for private content, is never taken for a part that broke off.
    const ready = loads && heavy('the build the browser tests use', 'node', 'scripts/verify.ts', '--build-only');
    if (loads && !ready) results.push('FAIL the browser tests were left out, because there is no build to run them on');
    let browserOk = ready;
    if (!ready) console.log('\nLeaving out the browser tests.');
    else if (some) {
      console.log(`\nThe full check of ${earlier!.commit.slice(0, 7)} still counts for ${specs.length - some.length} of ${specs.length} browser test files.`);
      if (some.length) browserOk = browser(`browser tests this change can affect (${some.length} of ${specs.length} files)`, 'node', 'scripts/verify.ts', '--filter', fileFilter(some));
    } else for (let n = 1; n <= PARTS; n++) browserOk = browser(`browser tests, part ${n} of ${PARTS}`, `VERIFY_PART=${n}/${PARTS}`, 'node', 'scripts/verify.ts') && browserOk;
    let after = readNotes(notes);
    const runs = some ? Math.min(some.length, 1) : PARTS;
    if (ready && !finished(after, runs)) {
      browserOk = false;
      results.push('FAIL some browser tests never got to run: a part was stopped or broke before its end');
    }
    if (ready && !browserOk && mayRetry(after, runs)) {
      const alone = join(notes, '..', 'alone.jsonl');
      heavy('the failed browser tests again, alone', 'env', `VERIFY_NOTES=${alone}`, 'VERIFY_WORKERS=1', 'node', 'scripts/verify.ts', '--filter', fileFilter(notClean(after)));
      const second = readNotes(alone);
      const mended = passedAlone(after, second);
      const by = git('branch', '--show-current') || git('rev-parse', '--short', 'HEAD');
      for (const f of mended) {
        appendFileSync(join(checkedFolder(), 'flaky.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), branch: by, commit, test: sameTest(f), error: f.error })}\n`);
        results.push(`FLAKY passed alone, needs mending: ${sameTest(f)}`);
      }
      after = after.map((n) => (mended.some((f) => sameTest(f) === sameTest(n)) ? { ...n, outcome: 'ok' as const } : n));
      browserOk = finished(second, 1) && notClean([...after, ...second]).length === 0;
    }
    const left = after.filter((n) => n.outcome === 'skipped').length;
    if (left) console.log(`\n${left} browser tests left themselves out, such as phone tests on a computer. They passed nothing.`);
    for (const n of after) if (n.outcome === 'failed') results.push(`FAIL ${n.spec} "${n.title}": ${n.error ?? ''}`);
    if (process.env.CS_CHECK_FAILED && ok) writeFileSync(process.env.CS_CHECK_FAILED, JSON.stringify(after.filter((n) => n.outcome === 'failed')));
    browserRun = { browserOk, notes: after, runs };
    ok = browserOk && ok;
    // A part that was killed says nothing about its tests, so it is no full run.
    if (!some && finished(after, PARTS) && same()) {
      mkdirSync(checkedFolder(), { recursive: true });
      writeFileSync(join(checkedFolder(), `${tree}.full.json`), JSON.stringify({ commit, notClean: notClean(after) } satisfies FullRun));
    }
    ok = heavy('real-use smoke check', 'node', 'scripts/smoke.ts') && ok;
    if (ok && same()) {
      mkdirSync(join(passFor(tree), '..'), { recursive: true });
      writeFileSync(passFor(tree), `${new Date().toISOString()} ${commit}\n`);
    } else if (ok) console.log('\nPassed, but with uncommitted changes, so it does not count for joining. Commit and run it again.');
  }
  console.log(`\n${results.join('\n')}`);
  const code = ok ? 0 : verdict({ steps, ...browserRun });
  if (code === NOT_FINISHED) console.log('\nDID NOT FINISH: nothing failed, but not everything got to run. Run it again when the computer is quieter.');
  process.exit(code);
}
