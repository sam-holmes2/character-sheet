import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** Every overlay test file, as a path from the checkout root. Exported copies are never run here. */
export function overlayTestFiles(root: string, dir = 'personal'): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const next = `${rel}/${e.name}`;
      if (e.isDirectory() || e.isSymbolicLink() && existsSync(join(root, next, '.'))) {
        if (e.name !== 'node_modules' && e.name !== 'public-export' && e.name !== '.git') walk(next);
      } else if (/\.test\.tsx?$/.test(e.name)) out.push(next);
    }
  };
  walk(dir);
  return out.sort();
}

/** The overlay of the main checkout this worktree belongs to, when there is one and this checkout lacks it. */
export function unlinkedOverlay(root: string, gitCommonDir: string | null): string | null {
  if (existsSync(join(root, 'personal'))) return null;
  if (!gitCommonDir) return null;
  const main = join(dirname(resolve(root, gitCommonDir)), 'personal');
  return resolve(main) !== resolve(root, 'personal') && existsSync(main) ? main : null;
}

/** Test files that exist but did not run and pass. A file that cannot load counts as failed, never as absent. */
export function notPassed(expected: readonly string[], results: readonly { name: string; status: string }[], root: string): string[] {
  const passed = new Set(results.filter((r) => r.status === 'passed').map((r) => relative(root, r.name).replaceAll('\\', '/')));
  return expected.filter((f) => !passed.has(f));
}

export function gitCommonDir(root: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/**
 * Names the add-on imports from the core (`@cs-core/...`) that the core does not export. A missing name loads as
 * undefined at run time and only shows up deep in a test, so this reads the imports and exports directly.
 */
export async function missingCoreExports(root: string): Promise<string[]> {
  const ts = (await import('typescript')).default;
  const files = overlayTestFiles(root).length || existsSync(join(root, 'personal')) ? overlaySources(root) : [];
  const program = ts.createProgram(files, {
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022,
    allowImportingTsExtensions: true, resolveJsonModule: true, noEmit: true, jsx: ts.JsxEmit.ReactJSX, skipLibCheck: true,
    baseUrl: root, paths: { '@cs-core/*': ['src/*'] }, preserveSymlinks: true,
  });
  const checker = program.getTypeChecker();
  const missing: string[] = [];
  for (const file of files) {
    const sf = program.getSourceFile(file);
    if (!sf) continue;
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) && !(ts.isExportDeclaration(st) && st.moduleSpecifier)) continue;
      const spec = (st.moduleSpecifier as import('typescript').StringLiteral).text;
      if (!spec.startsWith('@cs-core/')) continue;
      const mod = checker.getSymbolAtLocation(st.moduleSpecifier!);
      const where = `${relative(root, file)} → ${spec}`;
      if (!mod) { missing.push(`${where}: no such core file`); continue; }
      const exported = new Set(checker.getExportsOfModule(mod).map((s) => s.name));
      const names = ts.isImportDeclaration(st)
        ? (st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings) ? st.importClause.namedBindings.elements : [])
        : (st.exportClause && ts.isNamedExports(st.exportClause) ? st.exportClause.elements : []);
      for (const n of names) {
        const name = (n.propertyName ?? n.name).text;
        if (!exported.has(name)) missing.push(`${where}: ${name}`);
      }
    }
  }
  return missing;
}

function overlaySources(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const next = `${rel}/${e.name}`;
      if (e.isDirectory() || e.isSymbolicLink() && existsSync(join(root, next, '.'))) {
        if (!['node_modules', 'public-export', '.git'].includes(e.name)) walk(next);
      } else if (/\.tsx?$/.test(e.name)) out.push(join(root, next));
    }
  };
  walk('personal');
  return out;
}
