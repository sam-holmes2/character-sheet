import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const run = `import { onePlace } from ${JSON.stringify(join(import.meta.dirname, 'one-at-a-time.ts'))};`;
const args = (body: string) => ['--input-type=module', '-e', run + body];

describe.runIf(process.platform === 'darwin')('browser tests outside the queue', () => {
  const env = (extra: Record<string, string> = {}) => {
    const { CI: _ci, CS_TURN_ID: _turn, ...rest } = process.env;
    return { ...rest, CS_TURNS_DIR: mkdtempSync(join(tmpdir(), 'cs-place-')), CS_TURNS_MEMORY: '1', ...extra };
  };

  it('wait for each other, go ahead in the end, and get the place back when a run is killed', async () => {
    const e = env();
    const first = spawn('node', args("await onePlace('browser tests'); console.log('in'); setInterval(() => {}, 1000);"), { env: e });
    await new Promise((r) => first.stdout.once('data', r));
    const second = spawnSync('node', args("await onePlace('browser tests', 1); console.log('done');"), { env: e, encoding: 'utf8' });
    expect(second.stdout).toMatch(/held the place for 1 seconds[\s\S]*done/);
    first.kill('SIGKILL');
    await new Promise((r) => first.once('exit', r));
    const third = spawnSync('node', args("const give = await onePlace('browser tests', 20); console.log('mine'); give();"), { env: e, encoding: 'utf8' });
    expect(third.stdout).toBe('mine\n');
  }, 60_000);

  it('wait for room when memory is nearly full, then go ahead', () => {
    const full = spawnSync('node', args("await onePlace('browser tests', 1); console.log('done');"), { env: env({ CS_TURNS_MEMORY: '4' }), encoding: 'utf8' });
    expect(full.stdout).toMatch(/Memory is nearly full, so this waits[\s\S]*goes ahead[\s\S]*done/);
  }, 60_000);

  it('wait while a release check runs, but not for an ordinary run', async () => {
    const e = env();
    const turn = (...flags: string[]) => spawn('python3', [join(import.meta.dirname, 'turn.py'), 'mac', ...flags, '--', 'sh', '-c', 'echo; sleep 60'], { env: e });
    const ask = () => spawnSync('node', args("await onePlace('browser tests', 1); console.log('done');"), { env: e, encoding: 'utf8' }).stdout;
    for (const [flags, said] of [[['--first'], /A release check is running, so this waits[\s\S]*goes ahead[\s\S]*done/], [[], /^done\n$/]] as const) {
      const run = turn(...flags);
      await new Promise<void>((r) => run.stdout.on('data', (d) => String(d).includes('Started after') && r()));
      expect(ask()).toMatch(said);
      run.kill('SIGKILL');
      await new Promise((r) => run.once('exit', r));
      await new Promise((r) => setTimeout(r, 2500));
    }
  }, 60_000);

  it('never hold up a run that has its turn', () => {
    const inTurn = spawnSync('node', args("await onePlace('browser tests'); console.log('done');"), { env: env({ CS_TURN_ID: 'x' }), encoding: 'utf8' });
    expect(inTurn.stdout).toBe('done\n');
  }, 60_000);
});
