import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitCommonDir, missingCoreExports, notPassed, overlayTestFiles, unlinkedOverlay } from './overlayTests.ts';
import { findSamosDir } from './samosDir.ts';

/** Owner-only checks against the private overlay and SamOS scripts. Skips cleanly anywhere else. */
const root = join(import.meta.dirname, '..');
const missing = unlinkedOverlay(root, gitCommonDir(root));
if (missing) {
  console.error(`samos-checks: this worktree has no private add-on, so its tests would be skipped.\n  Fix: ln -s ${missing} ${join(root, 'personal')}`);
  process.exit(1);
}
if (existsSync(join(root, 'personal'))) {
  const gaps = await missingCoreExports(root);
  if (gaps.length) {
    console.error(`samos-checks: the private add-on needs ${gaps.length} name(s) this core does not export, so it would break at start-up:\n${gaps.map((g) => `  ${g}`).join('\n')}`);
    process.exit(1);
  }
  const expected = overlayTestFiles(root);
  const out = mkdtempSync(join(tmpdir(), 'samos-checks-'));
  const report = join(out, 'vitest.json');
  try {
    // These start real scripts, which take longer than 5 seconds on a busy computer.
    execFileSync('npx', ['vitest', 'run', 'personal', '--testTimeout=30000', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`], { cwd: root, stdio: 'inherit' });
  } catch {
    // Reported below, file by file.
  }
  const results = existsSync(report) ? (JSON.parse(readFileSync(report, 'utf8')).testResults as { name: string; status: string }[]) : [];
  rmSync(out, { recursive: true, force: true });
  const bad = notPassed(expected, results, root);
  if (bad.length) {
    console.error(`samos-checks: ${bad.length} of ${expected.length} private add-on test files did not load, run or pass:\n${bad.map((f) => `  ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`samos-checks: all ${expected.length} private add-on test files passed.`);
}
const samos = findSamosDir();
if (!samos) {
  console.log('samos-checks: no SamOS folder (set SAMOS_DIR); skipped.');
} else {
  for (const t of ['test_cards.py', 'test_harness_queue.py']) {
    execFileSync('python3', [join(samos, '.scripts', t)], { stdio: 'inherit' });
  }
}
