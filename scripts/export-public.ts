import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { parseAllowlist } from './check-egress-dist.ts';
import { assertHealthAdviceFresh } from './health-advice.ts';
import { findSamosDir } from './samosDir.ts';
import { requireApprovedChanges } from './release-changes.ts';

/**
 * The public commit author: the source repo's own git identity, accepted only when it is a GitHub
 * noreply address, so public commits count on the owner's profile and no real email (work or
 * personal) can ever be published.
 */
export function publicAuthor(name: string, email: string): { name: string; email: string } {
  if (!name.trim() || !/^\d+\+[A-Za-z0-9-]+@users\.noreply\.github\.com$/.test(email.trim())) {
    throw new Error('export-public REFUSED: set a GitHub noreply user.email (and user.name) in the source repo before exporting.');
  }
  return { name: name.trim(), email: email.trim() };
}

/** One line per top-level folder: file count and size, so a human can scan the export in seconds. */
export function summariseTree(relFiles: readonly string[], sizeOf: (rel: string) => number): string[] {
  const groups = new Map<string, { files: number; bytes: number }>();
  for (const rel of relFiles) {
    const parts = rel.split('/');
    const key = parts.length > 2 ? `${parts[0]}/${parts[1]}/` : parts.length === 2 ? `${parts[0]}/` : rel;
    const g = groups.get(key) ?? { files: 0, bytes: 0 };
    g.files += 1;
    g.bytes += sizeOf(rel);
    groups.set(key, g);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, g]) => `| \`${k}\` | ${g.files} | ${(g.bytes / 1024).toFixed(0)} KiB |`);
}

export const PUBLIC_ROOT_FILES = [
  '.gitignore',
  'ASSETS-LICENSE.md',
  'LICENSE',
  'README.md',
  'capacitor.config.ts',
  'index.html',
  'package.json',
  'package-lock.json',
  'sync-test.html',
  'tsconfig.json',
  'verify.config.ts',
  'vite.config.ts',
  'wrangler.toml',
] as const;

export const PUBLIC_ROOT_DIRS = [
  '.github',
  'android',
  'docs',
  'public',
  'scripts',
  'src',
  'tests',
  'tools',
] as const;

export const EXCLUDED_REL_FILES = new Set([
  'scripts/story-import.ts',
  'scripts/story-normalise.ts',
  'scripts/story-normalise.test.ts',
]);

const ANDROID_SKIP_DIRS = new Set([
  'android/.gradle',
  'android/build',
  'android/app/build',
  'android/capacitor-cordova-android-plugins',
  'android/app/src/main/assets',
  'android/.idea',
]);

const ANDROID_SKIP_FILES = new Set([
  'android/local.properties',
  'android/app/src/main/res/xml/config.xml', // generated and ignored by Capacitor
]);

const SKIP_EXT = /\.(apk|aab|keystore|jks)$/i;
const TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|css|html|json|md|py|yml|yaml|toml|txt|svg|xml|java|kt|gradle|pro|properties|webmanifest)$/i;
const LICENSE_FILES = new Set(['LICENSE', 'ASSETS-LICENSE.md']);

/** Each fresh checkout of the add-on builds its two ignored settings files once. */
export const SET_UP_ADDON = 'Run this once in it, then try again: node personal/setup-work-list.ts';

// Public checkouts have no local identity file. Installed adapters must provide all rules.
export function identityPatterns() {
  const overlay = join(import.meta.dirname, '..', 'personal');
  if (!existsSync(join(overlay, 'samos-plugin'))) return [];
  const file = join(overlay, 'samos-plugin', 'identity-patterns.json');
  if (!existsSync(file)) throw Error(`This checkout's private add-on is not set up yet. ${SET_UP_ADDON}`);
  const rows: [string, string, string][] = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(rows) || rows.length < 7) throw Error('Restore private identity checks.');
  return rows.map(([label, source, flags]) => ({
    label, regex: new RegExp(source, flags), skipLicenses: label === 'owner-first-name',
  }));
}

