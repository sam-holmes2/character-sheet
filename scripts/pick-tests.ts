/**
 * Which browser tests a change can affect: those that ran the changed lines when the map was made (test-map.ts), plus
 * those that look for something drawn near them. More when unsure, never fewer.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mapFile, type TestMap } from './test-map.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1e8 });

/** Saved data, syncing, privacy, safety, releases, and what every test stands on. Only the full set will do for these. */
const EVERYTHING = [
  /^src\/(state\/|main\.tsx|App\.tsx|platform\.ts)/,
  /^src\/adapters\/(storage|save|drive|op[A-Z]|deviceBackup|backup|backgroundSync|keepData|companionStore|compassStore|compassWriter|chatLog|nativeDrive)/,
  /^src\/domain\/(types|blankSheet|importV1|legacyRestore|pendingOps|atRisk|emergency|sharedExamples|demo\/)/,
  /^public\/(sw\.js|_headers|manifest)/, /^(index\.html|package(-lock)?\.json|vite\.config\.ts|verify\.config\.ts|tsconfig\.json|wrangler\.toml|capacitor\.config\.ts)$/,
  /^scripts\/(check|pick-tests|test-map|batch|verify|one-at-a-time)\.ts$/, /^scripts\/(core-build|export-public|release|check-egress|check-boundary|check-live|latest-release|health-advice|browser-path)/,
  /^tests\/e2e\/(?!.*\.spec\.ts$)/,
];
export const needsEverything = (files: string[]) => files.filter((f) => !/\.test\.tsx?$/.test(f) && EVERYTHING.some((p) => p.test(f)));

/** Class names and on-screen words: what a browser test uses to find its way around. */
export function handles(source: string): Set<string> {
  const classes = source.match(/\bcs[mf]?-[a-z][\w-]*/g) ?? [];
  const words = [...source.matchAll(/(['"`>])([A-Z+][\w+’' -]{3,40})(?=['"`<])/g)].map((m) => m[2]!.trim());
  return new Set([...classes, ...words]);
}

/** Test files by how much of what they look for is drawn near the change, best first. */
export function lookAlikes(near: string, specs: Map<string, string>): string[] {
  const mine = handles(near);
  const wanted = [...specs].map(([name, text]) => [name, handles(text)] as const);
  // The fewer tests that look for a thing, the more it says about which one matters.
  const weight = new Map([...mine].map((h) => [h, 1 / wanted.filter(([, w]) => w.has(h)).length ** 2]));
  return wanted
    .map(([name, w]) => ({ name, score: [...w].reduce((sum, h) => sum + (weight.get(h) ?? 0), 0) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.name);
}

/** The old side of a `git diff -U0`: which lines of each file changed. An insertion counts the lines either side of it. */
export function changedLines(diff: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) file = line.startsWith('--- a/') ? line.slice(6) : '';
    const at = file && line.match(/^@@ -(\d+)(?:,(\d+))? /);
    if (!at) continue;
    const [from, count] = [Number(at[1]), at[2] === undefined ? 1 : Number(at[2])];
    out.set(file, [...(out.get(file) ?? []), count ? [from, from + count - 1] : [from, from + 1]]);
  }
  return out;
}

const MOST = 8;
/** Lines that more of the tests than this run say nothing about which test matters, so those files are named instead. */
const SHARED = 0.5;

export interface Picked { specs: string[]; /** Changed app files the map knows nothing about: new ones, and those no browser test runs. */ unseen: string[]; /** Changed app files whose changed lines most browser tests run. */ shared: string[] }

export function pick(input: { files: string[]; near: string; lines: Map<string, [number, number][]>; map: TestMap | null; specs: Map<string, string> }): Picked {
  const { files, near, lines, map, specs } = input;
  const names = [...specs.keys()];
  const picked = new Set(files.filter((f) => specs.has(f)));
  const unseen: string[] = [];
  const shared = new Set<string>();
  if (map) {
    for (const file of new Set([...lines.keys(), ...files])) {
      if (!/^src\/.*\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
      const [ran, ranges] = [map.files[file], lines.get(file)];
      if (!ran || !ranges) { unseen.push(file); continue; }
      const all = Object.values(ran).flat();
      for (const [from, to] of ranges) {
        const whoRan = (first: number, last: number) => Object.entries(ran).filter(([, rs]) => rs.some(([a, b]) => a <= last && b >= first)).map(([s]) => s);
        let hit = whoRan(from, to);
        // Nobody ran these lines, so ask who ran the nearest ones on each side.
        if (!hit.length) {
          const [above, below] = [Math.max(0, ...all.filter(([, b]) => b < from).map(([, b]) => b)), Math.min(Infinity, ...all.filter(([a]) => a > to).map(([a]) => a))];
          hit = [...new Set([...whoRan(above, above), ...whoRan(below, below)])];
        }
        if (hit.length > map.specs.length * SHARED) { shared.add(file); continue; }
        for (const s of hit) for (const n of names) if (n.endsWith(`/${s}`)) picked.add(n);
      }
    }
    // A test the map does not know from start to finish could run anything.
    if (files.some((f) => f.startsWith('src/'))) for (const n of names) if (!map.specs.includes(n.split('/').pop()!)) picked.add(n);
  }
  for (const n of lookAlikes(near, specs).filter((s) => !picked.has(s)).slice(0, MOST)) picked.add(n);
  return { specs: [...picked], unseen, shared: [...shared] };
}

export function readMap(): TestMap | null {
  if (!existsSync(mapFile())) return null;
  const map = JSON.parse(readFileSync(mapFile(), 'utf8')) as TestMap;
  return spawnSync('git', ['cat-file', '-e', `${map.commit}^{commit}`]).status === 0 ? map : null;
}

/** How the given files differ from the version the map was made from. `to` is a commit, or nothing for the files on disk. */
export function linesSince(map: TestMap | null, files: string[], to?: string): Map<string, [number, number][]> {
  const src = files.filter((f) => f.startsWith('src/'));
  return map && src.length ? changedLines(git('diff', '-U0', '--no-ext-diff', '--no-renames', map.commit, ...(to ? [to] : []), '--', ...src)) : new Map();
}
