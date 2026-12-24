import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { READING_FLOOR_BASELINE } from './readingFloor.baseline';

/**
 * CS-7: text holds a 16px floor. This lint reads every font size declared in app CSS and TSX style objects
 * and fails when a file gains a size that can resolve under 16px. Sizes already under the floor are counted
 * per file in readingFloor.baseline.ts, which may only shrink: raise a size to 1rem or max(16px, ...) and
 * lower its count (or run with UPDATE_READING_FLOOR=1, which refuses to record any increase).
 * rem and em count as 16px each; percentages, var() and calc() are not judged. SVG `fontSize={n}` attributes
 * scale with their viewBox and are left to the rendered reading-floor checks.
 */
const ROOT = 'src';
const FLOOR = 16;
const BASELINE = 'src/ui/readingFloor.baseline.ts';
const SMALL_KEYWORDS = new Set(['xx-small', 'x-small', 'small', 'smaller']);

/** The smallest size in px a CSS font-size value can resolve to, or null when it cannot be judged statically. */
export function minPx(raw: string): number | null {
  const v = raw.replace(/!important/i, '').trim().toLowerCase();
  if (SMALL_KEYWORDS.has(v)) return 0;
  const unit = /^(-?\d*\.?\d+)(px|rem|em)?$/.exec(v);
  if (unit) return parseFloat(unit[1]) * (unit[2] === 'px' || !unit[2] ? 1 : 16);
  const fn = /^(max|min|clamp)\((.*)\)$/.exec(v);
  if (fn) {
    const parts: string[] = [];
    let depth = 0;
    let cur = '';
    for (const ch of fn[2]) {
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      cur += ch;
    }
    parts.push(cur);
    const px = parts.map((p) => minPx(p));
    if (fn[1] === 'clamp') return px[0];
    const known = px.filter((p): p is number => p !== null);
    if (fn[1] === 'max') return known.length ? Math.max(...known) : null;
    return known.length === px.length ? Math.min(...known) : null;
  }
  return null;
}

/** Font sizes declared in one file, as [line, value]. */
export function declaredSizes(path: string, code: string): [number, string][] {
  const out: [number, string][] = [];
  const lines = code.split('\n');
  const css = path.endsWith('.css');
  lines.forEach((line, i) => {
    if (css) {
      for (const m of line.matchAll(/font-size\s*:\s*([^;}]+)/g)) out.push([i + 1, m[1].trim()]);
      for (const m of line.matchAll(/(?:^|[;{\s])font\s*:\s*([^;}]+)/g)) {
        const size = /(?:^|\s)((?:max|min|clamp)\([^)]*\)|\d*\.?\d+(?:px|rem|em))(?:\/\S+)?(?=\s|$)/.exec(m[1]);
        if (size) out.push([i + 1, size[1]]);
      }
    } else {
      for (const m of line.matchAll(/fontSize\s*:\s*(?:(['"`])([^'"`]+)\1|(\d+(?:\.\d+)?)\b)/g)) out.push([i + 1, m[2] ?? `${m[3]}px`]);
    }
  });
  return out;
}

function scan() {
  const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(css|tsx)$/.test(f) && !/\.test\.tsx$/.test(f))
    .sort();
  const counts: Record<string, number> = {};
  const examples: Record<string, string[]> = {};
  for (const file of files) {
    const path = join(ROOT, file);
    const small = declaredSizes(path, readFileSync(path, 'utf8')).filter(([, v]) => {
      const px = minPx(v);
      return px !== null && px < FLOOR - 0.01;
    });
    if (small.length) {
      counts[path] = small.length;
      examples[path] = small.slice(0, 5).map(([l, v]) => `${path}:${l} ${v}`);
    }
  }
  return { files, counts, examples };
}

test('no file gains text under the 16px reading floor', () => {
  const { files, counts, examples } = scan();
  expect(files.length).toBeGreaterThan(20);
  const baseline = READING_FLOOR_BASELINE;
  const grown = Object.entries(counts)
    .filter(([path, n]) => n > (baseline[path] ?? 0))
    .map(([path, n]) => `${path}: ${n} sizes under ${FLOOR}px (baseline ${baseline[path] ?? 0}), e.g. ${examples[path].join(', ')}`);
  if (process.env.UPDATE_READING_FLOOR === '1' && !grown.length) {
    const head = readFileSync(BASELINE, 'utf8').split(' = ')[0];
    writeFileSync(BASELINE, `${head} = ${JSON.stringify(counts, null, 2).replaceAll('"', "'")};\n`);
  }
  expect(grown, `Raise new text to 1rem or max(${FLOOR}px, ...) instead of adding sizes under the floor`).toEqual([]);
});

test('judges sizes the way the browser floor does', () => {
  expect(minPx('0.76rem')).toBeCloseTo(12.16);
  expect(minPx('.85em !important')).toBeCloseTo(13.6);
  expect(minPx('16px')).toBe(16);
  expect(minPx('1rem')).toBe(16);
  expect(minPx('max(16px, 0.8rem)')).toBe(16);
  expect(minPx('max(16px, 1rem)')).toBe(16);
  expect(minPx('clamp(0.75rem, 2vw, 1rem)')).toBe(12);
  expect(minPx('min(1rem, 3vw)')).toBeNull();
  expect(minPx('small')).toBe(0);
  expect(minPx('var(--cs-size)')).toBeNull();
  expect(minPx('120%')).toBeNull();
  expect(declaredSizes('a.css', '.x { font: 600 .92rem/1.2 var(--f); font-size: 1rem }')).toEqual([[1, '1rem'], [1, '.92rem']]);
  expect(declaredSizes('a.tsx', "style={{ fontSize: '0.7rem', padding: 2 }} <text fontSize={9}> {{ fontSize: 12 }}")).toEqual([[1, '0.7rem'], [1, '12px']]);
});