interface HabitRules { literals: string[]; clusters: { label: string; min: number; terms: RegExp[] }[]; seen: RegExp[] }

/**
 * The owner's own defaults, and habits that only identify them when several sit together (one relabelled
 * evening list reads as anyone's until you see the whole of it). Both live in the overlay.
 */
export function habitRules(overlay = join(import.meta.dirname, '..', 'personal')): HabitRules {
  if (!existsSync(join(overlay, 'samos-plugin'))) return { literals: [], clusters: [], seen: [] };
  const read = (name: string): unknown => JSON.parse(readFileSync(join(overlay, 'samos-plugin', name), 'utf8'));
  const literals = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') { if (v.length >= 12 && /\s/.test(v)) literals.add(v.toLowerCase()); }
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(read('own-defaults.json'));
  const { clusters, seen } = read('habit-rules.json') as { clusters: { label: string; min: number; terms: string[] }[]; seen: string[] };
  if (literals.size < 10 || !clusters?.length || !seen?.length) throw Error('Restore private habit checks.');
  return { literals: [...literals], clusters: clusters.map((c) => ({ ...c, terms: c.terms.map((t) => new RegExp(t, 'i')) })), seen: seen.map((t) => new RegExp(t)) };
}

/** Which habit rules a file breaks. Labels only: the words themselves are private. */
export function habitHits(text: string, rules: HabitRules): string[] {
  const lower = text.toLowerCase();
  return [
    ...(rules.literals.some((l) => lower.includes(l)) ? ['own-default'] : []),
    ...rules.clusters.filter((c) => c.terms.filter((t) => t.test(text)).length >= c.min).map((c) => c.label),
  ];
}

/** The owner's own tools and files, named where a player could read them. Comments and lower-case protocol ids are not shown. */
export function ownNamesSeen(source: string, rules: HabitRules): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return rules.seen.flatMap((term) => code.match(term)?.[0] ?? []);
}

const HABIT_RULES = habitRules();

const BUILTIN_PATTERNS: readonly { label: string; regex: RegExp; skipLicenses?: boolean }[] = [
  ...identityPatterns(),
  { label: 'google-drive-email', regex: new RegExp('Google' + 'Drive-[^/\'"`\\s]+@', 'i') },
  { label: 'legacy-preview-domain', regex: new RegExp('\\.chat' + 'gpt\\.site', 'i') },
];

const SCHEMA_GENERIC_TOKENS = new Set([
  'Alchemist', 'Artist', 'Barbarian', 'Captain', 'Chapters', 'Claude', 'Conjurer', 'Connection',
  'Creative', 'Download', 'Element', 'Engineer', 'Frameworks', 'Gargoyle', 'Guardian',
  'Harness', 'Healer', 'Health', 'Hobbies', 'Home', 'Honesty', 'Hunter', 'Knight', 'Mastery',
  'Mobility', 'Movement', 'Painting', 'Paladin', 'Pathfinder', 'People', 'Rest', 'SamOS', 'Scientist',
  'SeatedListener', 'Security', 'Sentinel', 'Shaman', 'Sorcerer', 'Summoner', 'Support',
  'Treasury', 'Warlock', 'Watcher', 'Werewolf', 'Wizard', 'WomanAdult', 'WomanOlderSquare',
  'alchemist', 'antigravity', 'artist', 'backfillQuestHistory', 'barbarian', 'beholder', 'captain',
  'claude-code', 'conjurer', 'dragon', 'engineer', 'essential', 'every sun', 'experience', 'failed',
  'familiar', 'foundation', 'gargoyle', 'guardian', 'healer', 'human-cartographer', 'hunter',
  'importQuests', 'knight', 'mediator', 'mergeQuests', 'monthly', 'on_time', 'paladin', 'pathfinder',
  'pinHeaderAlly', 'pursuits', 'reflection', 'regular', 'removeJournalEntry', 'removeLifePeriod',
  'removeQuest', 'removeTimelineEvent', 'resetLevel', 'saveWorkout', 'seeker', 'sentinel',
  'setModeSpan', 'setQuestOutcome', 'setScores', 'setWorkoutPlan', 'shaman', 'sorcerer', 'summoner',
  'updateQuest', 'upsertAchievement', 'upsertAlly', 'upsertInventoryItem', 'upsertJournalEntry',
  'upsertLifePeriod', 'upsertTimelineEvent', 'upsertTitle', 'vampire', 'warlock', 'watcher',
  'wearTitle', 'weekly', 'werewolf', 'wizard', 'wraith', 'yearly',
  // Test fixture IDs from unit tests
  'imp-period-week-2026-W43', 'imp-period-week-2026-W43-journal', 'rp_2026-12-19-habit-backfill',
  'todoist-2026-12-13', 'week:2026-W43',
]);

