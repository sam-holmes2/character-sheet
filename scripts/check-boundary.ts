/**
 * Three-layer boundary (CS-178): the public core never imports the private overlay or its data.
 * The only bridge is the plugin loader in vite.config.ts, which loads an explicitly selected overlay on the loopback development server.
 *
 *   npm run check:boundary
 */
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';

const SCAN = ['src', 'tests', 'scripts', 'vite.config.ts'];
const SKIP = new Set(['node_modules', 'dist', 'personal', 'local-data', 'test-results', 'playwright-report']);
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"`]([^'"`]+)['"`]/gm;
const FORBIDDEN = /(?:^|\/)(?:personal|local-data)(?:\/|$)|samos-plugin|^@cs-core\//;

function files(root: string, rel: string): string[] {
  const abs = join(root, rel);
  let st;
  try {
    st = lstatSync(abs);
  } catch {
    return [];
  }
  if (st.isSymbolicLink()) throw Error('Linked source is outside the core boundary: ' + rel);
  if (st.isFile()) return /\.[cm]?[jt]sx?$/.test(rel) ? [abs] : [];
  return readdirSync(abs).flatMap((name) => (SKIP.has(name) ? [] : files(root, join(rel, name))));
}

export function findBoundaryViolations(root: string): string[] {
  const out: string[] = [];
  for (const file of SCAN.flatMap((r) => files(root, r))) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(SPECIFIER)) {
      if (FORBIDDEN.test(m[1])) {
        const line = text.slice(0, m.index).split('\n').length;
        out.push(`${relative(root, file)}:${line} imports "${m[1]}"`);
      }
    }
  }
  return out;
}

if (import.meta.main) {
  const hits = findBoundaryViolations(process.cwd());
  if (hits.length) {
    console.error('check:boundary failed. The core must not import the private overlay or its data:');
    for (const h of hits) console.error(`  ${h}`);
    console.error('Fix: move the code that needs private data into the overlay plugin (personal/samos-plugin), which imports the core as @cs-core/...');
    process.exit(1);
  }
  console.log('check:boundary passed: the core imports nothing from the private overlay.');
}
