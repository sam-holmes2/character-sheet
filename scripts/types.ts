/**
 * npm run typecheck [-- tsc options]   type check, one checkout at a time
 *
 * Each check takes over half a gigabyte, so on this Mac parallel checkouts wait for each other instead of pushing the
 * computer into swap. An unchanged file is remembered from the last check, so a second one takes seconds.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOCKF = '/usr/bin/lockf';
const GAVE_UP = 75;
const extra = process.argv.slice(2);
// Relative, so it always means this checkout, even where node_modules is shared.
const check = ['node_modules/.bin/tsc', '--noEmit', '--incremental', '--tsBuildInfoFile', '.vite/types.tsbuildinfo', ...extra];
const run = (command: string, args: string[]) => {
  const done = spawnSync(command, args, { stdio: 'inherit' });
  if (done.error) throw done.error;
  return done.status ?? 1;
};
const plain = () => run(check[0]!, check.slice(1));

// A run that already has the Mac's turn never waits behind a check outside it. Elsewhere (GitHub) there is no crowd.
if (process.env.CS_TURN_ID || process.platform !== 'darwin' || !existsSync(LOCKF)) process.exit(plain());
const folder = process.env.CS_TURNS_DIR ?? join(homedir(), 'Library/Caches/character-sheet-turns');
mkdirSync(folder, { recursive: true });
const wait = process.env.CS_TYPES_WAIT ?? '600';
const status = run(LOCKF, ['-k', '-s', '-t', wait, join(folder, 'types.lock'), ...check]);
if (status === GAVE_UP) console.log(`Other type checks held the turn for ${wait} seconds, so this one goes ahead.`);
process.exit(status === GAVE_UP ? plain() : status);
