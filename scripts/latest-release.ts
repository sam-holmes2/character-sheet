/**
 * node scripts/latest-release.ts    fails when the newest released version is not all in this one
 *
 * A fix can go out in a release and never reach the next version: v2.0.4's nearly did not. A release is published as one
 * commit of its own, so it is found by its exact files. They must be those of this commit or of one it was built from.
 */
import { execFileSync } from 'node:child_process';

/** What to say when the newest release is missing from `ref`, or null when it is all there. */
export function missingRelease(ref = 'HEAD', cwd = process.cwd()): string | null {
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1e8 }).trim();
  const newest = git('tag', '--list', 'v*', '--sort=-version:refname').split('\n').find((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
  if (!newest) return null;
  const files = git('rev-parse', `${newest}^{tree}`);
  if (git('log', '--format=%T', ref).split('\n').includes(files)) return null;
  const source = git('log', '--branches', '--format=%h %T').split('\n').find((line) => line.endsWith(files))?.split(' ')[0];
  return `${newest} is released, but not all of it is here, so its fixes would be lost. Bring it in first: git merge ${source ?? newest}`;
}

if (import.meta.main) {
  const missing = missingRelease();
  if (missing) console.error(missing);
  process.exit(missing ? 1 : 0);
}
