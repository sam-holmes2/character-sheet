import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { findSamosDir } from './samosDir.ts';

type Env = Record<string, string | undefined>;
export interface StandInData { env: Record<string, string>; remove(): void }

/** The owner's own SamOS, whatever SAMOS_DIR says. */
const realSamosDir = () => findSamosDir({});
const resolved = (path: string) => { try { return realpathSync(path); } catch { return null; } };

/**
 * A throwaway folder for a test server that loads the private add-on: an empty sheet folder, and a SamOS holding
 * only copies of the scripts, which take the folder they are run from as their store. Copies, because some follow a
 * link back to the real folder. No personal file is in reach.
 */
export function makeStandInData(samos: string | null = findSamosDir()): StandInData {
  const root = mkdtempSync(join(tmpdir(), 'cs-stand-in-'));
  const env: Record<string, string> = { CS_LOCAL_DATA: join(root, 'local-data') };
  mkdirSync(env.CS_LOCAL_DATA);
  if (samos && existsSync(join(samos, '.scripts'))) {
    env.SAMOS_DIR = join(root, 'SamOS');
    const [from, to] = [join(samos, '.scripts'), join(env.SAMOS_DIR, '.scripts')];
    mkdirSync(to, { recursive: true });
    for (const file of readdirSync(from)) if (file.endsWith('.py')) copyFileSync(join(from, file), join(to, file));
  }
  return { env, remove: () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }) };
}

/** Throws unless a server started with `env` can only reach stand-in data. Never names what it found. */
export function refuseRealData(env: Env, samos: string | null = realSamosDir()): void {
  if (!env.CS_LOCAL_DATA) throw new Error('Refusing to start: CS_LOCAL_DATA is not set, so the add-on would read the owner\'s real data. Use makeStandInData().');
  const data = resolved(env.CS_LOCAL_DATA);
  if (!data) throw new Error('Refusing to start: CS_LOCAL_DATA is not a folder that exists. Use makeStandInData().');
  if (existsSync(join(data, 'my-sheet.json'))) throw new Error('Refusing to start: CS_LOCAL_DATA holds a real sheet. Use makeStandInData().');
  const real = samos && resolved(samos);
  if (!real) return;
  for (const name of ['SAMOS_DIR', 'CS_CARDS_VAULT', 'SAMOS_VAULT']) {
    const dir = env[name] && resolved(env[name]);
    if (dir && (dir === real || dir.startsWith(real + sep))) throw new Error(`Refusing to start: ${name} is the owner's real SamOS folder. Use makeStandInData().`);
  }
}

/** The owner's own server is on 5173. A check never opens it. */
export function refuseOwnersServer(url: string): void {
  if (new URL(url).port === '5173') throw new Error('Refusing to run: port 5173 serves the owner\'s real sheet. Leave CS_URL out and the check starts its own server.');
}
