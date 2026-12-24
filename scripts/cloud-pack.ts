/**
 * Pack a branch's committed app code for testing on another computer:
 *
 *   node scripts/cloud-pack.ts claude/<branch> [claude/<another> ...]
 *
 * Any checkout with the private add-on can pack any branch. The packs land in the main checkout's cloud.local folder.
 *
 * The public release's own screening decides what goes in and refuses anything private. The pack holds
 * no history, private add-on, saved sheet, keys or installed packages. Only committed files are read.
 *
 * Work that must stay on this computer is listed in kept-off-the-cloud.txt beside the check records, in the shared .git
 * folder: `git log` arguments, such as branches to keep back and ^branches they were built from. A branch holding any of
 * it, copied commits included, is refused. A commit that was squashed, or changed while being copied, isn't recognised.
 * Once a ^branch takes in work to keep back, that work can be packed, so take the ^branch off the list then.
 *
 * Pictures already on the public GitHub release stay out, so the pack is a few MB. On the other computer,
 * `sh cloud-setup.sh` fetches them, checks each one and installs the packages.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { exportPublic } from './export-public.ts';
import { findSamosDir } from './samosDir.ts';

/** A release that is on the public GitHub. Move it on when newer pictures are there. */
const PUBLIC_TAG = 'v2.0.4';
const PUBLIC_REPO = 'https://github.com/sam-holmes2/character-sheet.git';

const here = resolve(import.meta.dirname, '..');
const git = (...args: string[]) => execFileSync('git', args, { cwd: here, encoding: 'utf8' }).trim();

/** Everything the screening compares against. Without all of it, a clean result would mean nothing. */
export function screeningInputs(root: string, localDataDir: string, samosDir: string | null): { privateConfigPath: string; trackedBirthdaysPath: string } {
  const add = join(root, 'personal', 'samos-plugin');
  const needed = {
    privateConfigPath: join(add, 'private-config.json'),
    trackedBirthdaysPath: samosDir ? join(samosDir, 'AISB', 'state', 'tracked-birthdays.json') : '',
  };
  const all = [...Object.values(needed), join(add, 'identity-patterns.json'), join(add, 'habit-rules.json'), join(add, 'own-defaults.json'), join(localDataDir, 'my-sheet.json')];
  const missing = all.filter((p) => !p || !existsSync(p));
  if (missing.length) throw Error(`cloud-pack REFUSED: the private screening lists are not all here (${missing.length} missing). Run it from a checkout with the private add-on.`);
  return needed;
}

export function packName(branch: string, sha: string): string {
  return `cs-${branch.replace(/^claude\//, '').replace(/[^A-Za-z0-9.-]+/g, '-')}-${sha.slice(0, 7)}`;
}

/** `git ls-tree -r -z` rows as path to content id. */
export function treeFiles(listing: string): Map<string, string> {
  return new Map(listing.split('\0').filter(Boolean).map((row) => {
    const [meta, path] = row.split('\t') as [string, string];
    return [path, meta.split(' ')[2]!];
  }));
}

/** Files under public/ that are the same, byte for byte, in the public release. */
export function alreadyPublic(branch: Map<string, string>, release: Map<string, string>): [string, string][] {
  return [...branch].filter(([path, id]) => path.startsWith('public/') && release.get(path) === id);
}

export function setupScript(tag: string, repo: string): string {
  return `#!/bin/sh
# Fetch the pictures this pack left out, check every one, and install the packages.
set -eu
cd "$(dirname "$0")"
from=$(mktemp -d)
git clone -q --depth 1 --branch ${tag} ${repo} "$from/repo"
while IFS="$(printf '\\t')" read -r id path; do
  mkdir -p "$(dirname "$path")"
  cp "$from/repo/$path" "$path"
  [ "$(git hash-object --no-filters "$path")" = "$id" ] || { echo "Not the expected picture: $path"; exit 1; }
done < CLOUD-PUBLIC.txt
[ -n "\${SKIP_INSTALL:-}" ] || npm ci
echo "Ready: $(cat CLOUD-COMMIT.txt)"
`;
}

/** The changes in some commits, so that a copied commit is known again: its content id, then the commit. */
function changes(repo: string, args: string[]): Map<string, string> {
  const patches = execFileSync('git', ['log', '-p', '--no-merges', '--no-ext-diff', '--no-textconv', ...args], { cwd: repo, maxBuffer: 1 << 30 });
  const ids = execFileSync('git', ['patch-id', '--stable'], { cwd: repo, input: patches, encoding: 'utf8', maxBuffer: 1 << 26 });
  return new Map(ids.split('\n').filter(Boolean).map((l) => l.split(' ') as [string, string]));
}

