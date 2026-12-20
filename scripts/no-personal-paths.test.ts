import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');

const SCAN_DIRS = ['src', 'scripts', 'docs', 'tools', '.github'];
const SCAN_ROOT_FILES = ['index.html', 'package.json', 'vite.config.ts', 'tsconfig.json', 'wrangler.toml', 'capacitor.config.ts'];
const TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|css|html|json|md|py|yml|yaml|toml|txt|svg)$/;

// Excluded while another thread's dirty story-import/normalise work is in flight.
const EXCLUDED_FILES = new Set([
  'scripts/story-import.ts',
  'scripts/story-normalise.ts',
  'scripts/story-normalise.test.ts',
]);

export const PERSONAL_FORBIDDEN_PATTERNS: readonly { label: string; regex: RegExp }[] = [
  { label: 'google-drive-email', regex: new RegExp('Google' + 'Drive-[^/\'"`\\s]+@', 'i') },
  { label: 'owner-home-path', regex: new RegExp('/Users/' + 'sam' + 'holmes', 'i') },
  { label: 'owner-gmail-handle', regex: new RegExp('sam' + 'holmes2a', 'i') },
  { label: 'employer-abbr', regex: new RegExp('CP' + 'AI', 'i') },
  { label: 'employer-hyphen', regex: new RegExp('control-' + 'plane', 'i') },
  { label: 'employer-joined', regex: new RegExp('control' + 'plane', 'i') },
  { label: 'work-handle', regex: new RegExp('sholmes' + '222', 'i') },
  { label: 'legacy-preview-domain', regex: new RegExp('\\.chat' + 'gpt\\.site', 'i') },
  // Case-sensitive so wire fields like role: 'sam' or sam-holmes2 do not false-positive.
  { label: 'owner-first-name', regex: new RegExp('\\bS' + 'am\\b') },
];

function collectFiles(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      collectFiles(full, out);
    } else if (TEXT_EXT.test(entry.name)) {
      out.push(full);
    }
  }
}

export function scanFilesForPersonalTerms(files: readonly string[]): string[] {
  const hits: string[] = [];
  for (const full of files) {
    const rel = relative(ROOT, full).split('\\').join('/');
    if (EXCLUDED_FILES.has(rel)) continue;
    const text = readFileSync(full, 'utf8');
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      for (const p of PERSONAL_FORBIDDEN_PATTERNS) {
        if (p.regex.test(line)) {
          hits.push(`${rel}:${i + 1} [${p.label}]`);
        }
      }
    }
  }
  return hits;
}

describe('public source personal-data guard', () => {
  it('contains zero personal paths, employer terms, or owner name tokens in public sources', () => {
    const files: string[] = [];
    for (const dir of SCAN_DIRS) collectFiles(join(ROOT, dir), files);
    for (const f of SCAN_ROOT_FILES) {
      const full = join(ROOT, f);
      if (existsSync(full)) files.push(full);
    }
    expect(scanFilesForPersonalTerms(files)).toEqual([]);
  });

  it('allows wire identifiers like role sam and sam-holmes2 without false positives', () => {
    const sample = `role: 'sam', repo: 'sam-holmes2/character-sheet', appId: 'uk.samholmes.charactersheet'`;
    for (const p of PERSONAL_FORBIDDEN_PATTERNS) {
      expect(p.regex.test(sample)).toBe(false);
    }
  });
});