export interface PrivateInputs {
  /** Case-sensitive word-boundary private names (people, pets, places). */
  names: string[];
  /** Case-insensitive literal/domain/workplace terms. */
  workTerms: string[];
  /** Arbitrary-length non-trivial string canaries from local-data/*.json. */
  localDataCanaries: string[];
}

export interface ExportOptions {
  /** For tests, so they do not start failing by date. */
  skipHealthAdvice?: boolean;
  rootDir?: string;
  outDir?: string;
  localDataDir?: string;
  trackedBirthdaysPath?: string | null;
  privateConfigPath?: string | null;
  skipTrufflehog?: boolean;
  skipBuildCheck?: boolean;
  /** Optional extra patterns injected for negative testing. */
  extraForbiddenTerms?: string[];
  /** Commit author; defaults to the source repo's git user, which must be a GitHub noreply address. */
  author?: { name: string; email: string };
}

export interface ExportResult {
  repoDir: string;
  reportPath: string;
  commitSha: string;
  fileCount: number;
  totalBytes: number;
  checks: {
    patterns: string;
    privateNames: string;
    localDataCanaries: string;
    trufflehog: string;
    buildAndEgress: string;
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Keys whose single-identifier values name code (op types, art), never personal text. */
export const SCHEMA_VALUE_KEYS = new Set(['type', 'kind', 'artKey', 'creatureKey', 'classArtKey', 'element', 'mode']);

function isTrivialLocalDataValue(s: string): boolean {
  if (s.length < 4) return true;
  if (/^(true|false|null|undefined|ok|yes|no|auto|manual|high|low|done|active|main|side|habit|pull|push|warmup|cooldown)$/i.test(s)) return true;
  if (/^[\d\s\-_.:/TZ+]+$/.test(s)) return true;
  if (/^[0-9a-f]{8,}$/i.test(s)) return true;
  if (/^(pull|push|warmup|cooldown):[a-z0-9-]+$/.test(s)) return true;
  if (/^legacy-[a-z0-9-]+$/.test(s)) return true;
  // Filter short generic single words/identifiers (e.g. "Sport", "Cal", "Tank", "Bob"); multi-word phrases & long strings stay.
  if (!/\s/.test(s) && s.length < 12) return true;
  if (SCHEMA_GENERIC_TOKENS.has(s)) return true;
  return false;
}

export function collectLocalDataCanaries(localDataDir: string): string[] {
  if (!existsSync(localDataDir)) return [];
  const allowPath = join(localDataDir, 'push-allow.txt');
  const allow = new Set(existsSync(allowPath) ? parseAllowlist(readFileSync(allowPath, 'utf8')) : []);
  const out = new Set<string>();

  const walk = (v: unknown, key = ''): void => {
    if (typeof v === 'string') {
      const s = v.trim();
      if (!s || allow.has(s) || isTrivialLocalDataValue(s)) return;
      // Schema identifiers (op types, art keys) are code vocabulary, not the owner's words.
      if (SCHEMA_VALUE_KEYS.has(key) && /^[A-Za-z][A-Za-z0-9-]*$/.test(s)) return;
      // Skip opaque ID keys unless short user-authored text
      if ((key === 'id' || key === 'questId' || key === 'skillId' || key === 'enemyId' || key === 'sourceId' || key === 'entryId') && /^[a-zA-Z0-9:_-]+$/.test(s)) {
        return;
      }
      out.add(s);
    } else if (Array.isArray(v)) {
      for (const item of v) walk(item, key);
    } else if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v)) walk(val, k);
    }
  };

  for (const name of readdirSync(localDataDir).filter((n) => n.endsWith('.json')).sort()) {
    try {
      const parsed = JSON.parse(readFileSync(join(localDataDir, name), 'utf8')) as unknown;
      walk(parsed);
    } catch {
      throw new Error('export-public: cannot screen unreadable local data');
    }
  }
  return [...out];
}

