/**
 * npm run batch -- <next-version branch> <finished branch> [<another> ...]
 *
 * Joins several finished branches with one full check. Run it in a clean checkout of its own. It merges them one by one
 * onto the next version, leaving out any that clash, and checks the result once. If browser tests fail, it finds the
 * branch that broke them by running only those tests on halves of the batch, takes that branch out, and checks what is
 * left. The next version moves forward only to code that passed. The checkout ends on that code.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const works = (...args: string[]) => spawnSync('git', args, { stdio: 'ignore' }).status === 0;

/** The first of `count` steps that fails, when step 0 passes and the last fails. Asks about as few as it can. */
export function firstBad(count: number, passes: (step: number) => boolean): number {
  let [good, bad] = [0, count];
  while (bad - good > 1) {
    const middle = (good + bad) >> 1;
    if (passes(middle)) good = middle;
    else bad = middle;
  }
  return bad;
}

/** The test files that exist here. One that a later branch adds is not there yet, so it cannot fail. */
export const present = (specs: string[], folder = 'tests/e2e') => specs.filter((s) => existsSync(join(folder, s)));

interface Failure { spec: string }
export interface Tools {
  /** Puts the checkout on the next version with these branches merged in, and says which clashed. */
  merge(branches: string[]): string[];
  /** The full check. */
  check(): { ok: boolean; failed: string[] };
  /** Only these browser test files, on the checkout as it stands. One that is not there yet cannot fail. */
  only(specs: string[]): boolean;
}

export function settle(branches: string[], tools: Tools, say: (line: string) => void = console.log): { joined: string[]; out: string[]; ok: boolean } {
  const out: string[] = [];
  let left = [...branches];
  for (;;) {
    const clashed = tools.merge(left);
    for (const b of clashed) { out.push(b); say(`${b} clashes with the others, so it is left out.`); }
    left = left.filter((b) => !clashed.includes(b));
    if (!left.length) return { joined: [], out, ok: false };
    const { ok, failed } = tools.check();
    if (ok) return { joined: left, out, ok: true };
    if (!failed.length) { say('Something other than a browser test failed. See above: it needs mending by hand.'); return { joined: [], out, ok: false }; }
    if (tools.only(failed)) { say(`Failed in the full check, then passed: ${failed.join(', ')}. That is an unsteady test, so no branch is blamed. Mend it, or run this again.`); return { joined: [], out, ok: false }; }
    tools.merge([]);
    if (!tools.only(failed)) { say(`Fails without any of these branches too, so the next version itself needs mending: ${failed.join(', ')}`); return { joined: [], out, ok: false }; }
    const at = left.length === 1 ? 1 : firstBad(left.length, (n) => { tools.merge(left.slice(0, n)); return tools.only(failed); });
    const culprit = left[at - 1]!;
    say(`${culprit} breaks ${failed.join(', ')}${at > 1 ? ', by itself or together with those before it' : ''}. Left out.`);
    out.push(culprit);
    left = left.filter((b) => b !== culprit);
    if (!left.length) return { joined: [], out, ok: false };
  }
}

if (import.meta.main) {
  const [target, ...branches] = process.argv.slice(2);
  if (!target || !branches.length) throw Error('Say which: npm run batch -- <next-version branch> <finished branch> ...');
  if (git('status', '--porcelain')) throw Error('This checkout has changes. Use a clean one.');
  for (const b of [target, ...branches]) if (!works('show-ref', '--verify', `refs/heads/${b}`)) throw Error(`There is no local branch called ${b}.`);
  const start = git('rev-parse', target);
  // Pinned now, so a branch that moves while this runs changes nothing.
  const pinned = new Map(branches.map((b) => [b, git('rev-parse', b)]));
  const tools: Tools = {
    merge: (names) => {
      git('checkout', '-q', '--detach', start);
      return names.filter((b) => {
        if (works('merge', '-q', '--no-edit', '-m', `Merge ${b}`, pinned.get(b)!)) return false;
        spawnSync('git', ['merge', '--abort'], { stdio: 'ignore' });
        return true;
      });
    },
    check: () => {
      const file = join(mkdtempSync(join(tmpdir(), 'cs-batch-')), 'failed.json');
      const run = spawnSync('node', ['scripts/check.ts'], { stdio: 'inherit', env: { ...process.env, CS_CHECK_FAILED: file } });
      const failed = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Failure[]).map((f) => f.spec) : [];
      return { ok: run.status === 0, failed: [...new Set(failed)] };
    },
    only: (all) => {
      const specs = present(all);
      return !specs.length || spawnSync('node', ['scripts/in-turn.ts', 'mac', 'node', 'scripts/verify.ts', '--filter', `(${specs.map((s) => s.replace(/\.spec\.ts$/, '')).join('|')})\\.spec\\.ts`], { stdio: 'inherit' }).status === 0;
    },
  };
  const { joined, out, ok } = settle(branches, tools);
  if (ok) {
    const head = git('rev-parse', 'HEAD');
    const checkout = git('worktree', 'list', '--porcelain').split('\n\n').find((w) => w.split('\n').includes(`branch refs/heads/${target}`))?.split('\n')[0]?.slice('worktree '.length);
    if (git('rev-parse', target) !== start) console.log(`Passed as ${head.slice(0, 7)}, but ${target} moved meanwhile. Run it again: what passed is remembered.`);
    else if (checkout) console.log(`Passed. ${target} is open in ${checkout}. Move it there: git merge --ff-only ${head.slice(0, 7)}`);
    else { git('fetch', '-q', '.', `${head}:refs/heads/${target}`); console.log(`${target} is now ${head.slice(0, 7)}.`); }
  }
  console.log(`Joined: ${joined.join(', ') || 'none'}\nLeft out: ${out.join(', ') || 'none'}`);
  process.exit(ok ? 0 : 1);
}
