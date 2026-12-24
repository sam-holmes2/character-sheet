import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = resolve('scripts/types.ts');
const turns = mkdtempSync(join(tmpdir(), 'types-turn-'));

/** A checkout whose stand-in tsc says when it starts and ends, and fails if told to. */
function checkout(name: string, exit = 0): string {
  const dir = join(turns, name);
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
  writeFileSync(join(dir, 'node_modules/.bin/tsc'), `#!/bin/sh\necho "${name} start" >> "${turns}/log"\nsleep 0.5\necho "${name} end" >> "${turns}/log"\nexit ${exit}\n`, { mode: 0o755 });
  return dir;
}
const env = (more: Record<string, string> = {}) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CS_TURN')));
  return { ...clean, CS_TURNS_DIR: turns, ...more };
};
const start = (dir: string) => new Promise<number | null>((done) => spawn('node', [script], { cwd: dir, env: env() }).on('close', done));

describe('type checks', () => {
  it('fails when the check fails', () => {
    expect(spawnSync('node', [script], { cwd: checkout('bad', 2), env: env() }).status).toBe(2);
  });

  it.runIf(process.platform === 'darwin')('go one checkout at a time', async () => {
    writeFileSync(join(turns, 'log'), '');
    expect(await Promise.all([start(checkout('a')), start(checkout('b')), start(checkout('c'))])).toEqual([0, 0, 0]);
    const log = spawnSync('cat', [join(turns, 'log')], { encoding: 'utf8' }).stdout.trim().split('\n');
    for (let i = 0; i < 6; i += 2) expect(log[i + 1]).toBe(log[i]!.replace('start', 'end'));
  });

  it.runIf(process.platform === 'darwin')('go ahead when the wait is too long, or in a run that has its turn', async () => {
    const holder = spawn('/usr/bin/lockf', ['-k', join(turns, 'types.lock'), 'sh', '-c', 'echo held; sleep 30'], { detached: true });
    try {
      await new Promise((held) => holder.stdout.once('data', held));
      const waited = spawnSync('node', [script], { cwd: checkout('late'), env: env({ CS_TYPES_WAIT: '1' }), encoding: 'utf8' });
      expect([waited.status, waited.stdout]).toEqual([0, expect.stringContaining('goes ahead')]);
      const inTurn = spawnSync('node', [script], { cwd: checkout('turn'), env: env({ CS_TURN_ID: 'x' }), encoding: 'utf8' });
      expect([inTurn.status, inTurn.stdout]).toEqual([0, '']);
    } finally {
      process.kill(-holder.pid!, 'SIGKILL');
    }
  });
});