export function collectPrivateInputs(opts: {
  localDataDir: string;
  trackedBirthdaysPath?: string | null;
  privateConfigPath?: string | null;
  extraForbiddenTerms?: string[];
}): PrivateInputs {
  const names = new Set<string>();
  const workTerms = new Set<string>();

  const ownerFirst = BUILTIN_PATTERNS.find(p => p.label === 'owner-first-name')?.regex;
  const addNameTokens = (raw: unknown): void => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    const addToken = (tok: string): void => {
      if (tok.length < 3) return;
      if (ownerFirst?.test(tok[0].toUpperCase() + tok.slice(1).toLowerCase())) return;
      // Short tokens (< 5 chars) must start with uppercase to avoid matching camelCase/identifiers like `cal` in `cal-1`.
      if (tok.length < 5 && tok[0] === tok[0]?.toLowerCase()) return;
      names.add(tok);
    };
    addToken(trimmed);
    for (const part of trimmed.split(/\s+/)) addToken(part);
  };

  if (opts.trackedBirthdaysPath && existsSync(opts.trackedBirthdaysPath)) {
    try {
      const bdays = JSON.parse(readFileSync(opts.trackedBirthdaysPath, 'utf8')) as { names?: unknown[] };
      for (const n of bdays.names ?? []) addNameTokens(n);
    } catch {
      // fail closed on unreadable birthdays only if path exists? Better parse strictly:
      throw new Error(`export-public: unreadable tracked-birthdays file at ${opts.trackedBirthdaysPath}`);
    }
  }

  const mySheetPath = join(opts.localDataDir, 'my-sheet.json');
  if (existsSync(mySheetPath)) {
    const sheet = JSON.parse(readFileSync(mySheetPath, 'utf8')) as {
      name?: unknown;
      allies?: { name?: unknown }[];
    };
    addNameTokens(sheet.name);
    for (const a of sheet.allies ?? []) addNameTokens(a?.name);
  }

  if (opts.privateConfigPath && existsSync(opts.privateConfigPath)) {
    const cfg = JSON.parse(readFileSync(opts.privateConfigPath, 'utf8')) as {
      ownerName?: unknown;
      workEmailDomain?: unknown;
      workLaneTerms?: unknown[];
    };
    addNameTokens(cfg.ownerName);
    if (typeof cfg.workEmailDomain === 'string' && cfg.workEmailDomain.trim()) {
      workTerms.add(cfg.workEmailDomain.trim());
    }
    for (const t of cfg.workLaneTerms ?? []) {
      if (typeof t === 'string' && t.trim() && !/^(work|other)$/i.test(t.trim())) {
        workTerms.add(t.trim());
      }
    }
  }

  for (const t of opts.extraForbiddenTerms ?? []) {
    if (t.trim()) workTerms.add(t.trim());
  }

  return {
    names: [...names],
    workTerms: [...workTerms],
    localDataCanaries: collectLocalDataCanaries(opts.localDataDir),
  };
}

