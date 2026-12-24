import type { Page, TestInfo } from '@playwright/test';
import { TraceMap, decodedMappings } from '@jridgewell/trace-mapping';
import { appendFileSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * Notes which lines of the app each browser test runs, for scripts/test-map.ts. Off unless VERIFY_COVERED names a folder.
 */
interface Built { starts: number[]; points: { at: number; line: string }[] }
const built = new Map<string, Built | null>();

function load(name: string): Built | null {
  if (!built.has(name)) {
    let found: Built | null = null;
    try {
      const file = join('dist/assets', name);
      const code = readFileSync(file, 'utf8');
      const starts = [0];
      for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) starts.push(i + 1);
      const map = new TraceMap(readFileSync(`${file}.map`, 'utf8'));
      const points = decodedMappings(map).flatMap((row, line) => row.flatMap((s) => {
        const source = s.length > 1 ? map.sources[s[1]!] : null;
        const path = source?.match(/(?:^|\/)(src\/.+)$/)?.[1];
        return path && !source!.includes('node_modules') ? [{ at: starts[line]! + s[0], line: `${path}:${s[2]! + 1}` }] : [];
      }));
      found = { starts, points };
    } catch { /* Not a script of ours. */ }
    built.set(name, found);
  }
  return built.get(name)!;
}

interface Ran { functions: { ranges: { startOffset: number; endOffset: number; count: number }[] }[] }

/** The source lines whose code ran. An inner range overrides the one around it. */
export function linesRan(ran: Ran, points: Built['points']): Set<string> {
  const ranges = ran.functions.flatMap((f) => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const lines = new Set<string>();
  const open: typeof ranges = [];
  let next = 0;
  for (const p of points) {
    while (next < ranges.length && ranges[next]!.startOffset <= p.at) open.push(ranges[next++]!);
    while (open.length && open[open.length - 1]!.endOffset <= p.at) open.pop();
    if (open.length && open[open.length - 1]!.count > 0) lines.add(p.line);
  }
  return lines;
}

export async function noteLines(page: Page, info: TestInfo): Promise<() => Promise<void>> {
  const folder = process.env.VERIFY_COVERED;
  if (!folder) return async () => {};
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  return async () => {
    const lines = new Set<string>();
    const note = (cut?: true) => appendFileSync(join(folder, `${info.workerIndex}.jsonl`), `${JSON.stringify({ spec: basename(info.file), lines: [...lines], cut })}\n`);
    if (page.isClosed()) return note(true);
    for (const ran of await page.coverage.stopJSCoverage()) {
      const script = load(basename(new URL(ran.url).pathname));
      if (script) for (const line of linesRan(ran, script.points)) lines.add(line);
    }
    note();
  };
}