/** Commits in `sha` that the list keeps on this computer, as short lines. */
export function keptOff(repo: string, sha: string, list: string): string[] {
  const args = list.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
  if (!args.length) return [];
  const kept = changes(repo, args);
  const mine = changes(repo, [sha, ...args.filter((a) => a.startsWith('^'))]);
  return [...mine].filter(([id]) => kept.has(id)).map(([, commit]) => execFileSync('git', ['log', '-1', '--format=%h %s', commit], { cwd: repo, encoding: 'utf8' }).trim());
}

function pack(branch: string): void {
  const sha = git('rev-parse', '--verify', `${branch}^{commit}`);
  const listFile = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'checked', 'kept-off-the-cloud.txt');
  if (!existsSync(listFile)) throw Error(`There is no list of work to keep on this computer, so nothing can be packed. Make ${listFile}, empty if there is none.`);
  const kept = keptOff(here, sha, readFileSync(listFile, 'utf8'));
  if (kept.length) throw Error(`It holds ${kept.length} commits that must stay on this computer, so test it here instead: node scripts/in-turn.ts mac <command>\n  ${kept.slice(0, 5).join('\n  ')}\n  The list: ${listFile}`);
  const main = resolve(git('rev-parse', '--path-format=absolute', '--git-common-dir'), '..');
  const localDataDir = process.env.CS_LOCAL_DATA ?? join(main, '..', 'character-sheet', 'local-data');
  const to = join(main, 'cloud.local');
  const inputs = screeningInputs(here, localDataDir, findSamosDir());
  const name = packName(branch, sha);
  const work = mkdtempSync(join(tmpdir(), 'cs-cloud-'));
  try {
    const src = join(work, 'src');
    mkdirSync(src);
    execFileSync('git', ['archive', '-o', join(work, 'src.tar'), sha], { cwd: here });
    execFileSync('tar', ['-xf', join(work, 'src.tar'), '-C', src]);
    // The app build and tests are what the other computer is for, so only the screening runs here.
    const res = exportPublic({
      ...inputs, rootDir: src, outDir: join(work, 'out'), localDataDir, skipHealthAdvice: true, skipBuildCheck: true,
      author: { name: git('config', 'user.name'), email: git('config', 'user.email') },
    });
    rmSync(join(res.repoDir, '.git'), { recursive: true });
    writeFileSync(join(res.repoDir, 'CLOUD-COMMIT.txt'), `${branch} ${sha}\n`);
    const tree = (ref: string) => treeFiles(execFileSync('git', ['ls-tree', '-r', '-z', ref, 'public'], { cwd: here, encoding: 'utf8', maxBuffer: 1 << 26 }));
    const left = alreadyPublic(tree(sha), tree(PUBLIC_TAG)).filter(([path]) => existsSync(join(res.repoDir, path)));
    for (const [path] of left) rmSync(join(res.repoDir, path));
    writeFileSync(join(res.repoDir, 'CLOUD-PUBLIC.txt'), left.map(([path, id]) => `${id}\t${path}\n`).join(''));
    writeFileSync(join(res.repoDir, 'cloud-setup.sh'), setupScript(PUBLIC_TAG, PUBLIC_REPO));
    const top = join(work, name);
    execFileSync('mv', [res.repoDir, top]);
    mkdirSync(to, { recursive: true });
    const out = join(to, `${name}.tar.gz`);
    // No Mac extras: they hold the user's name and local file details.
    execFileSync('tar', ['--no-xattrs', '--no-mac-metadata', '--uid', '0', '--gid', '0', '--uname', '', '--gname', '', '-czf', out, '-C', work, name], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    for (const [k, v] of Object.entries(res.checks)) if (k !== 'buildAndEgress') console.log(`${k}: ${v}`);
    console.log(`${res.fileCount - left.length} files, ${(statSync(out).size / 1e6).toFixed(1)} MB, and ${left.length} pictures to fetch from public ${PUBLIC_TAG}\n${out}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const branches = process.argv.slice(2);
  if (!branches.length) throw Error('Name the branch: node scripts/cloud-pack.ts claude/<branch>');
  for (const branch of branches) {
    try {
      pack(branch);
    } catch (e) {
      console.error(`${branch}: NOT packed. ${(e as Error).message}`);
      process.exitCode = 1;
    }
  }
}
