/**
 * Approves a release: node scripts/tag-release.ts v2.0.1 [repo that holds the signing key]
 * Runs the private scan on exactly what is committed, then makes a local tag naming those files.
 * It never pushes. The release workflow refuses any tag without this line.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { missingRelease } from './latest-release.ts';
import { releaseHold } from '../src/dev/releaseHold.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const tag = process.argv[2] ?? '';
// A hyphen would publish a prerelease, which update apps skip by default.
if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw Error('Give a plain version such as v2.0.1');
if (git('status', '--porcelain')) throw Error('Uncommitted files here. Run this in a clean checkout of main.');
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) throw Error('This is not the main that was pushed.');
const missing = missingRelease() ?? releaseHold();
if (missing) throw Error(missing);
if (!existsSync('personal/samos-plugin') && !process.env.CS_LOCAL_DATA) throw Error('The private scan needs CS_LOCAL_DATA or the private overlay.');
execFileSync('npm', ['run', 'build:android:assets'], { stdio: 'inherit' });
if (git('status', '--porcelain')) throw Error('The build changed tracked files. Nothing was tagged.');
git('tag', '-a', tag, '-m', `Character Sheet ${tag}`, '-m', `Scanned-tree: ${git('rev-parse', 'HEAD^{tree}')}`);
console.log(`Scan passed and ${tag} is ready here. Publish it with:\ngit push ${process.argv[3] ?? 'origin'} ${tag}`);
