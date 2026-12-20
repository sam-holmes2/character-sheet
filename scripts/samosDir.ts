import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Private SamOS root if this machine has one: `SAMOS_DIR`, else the first `SamOS`
 * under any Google Drive mount. Never a fixed account path, so the shared core stays
 * free of personal identifiers (guarded by scripts/no-personal-paths.test.ts).
 */
export function findSamosDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  if (env.SAMOS_DIR) return existsSync(env.SAMOS_DIR) ? env.SAMOS_DIR : null;
  const cloud = join(home, 'Library', 'CloudStorage');
  if (!existsSync(cloud)) return null;
  for (const d of readdirSync(cloud).filter((n) => n.startsWith('GoogleDrive-')).sort()) {
    const root = join(cloud, d, 'My Drive', 'SamOS');
    if (existsSync(root)) return root;
  }
  return null;
}
