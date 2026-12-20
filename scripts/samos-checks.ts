import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { findSamosDir } from './samosDir.ts';

/** Owner-only checks against the private overlay and SamOS scripts. Skips cleanly anywhere else. */
const pluginDir = join(import.meta.dirname, '..', 'personal', 'samos-plugin');
if (existsSync(pluginDir)) {
  execFileSync('npx', ['vitest', 'run', 'personal/samos-plugin'], { stdio: 'inherit' });
}
const root = findSamosDir();
if (!root) {
  console.log('samos-checks: no SamOS folder (set SAMOS_DIR); skipped.');
} else {
  for (const t of ['test_cards.py', 'test_harness_queue.py']) {
    execFileSync('python3', [join(root, '.scripts', t)], { stdio: 'inherit' });
  }
}
