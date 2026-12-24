/**
 * CS-525: what a release would change for everyone, compared with the last public version, and whether the owner
 * has approved exactly that. The comparison is the approved list, so it names content, not code.
 *
 *   npm run release:changes                          show the changes
 *   npm run release:changes -- --approved CARD_ID    record the owner's yes to them
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const LIST = 'docs/shared-content.md';
/** Lives with the private add-on, so approvals are never published. */
const APPROVALS = join('personal', 'release-approvals.json');

function linesBySection(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let at: string[] | undefined;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) out.set(line.slice(3).trim(), (at = []));
    else if (line.startsWith('- ')) at?.push(line.slice(2).trim());
  }
  return out;
}

export interface SectionChange { section: string; added: string[]; removed: string[] }

export function sharedChanges(before: string, now: string): SectionChange[] {
  const a = linesBySection(before);
  const b = linesBySection(now);
  return [...new Set([...a.keys(), ...b.keys()])].flatMap((section) => {
    const was = a.get(section) ?? [];
    const is = b.get(section) ?? [];
    const added = is.filter((l) => !was.includes(l));
    const removed = was.filter((l) => !is.includes(l));
    return added.length + removed.length ? [{ section, added, removed }] : [];
  });
}

/** Names one exact set of changes, so a yes to one never covers another. */
export const changesId = (changes: SectionChange[]): string =>
  createHash('sha256').update(JSON.stringify(changes)).digest('hex').slice(0, 12);

/** The approved list as last published. Empty when that version had none, so everything counts as new. */
function lastPublic(root: string): string {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('rev-parse', '--verify', 'origin/main^{commit}'); // no public version to compare with: stop here
  return git('ls-tree', '--name-only', 'origin/main', LIST).trim() ? git('show', `origin/main:${LIST}`) : '';
}

function approvals(root: string): Record<string, string> {
  const file = join(root, APPROVALS);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, string> : {};
}

export function pendingChanges(root: string, before = lastPublic(root)): SectionChange[] {
  return sharedChanges(before, readFileSync(join(root, LIST), 'utf8'));
}

export function requireApprovedChanges(root: string, before?: string): void {
  const changes = pendingChanges(root, before);
  if (!changes.length || approvals(root)[changesId(changes)]) return;
  throw new Error('export-public REFUSED: the owner has not approved what this release changes for everyone. ' +
    'Run "npm run release:changes", put the result on a card, then "npm run release:changes -- --approved CARD_ID" once they say yes.');
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const root = resolve(import.meta.dirname, '..');
  const changes = pendingChanges(root);
  for (const { section, added, removed } of changes) {
    console.log(`\n${section}`);
    for (const l of added) console.log(`  + ${l}`);
    for (const l of removed) console.log(`  - ${l}`);
  }
  const at = process.argv.indexOf('--approved');
  const card = at < 0 ? '' : process.argv[at + 1] ?? '';
  if (at >= 0 && !/^c_[0-9a-f]{10}$/.test(card)) throw new Error('Give the card where the owner said yes: --approved c_0123456789');
  if (card) writeFileSync(join(root, APPROVALS), JSON.stringify({ ...approvals(root), [changesId(changes)]: card }, null, 1) + '\n');
  const yes = approvals(root)[changesId(changes)];
  console.log(changes.length ? `\n${yes ? `Approved on ${yes}` : 'Not approved yet'}.` : 'Nothing shared has changed since the last public version.');
}
