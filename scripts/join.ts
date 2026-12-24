/**
 * npm run join -- <branch>    bring this branch into the shared next version
 *
 * It takes in what others have joined, runs the full check on the result unless that exact code already passed, then
 * moves the shared branch forward to it. The shared branch only ever holds code that passed as a whole.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { passFor, treeOf } from './check.ts';
import { missingRelease } from './latest-release.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const works = (...args: string[]) => spawnSync('git', args, { stdio: 'ignore' }).status === 0;
function stop(why: string): never {
  console.error(why);
  process.exit(1);
}

const target = process.argv[2] ?? stop('Say which branch to join: npm run join -- <branch>');
if (!works('show-ref', '--verify', `refs/heads/${target}`)) stop(`There is no local branch called ${target}.`);
if (['main', git('branch', '--show-current')].includes(target)) stop(`Join a work branch into the next version's branch, not into ${target}.`);
if (git('status', '--porcelain')) stop('Commit your changes first, so what is checked is what joins.');

const checkout = git('worktree', 'list', '--porcelain').split('\n\n').find((w) => w.split('\n').includes(`branch refs/heads/${target}`))?.split('\n')[0]?.slice('worktree '.length);

for (let tries = 0; tries < 3; tries++) {
  if (!works('merge-base', '--is-ancestor', target, 'HEAD')) {
    console.log(`Taking in the latest ${target}`);
    if (spawnSync('git', ['merge', '--no-edit', target], { stdio: 'inherit' }).status !== 0) {
      stop(`This clashes with ${target}. Settle the files listed above, commit, and run it again.`);
    }
  }
  const missing = missingRelease();
  if (missing) stop(missing);
  if (existsSync(passFor(treeOf('HEAD')))) console.log('This exact code already passed the full check.');
  else if (spawnSync('node', ['scripts/check.ts', ...process.argv.slice(3)], { stdio: 'inherit' }).status !== 0) stop(`Not joined: the full check failed. ${target} is unchanged.`);
  if (!existsSync(passFor(treeOf('HEAD')))) stop('Not joined: the code changed while it was being checked.');

  if (!works('merge-base', '--is-ancestor', target, 'HEAD')) continue; // Someone joined meanwhile.
  const head = git('rev-parse', 'HEAD');
  if (checkout) {
    if (git('-C', checkout, 'status', '--porcelain')) stop(`Checked, but ${target} is open in ${checkout} with uncommitted changes. Its owner needs to commit, then run this again.`);
    git('-C', checkout, 'merge', '--ff-only', head);
  } else git('fetch', '.', `${head}:refs/heads/${target}`);
  console.log(`Joined ${target} at ${head.slice(0, 7)}.`);
  process.exit(0);
}
stop(`${target} kept moving. Run it again.`);
