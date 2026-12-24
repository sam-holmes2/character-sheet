import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOCKF = '/usr/bin/lockf';

/**
 * Hold the Mac's one place for browser tests started outside the queue, so parallel checkouts wait for each other
 * instead of pushing the computer into swap. Whoever has the place also waits while memory is nearly full, by the same
 * measure as the queue, or a release check is running. After waitSeconds a run goes ahead anyway. Returns the call that gives it back. It also goes back if this process
 * dies. A run in the queue already has its turn, and a hosted computer has no crowd, so neither waits.
 */
export async function onePlace(name: string, waitSeconds = Number(process.env.CS_PLACE_WAIT ?? 900)): Promise<() => void> {
  if (process.env.CI || process.env.CS_TURN_ID || process.platform !== 'darwin' || !existsSync(LOCKF)) return () => {};
  const folder = process.env.CS_TURNS_DIR ?? join(homedir(), 'Library/Caches/character-sheet-turns');
  mkdirSync(folder, { recursive: true });
  const start = Date.now();
  // The holder ends when our end of its input closes, which happens however this process ends.
  const holder = spawn(LOCKF, ['-k', '-s', '-t', String(waitSeconds), join(folder, `${name}.lock`), 'sh', '-c', 'echo held; cat >/dev/null'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const notice = setTimeout(() => console.log(`Waiting for other ${name} outside the queue to finish. A run through scripts/turn.py keeps a place in line instead.`), 2000);
  const held = await new Promise<boolean>((done) => {
    holder.stdout.once('data', () => done(true));
    holder.once('exit', () => done(false));
    holder.once('error', () => done(false));
  });
  clearTimeout(notice);
  if (!held) console.log(`Other ${name} held the place for ${waitSeconds} seconds, so this one goes ahead.`);
  const busy = () => {
    const said = spawnSync('python3', [join(import.meta.dirname, 'turn.py'), 'memory'], { encoding: 'utf8' });
    return said.status === 1 ? said.stdout.trim() : '';
  };
  for (let told = false, why = ''; held && (why = busy()); told = true) {
    if (Date.now() - start > waitSeconds * 1000) {
      console.log(`${why}, but this has waited ${waitSeconds} seconds, so it goes ahead.`);
      break;
    }
    if (!told) console.log(`${why}, so this waits.`);
    await new Promise((r) => setTimeout(r, Math.min(10, waitSeconds) * 1000));
  }
  holder.unref();
  holder.stdout.destroy();
  (holder.stdin as unknown as { unref?: () => void }).unref?.();
  return () => holder.stdin.end();
}
