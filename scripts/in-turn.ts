/**
 * Runs a heavy command in its turn (scripts/turn.py), so parallel checkouts on one computer queue by themselves:
 * node scripts/in-turn.ts mac [--first|--short] <command>
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const [lanes, ...rest] = process.argv.slice(2);
const start = rest.findIndex((a) => !a.startsWith('--'));
const [flags, command] = [rest.slice(0, start), rest.slice(start)];
const inherit = { stdio: 'inherit' } as const;
// A hosted runner has the machine to itself, and the queue needs a Mac's or Linux's file locks.
const queued = !process.env.CI && process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0;
const run = queued
  ? spawnSync('python3', [join(import.meta.dirname, 'turn.py'), lanes!, ...flags, '--', ...command], { ...inherit, env: { ...process.env, CS_TURN_CALLERS: `${process.pid} ${process.ppid}` } })
  : spawnSync(command[0]!, command.slice(1), inherit);
process.exit(run.status ?? 1);