function collectPublicSourceFiles(rootDir: string): string[] {
  const out: string[] = [];
  for (const f of PUBLIC_ROOT_FILES) {
    if (existsSync(join(rootDir, f))) out.push(f);
  }
  const walk = (relDir: string): void => {
    const absDir = join(rootDir, relDir);
    if (!existsSync(absDir)) return;
    if (lstatSync(absDir).isSymbolicLink()) throw Error('export-public REFUSED: linked source folder');
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.name === '.DS_Store' || entry.name === '__pycache__' || SKIP_EXT.test(entry.name)) continue;
      if (entry.isDirectory()) {
        if (ANDROID_SKIP_DIRS.has(rel)) continue;
        walk(rel);
      } else {
        if (EXCLUDED_REL_FILES.has(rel) || ANDROID_SKIP_FILES.has(rel)) continue;
        out.push(rel);
      }
    }
  };
  for (const d of PUBLIC_ROOT_DIRS) walk(d);
  return out.sort();
}

// Keep the original text too, so normalization cannot mask an existing match.
export function scanSourceText(raw: string): string {
  const joined = raw.replace(/['"\x60]\s*\+\s*['"\x60]/g, '');
  return joined === raw ? raw : raw + '\n' + joined;
}

export function scanTreeForLeaks(
  treeDir: string,
  relFiles: readonly string[],
  priv: PrivateInputs,
  forbiddenLiterals: readonly string[] = [],
  stagedText?: (rel: string) => string,
): { patternHits: string[]; nameHits: string[]; canaryHits: string[] } {
  const patternHits: string[] = [];
  const nameHits: string[] = [];
  const canaryHits: string[] = [];

  const nameMatchers = priv.names.map((n) => ({
    name: n,
    regex: new RegExp(`\\b${escapeRegex(n)}\\b`),
  }));
  const workMatchers = priv.workTerms.map((t) => ({
    term: t,
    regex: /^[a-z0-9-]+$/i.test(t)
      ? new RegExp(`\\b${escapeRegex(t)}\\b`, 'i')
      : new RegExp(escapeRegex(t), 'i'),
  }));

  for (const rel of relFiles) {
    if (!stagedText && !TEXT_EXT.test(rel)) continue;
    const text = scanSourceText(stagedText ? stagedText(rel) : readFileSync(join(treeDir, rel), 'utf8'));

    for (const p of BUILTIN_PATTERNS) {
      if (p.skipLicenses && LICENSE_FILES.has(rel)) continue;
      if (p.regex.test(text)) patternHits.push(`${rel} [${p.label}]`);
    }
    for (const label of habitHits(text, HABIT_RULES)) patternHits.push(`${rel} [habits:${label}]`);
    if (/^src\/.*\.tsx?$/.test(rel) && !/\.test\.|\.fixture\./.test(rel)) {
      for (const name of ownNamesSeen(text, HABIT_RULES)) patternHits.push(`${rel} [own-tool-shown:${name}]`);
    }
    for (const lit of forbiddenLiterals) {
      if (lit && text.includes(lit)) patternHits.push(`${rel} [local-path:${lit}]`);
    }
    for (const w of workMatchers) {
      if (w.regex.test(text)) patternHits.push(`${rel} [work-term:${w.term}]`);
    }

    if (!LICENSE_FILES.has(rel)) {
      for (const m of nameMatchers) {
        if (m.regex.test(text)) nameHits.push(`${rel} [private-name:${m.name}]`);
      }
    }

    for (const c of priv.localDataCanaries) {
      if (text.includes(c)) canaryHits.push(`${rel} [local-data-canary:${JSON.stringify(c.slice(0, 32))}]`);
    }
  }

  return { patternHits, nameHits, canaryHits };
}

function runTrufflehog(repoDir: string): string {
  const out = execFileSync(
    'trufflehog',
    ['git', `file://${repoDir}`, '--fail', '--fail-on-scan-errors', '--no-update', '--no-verification'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return out.trim() || '0 findings (exit 0)';
}

function runIsolatedBuildAndEgress(rootDir: string, repoDir: string, localDataDir: string): string {
  const tmpBuild = mkdtempSync(join(tmpdir(), 'cs-export-build-'));
  try {
    cpSync(repoDir, tmpBuild, {
      recursive: true,
      filter: (src) => !src.endsWith('/.git') && !src.includes('/.git/'),
    });
    const nm = join(rootDir, 'node_modules');
    if (existsSync(nm)) {
      symlinkSync(nm, join(tmpBuild, 'node_modules'), 'dir');
    }
    const env = {
      ...process.env,
      VITE_DEFAULT_SHEET: 'steve',
      CS_LOCAL_DATA: localDataDir,
    };
    execFileSync('npm', ['run', 'typecheck'], { cwd: tmpBuild, env, stdio: 'pipe' });
    execFileSync('npm', ['test'], { cwd: tmpBuild, env, stdio: 'pipe' });
    const buildOut = execFileSync('npm', ['run', 'build:web'], { cwd: tmpBuild, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const gateLine = buildOut.split('\n').find((l) => l.includes('egress gate passed'))?.trim() ?? 'build:web + check:egress passed';
    return `typecheck + vitest + ${gateLine}`;
  } finally {
    rmSync(tmpBuild, { recursive: true, force: true });
  }
}

export function exportPublic(options: ExportOptions = {}): ExportResult {
  if (!options.skipHealthAdvice) assertHealthAdviceFresh();
  const rootDir = resolve(options.rootDir ?? join(import.meta.dirname, '..'));
  const outDir = resolve(options.outDir ?? join(rootDir, 'personal', 'public-export'));
  const repoDir = join(outDir, 'repo');
  const reportPath = join(outDir, 'SCAN-REPORT.md');
  const installed = existsSync(join(rootDir, 'personal', 'samos-plugin'));
  const localDataDir = resolve(options.localDataDir ?? (installed ? join(rootDir, '..', 'character-sheet', 'local-data') : join(rootDir, 'local-data')));
  if (installed && !existsSync(join(rootDir, 'personal', 'samos-plugin', 'private-config.json'))) {
    throw new Error(`export-public REFUSED: private screening inputs missing. ${SET_UP_ADDON}`);
  }
  if (installed && !existsSync(join(localDataDir, 'my-sheet.json'))) {
    throw new Error('export-public REFUSED: private screening inputs missing: no my-sheet.json in the local data folder');
  }

  const samosDir = findSamosDir();
  const trackedBirthdaysPath =
    options.trackedBirthdaysPath !== undefined
      ? options.trackedBirthdaysPath
      : samosDir
        ? join(samosDir, 'AISB', 'state', 'tracked-birthdays.json')
        : null;
  const privateConfigPath =
    options.privateConfigPath !== undefined
      ? options.privateConfigPath
      : join(rootDir, 'personal', 'samos-plugin', 'private-config.json');

  const relFiles = collectPublicSourceFiles(rootDir);
  if (relFiles.length === 0) throw new Error(`export-public: no allowlisted files found in ${rootDir}`);

  rmSync(repoDir, { recursive: true, force: true });
  mkdirSync(repoDir, { recursive: true });

  let totalBytes = 0;
  for (const rel of relFiles) {
    const src = join(rootDir, rel);
    const dst = join(repoDir, rel);
    if (!lstatSync(src).isFile()) throw Error('export-public REFUSED: linked or non-regular source');
    cpSync(src, dst, { force: true });
    totalBytes += statSync(dst).size;
  }

  const priv = collectPrivateInputs({
    localDataDir,
    trackedBirthdaysPath,
    privateConfigPath,
    extraForbiddenTerms: options.extraForbiddenTerms,
  });

  const scan = scanTreeForLeaks(repoDir, relFiles, priv, [homedir(), rootDir]);
  const allViolations = [...scan.patternHits, ...scan.nameHits, ...scan.canaryHits];
  if (allViolations.length > 0) {
    rmSync(repoDir, { recursive: true, force: true });
    throw new Error(`export-public REFUSED (${allViolations.length} leak matches):\n  ${allViolations.slice(0, 40).join('\n  ')}`);
  }

  // Create fresh single-commit orphan repository.
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'pipe' });
  const gitConfig = (k: string) => execFileSync('git', ['config', '--get', k], { cwd: rootDir, encoding: 'utf8' }).trim();
  const author = options.author
    ? publicAuthor(options.author.name, options.author.email)
    : publicAuthor(gitConfig('user.name'), gitConfig('user.email'));
  execFileSync('git', ['config', 'user.name', author.name], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', author.email], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['add', '-A'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', 'Initial public release (v2)'], { cwd: repoDir, stdio: 'pipe' });
  const commitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();

  let trufflehogStatus = 'skipped';
  if (!options.skipTrufflehog) {
    try {
      trufflehogStatus = runTrufflehog(repoDir);
    } catch (err) {
      rmSync(repoDir, { recursive: true, force: true });
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`export-public REFUSED (trufflehog failed): ${msg}`);
    }
  }

  let buildStatus = 'skipped';
  if (!options.skipBuildCheck) {
    try {
      buildStatus = runIsolatedBuildAndEgress(rootDir, repoDir, localDataDir);
    } catch (err) {
      rmSync(repoDir, { recursive: true, force: true });
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`export-public REFUSED (build/egress failed): ${msg}`);
    }
  }

  const checks = {
    patterns: `PASS (0 hits; checked ${BUILTIN_PATTERNS.length} patterns + ${priv.workTerms.length} work/domain terms)`,
    privateNames: `PASS (0 hits; checked ${priv.names.length} private names)`,
    localDataCanaries: `PASS (0 hits; checked ${priv.localDataCanaries.length} local-data canaries)`,
    trufflehog: options.skipTrufflehog ? 'SKIPPED' : `PASS (${trufflehogStatus})`,
    buildAndEgress: options.skipBuildCheck ? 'SKIPPED' : `PASS (${buildStatus})`,
  };

  const report = [
    '# Public Export Scan Report',
    '',
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Exported repo:** \`${relative(rootDir, repoDir)}\``,
    `- **Orphan commit:** \`${commitSha}\` (single commit, zero prior history)`,
    `- **Files / Size:** ${relFiles.length} files (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB)`,
    `- **Excluded:** \`personal/\`, \`local-data/\`, \`AISB/\`, \`.git/\`, \`node_modules/\`, \`dist/\`, dirty \`scripts/story-import.ts\`, \`scripts/story-normalise*\`, Android build caches`,
    '',
    '## Automated Gate Results',
    '',
    `- **Paths, employer terms & legacy preview domain:** ${checks.patterns}`,
    `- **External private names:** ${checks.privateNames}`,
    `- **Local-data canaries:** ${checks.localDataCanaries}`,
    `- **TruffleHog:** ${checks.trufflehog}`,
    `- **Clean-clone build, tests & egress:** ${checks.buildAndEgress}`,
    '',
    '## What is in it (by folder)',
    '',
    '| Folder | Files | Size |',
    '|---|---|---|',
    ...summariseTree(relFiles, (rel) => statSync(join(repoDir, rel)).size),
    '',
    'Full file list: `git -C ' + relative(rootDir, repoDir) + ' ls-files`.',
    '',
  ].join('\n');

  mkdirSync(outDir, { recursive: true });
  writeFileSync(reportPath, report, 'utf8');

  return {
    repoDir,
    reportPath,
    commitSha,
    fileCount: relFiles.length,
    totalBytes,
    checks,
  };
}

function main(): void {
  const root = resolve(import.meta.dirname, '..');
  if (existsSync(join(root, 'personal', 'samos-plugin'))) requireApprovedChanges(root);
  const res = exportPublic();
  console.log(`export-public passed: ${res.fileCount} files (${res.commitSha.slice(0, 7)}) -> ${res.reportPath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  main();
}
