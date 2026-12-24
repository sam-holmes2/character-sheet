import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'vitest';

const TURN = join(import.meta.dirname, 'turn.py');
async function until(ready: () => boolean | Promise<boolean>, ms = 45_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await ready()) return;
  throw new Error('waited too long');
}

/** A queue of its own for one test, so the tests can run at the same time. */
function bench(onTestFinished: TestContext['onTestFinished']) {
  const dir = mkdtempSync(join(tmpdir(), 'cs-turns-'));
  const started: ChildProcess[] = [];
  /** Runs a turn from its own made-up checkout. `file` appears once its command is running. */
  function turn(args: string[], { checkout = `c${started.length}`, env = {} }: { checkout?: string; env?: Record<string, string> } = {}) {
    const cwd = join(dir, checkout);
    mkdirSync(cwd, { recursive: true });
    const inherited = { ...process.env };
    for (const name of Object.keys(inherited)) if (name.startsWith('CS_TURN')) delete inherited[name]; // This may itself be inside a turn.
    const p = spawn('python3', [TURN, ...args], { cwd, env: { ...inherited, CS_TURNS_DIR: join(dir, 'state'), CS_TURNS_MEMORY: '1', CS_TURNS_ROOM: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    started.push(p);
    let text = '';
    p.stdout!.on('data', (d) => (text += d));
    p.stderr!.on('data', (d) => (text += d));
    const exit = new Promise<number | null>((ok) => p.on('close', ok));
    return { p, exit, text: () => text };
  }
  async function status() {
    const t = turn(['status']);
    await t.exit;
    return t.text().trim();
  }
  const at = (name: string) => join(dir, name);
  /** A command that writes its process id to `name`, then stays for `seconds`, or until `leave` tells it to go. */
  const stay = (name: string, seconds = 90) => ['--', 'sh', '-c', `echo $$ > '${at(name)}'; for i in $(seq ${seconds * 10}); do [ -e '${at(name)}.over' ] && break; sleep 0.1; done`];
  /** Ends `name` once all the others are in the queue. A set time would run out before they join on a busy computer. */
  const leave = async (name: string, ...others: { text: () => string }[]) => {
    await until(() => others.every((o) => o.text().includes('Waiting')));
    writeFileSync(at(`${name}.over`), '');
  };
  const alive = (name: string) => {
    if (!existsSync(at(name))) return false;
    // A stopped process can stay listed as Z in a container, where nothing collects it.
    const state = spawnSync('ps', ['-o', 'stat=', '-p', readFileSync(at(name), 'utf8').trim()], { encoding: 'utf8' }).stdout.trim();
    return state !== '' && !state.startsWith('Z');
  };
  const keepers = () => readdirSync(at('state/queue')).map((f) => Number(f.replace('.json', '').split('-')[1]));
  /** A command that adds a line to `name` every tenth of a second. */
  const tick = (name: string, times = 600) => ['--', 'sh', '-c', `echo $$ > '${at(name)}'; for i in $(seq ${times}); do echo . >> '${at(`${name}.ticks`)}'; sleep 0.1; done`];
  const ticks = (name: string) => (existsSync(at(`${name}.ticks`)) ? readFileSync(at(`${name}.ticks`), 'utf8').length : 0);
  onTestFinished(async () => {
    for (const p of started) p.kill('SIGKILL');
    await until(() => status().then((s) => s === 'Free'));
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }, 120_000);
  return { turn, at, stay, leave, alive, keepers, tick, ticks };
}

test.concurrent('one at a time in a lane, in order, passing on the exit code and the end of the output', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const first = turn(['mac', ...stay('a')]);
  await until(() => existsSync(at('a')));
  const second = turn(['mac', '--', 'sh', '-c', `echo second >> '${at('order')}'; echo the end; exit 7`]);
  await until(() => second.text().includes('Waiting for c0'));
  const third = turn(['mac', '--', 'sh', '-c', `echo third >> '${at('order')}'`]);
  await leave('a', second, third);
  expect(await first.exit).toBe(0);
  expect(await second.exit).toBe(7);
  expect(second.text()).toContain('the end');
  expect(await third.exit).toBe(0);
  expect(readFileSync(at('order'), 'utf8')).toBe('second\nthird\n');
}, 120_000);

test.concurrent('the phone and the computer run side by side, unless memory is short or it is one checkout', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, alive } = bench(onTestFinished);
  turn(['mac', ...stay('mac')], { checkout: 'one' });
  await until(() => existsSync(at('mac')));
  const same = turn(['phone', ...stay('same')], { checkout: 'one' });
  await until(() => same.text().includes('Waiting for one'));
  same.p.kill('SIGKILL');
  const short = turn(['phone', ...stay('short')], { env: { CS_TURNS_MEMORY: '2' } });
  await until(() => short.text().includes('Waiting for one'));
  short.p.kill('SIGKILL');
  turn(['phone', ...stay('phone')]);
  await until(() => existsSync(at('phone')));
  expect(alive('mac')).toBe(true);
  expect(existsSync(at('same')) || existsSync(at('short'))).toBe(false);
}, 120_000);

test.concurrent('a caller that vanishes takes its command with it, and the next one starts', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, alive } = bench(onTestFinished);
  const gone = turn(['mac', ...stay('gone')]);
  await until(() => existsSync(at('gone')));
  const next = turn(['mac', ...stay('next', 0)]);
  gone.p.kill('SIGKILL');
  expect(await next.exit).toBe(0);
  expect(alive('gone')).toBe(false);
}, 120_000);

test.concurrent('if even the keeper is killed, the next one stops what was left running', async ({ expect, onTestFinished }) => {
  const { turn, at, alive, keepers } = bench(onTestFinished);
  // The command starts a second process in its own group, as Playwright does with its browsers.
  turn(['mac', '--', process.execPath, '-e', `
    const c = require('child_process').spawn('sleep', ['60'], { detached: true });
    require('fs').writeFileSync('${at('child')}', String(c.pid));
    require('fs').writeFileSync('${at('left')}', String(process.pid));
    setTimeout(() => {}, 60000);`]);
  await until(() => existsSync(at('left')));
  process.kill(keepers()[0]!, 'SIGKILL');
  expect(alive('left') && alive('child')).toBe(true);
  expect(await turn(['mac', '--', 'true']).exit).toBe(0);
  expect(alive('left') || alive('child')).toBe(false);
}, 120_000);

test.concurrent('a command past its limit is stopped', async ({ expect, onTestFinished }) => {
  const { turn, stay, alive } = bench(onTestFinished);
  const t = turn(['mac', '--limit', '0.02', ...stay('slow')]);
  expect(await t.exit).toBe(124);
  expect(t.text()).toContain('it passed 0.02 minutes');
  expect(alive('slow')).toBe(false);
}, 120_000);

test.concurrent('inside a turn, the same lane runs straight away and another lane is refused', async ({ expect, onTestFinished }) => {
  const { turn } = bench(onTestFinished);
  const inside = (lane: string) => turn(['mac', '--', 'python3', TURN, lane, '--', 'echo', 'inner ran']);
  const same = inside('mac');
  expect(await same.exit).toBe(0);
  expect(same.text()).toContain('inner ran');
  const other = inside('phone');
  expect(await other.exit).toBe(2);
  expect(other.text()).toContain('Ask for both');
}, 120_000);

test.concurrent('a release check goes ahead of ordinary runs', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const running = turn(['mac', ...stay('a')]);
  await until(() => existsSync(at('a')));
  const ordinary = turn(['mac', '--', 'sh', '-c', `echo ordinary >> '${at('order')}'`]);
  await until(() => ordinary.text().includes('Waiting'));
  const release = turn(['mac', '--first', '--', 'sh', '-c', `echo release >> '${at('order')}'`]);
  await leave('a', ordinary, release);
  await Promise.all([running.exit, ordinary.exit, release.exit]);
  expect(readFileSync(at('order'), 'utf8')).toBe('release\nordinary\n');
}, 120_000);

test.concurrent('background work pauses for an ordinary run, then carries on to the end', async ({ expect, onTestFinished }) => {
  const { turn, at, alive, ticks } = bench(onTestFinished);
  const untilTold = (name: string) => ['--', 'sh', '-c', `echo $$ > '${at(name)}'; until [ -e '${at(`${name}.over`)}' ]; do echo . >> '${at(`${name}.ticks`)}'; sleep 0.1; done`];
  const long = turn(['mac', '--background', ...untilTold('long')]);
  await until(() => ticks('long') > 3);
  const short = turn(['mac', ...untilTold('short')]);
  await until(() => existsSync(at('short')));
  const paused = ticks('long');
  await until(() => ticks('short') > 20);
  expect(ticks('long')).toBe(paused);
  expect(alive('long')).toBe(true);
  writeFileSync(at('short.over'), '');
  expect(await short.exit).toBe(0);
  await until(() => ticks('long') > paused);
  writeFileSync(at('long.over'), '');
  expect(await long.exit).toBe(0);
}, 120_000);

test.concurrent('held up too long, background work gets time nobody can interrupt', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, tick, ticks } = bench(onTestFinished);
  const env = { CS_TURNS_PATIENCE: '2,4' };
  turn(['mac', ...stay('a', 4)]);
  await until(() => existsSync(at('a')));
  const long = turn(['mac', '--background', ...tick('long')], { env });
  await until(() => long.text().includes('Waiting'));
  turn(['mac', ...stay('b', 1)]);
  await until(() => ticks('long') > 0);
  expect(existsSync(at('b'))).toBe(false);
  await until(() => existsSync(at('b')));
  expect(ticks('long')).toBeGreaterThan(20);
}, 120_000);

test.concurrent('two ordinary runs overlap when there is room, never three, and one checkout still waits for itself', async ({ expect, onTestFinished }) => {
  const { turn, at, stay } = bench(onTestFinished);
  const env = { CS_TURNS_ROOM: '1' };
  turn(['mac', ...stay('a')], { env, checkout: 'one' });
  await until(() => existsSync(at('a')));
  const again = turn(['mac', ...stay('again')], { env, checkout: 'one' });
  await until(() => again.text().includes('Waiting'));
  turn(['mac', ...stay('b')], { env, checkout: 'two' });
  await until(() => existsSync(at('b')));
  const third = turn(['mac', ...stay('c')], { env, checkout: 'three' });
  await until(() => third.text().includes('Waiting'));
  await new Promise((r) => setTimeout(r, 1500));
  expect(existsSync(at('c')) || existsSync(at('again'))).toBe(false);
}, 120_000);

test.concurrent('a release check shares the computer with nobody, whoever came first', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const env = { CS_TURNS_ROOM: '1' };
  const ordinary = turn(['mac', ...stay('ordinary')], { env });
  await until(() => existsSync(at('ordinary')));
  const release = turn(['mac', '--first', ...stay('release')], { env });
  await until(() => release.text().includes('Waiting'));
  await new Promise((r) => setTimeout(r, 1500));
  expect(existsSync(at('release'))).toBe(false);
  await leave('ordinary');
  await until(() => existsSync(at('release')));
  const later = [turn(['mac', ...stay('mac')], { env }), turn(['phone', ...stay('phone')], { env })];
  await until(() => later.every((t) => t.text().includes('Waiting')));
  await new Promise((r) => setTimeout(r, 1500));
  expect(existsSync(at('mac')) || existsSync(at('phone'))).toBe(false);
  await leave('release');
  await until(() => existsSync(at('mac')) && existsSync(at('phone')));
  expect([await ordinary.exit, await release.exit]).toEqual([0, 0]);
}, 120_000);

test.concurrent('a short run goes ahead, until an ordinary one has waited long enough', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const order = async (file: string, patient: string) => {
    const env = { CS_TURNS_PATIENT: patient };
    const running = turn(['mac', ...stay(`${file}.a`)], { env });
    await until(() => existsSync(at(`${file}.a`)));
    const ordinary = turn(['mac', '--', 'sh', '-c', `echo ordinary >> '${at(file)}'`], { env });
    await until(() => ordinary.text().includes('Waiting'));
    const short = turn(['mac', '--short', '--', 'sh', '-c', `echo short >> '${at(file)}'`], { env });
    await leave(`${file}.a`, ordinary, short);
    await Promise.all([running.exit, ordinary.exit, short.exit]);
    return readFileSync(at(file), 'utf8');
  };
  expect(await order('fresh', '900')).toBe('short\nordinary\n');
  expect(await order('patient', '0')).toBe('ordinary\nshort\n');
}, 120_000);

test.concurrent('the next part of a long job keeps the place the job first had', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const place = String(BigInt(Date.now()) * 1_000_000n);
  const running = turn(['mac', ...stay('a')]);
  await until(() => existsSync(at('a')));
  const other = turn(['mac', '--', 'sh', '-c', `echo other >> '${at('order')}'`]);
  await until(() => other.text().includes('Waiting'));
  const part = turn(['mac', '--', 'sh', '-c', `echo part >> '${at('order')}'`], { env: { CS_TURN_PLACE: place } });
  await leave('a', other, part);
  await Promise.all([running.exit, other.exit, part.exit]);
  expect(readFileSync(at('order'), 'utf8')).toBe('part\nother\n');
}, 120_000);

test.concurrent('stops when the wrapper that asked for the turn is killed on its own', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, alive } = bench(onTestFinished);
  const wrapper = spawn('sleep', ['300']);
  onTestFinished(() => void wrapper.kill('SIGKILL'));
  const run = turn(['mac', ...stay('a')], { env: { CS_TURN_CALLERS: `${process.pid} ${wrapper.pid}` } });
  await until(() => alive('a'));
  wrapper.kill('SIGKILL');
  expect(await run.exit).toBe(143);
  await until(() => !alive('a'));
  expect(existsSync(at('a'))).toBe(true);
}, 120_000);

test.concurrent('two runs that each wait for the other do not hold the lane up for long', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const holder = turn(['mac', ...stay('holder')]);
  await until(() => existsSync(at('holder')));
  // As on 23 December 2026: one run lets every short run past, and the short run waits for anyone who has queued for long.
  const old = turn(['mac', '--', 'true'], { env: { CS_TURNS_PATIENT: '9999', CS_TURNS_IDLE: '4' } });
  await until(() => old.text().includes('Waiting for c0'));
  const short = turn(['mac', '--short', '--', 'true'], { env: { CS_TURNS_PATIENT: '0', CS_TURNS_IDLE: '4' } });
  await leave('holder', old, short);
  expect([await holder.exit, await old.exit, await short.exit]).toEqual([0, 0, 0]);
}, 120_000);

test.concurrent('a waiting run picks up new rules and keeps its place', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  turn(['mac', ...stay('holder')]);
  await until(() => existsSync(at('holder')));
  const second = turn(['mac', '--', 'sh', '-c', `echo second >> '${at('order')}'; exit 7`]);
  await until(() => second.text().includes('Waiting for c0'));
  const third = turn(['mac', '--', 'sh', '-c', `echo third >> '${at('order')}'`]);
  await until(() => third.text().includes('Waiting for c0'));
  const tickets = () => readdirSync(at('state/queue')).sort().map((f) => ({ f, rules: JSON.parse(readFileSync(at(`state/queue/${f}`), 'utf8') || '{}').rules as number }));
  const before = tickets().map((t) => t.f);
  // A copy that does not even parse is left alone.
  writeFileSync(at('state/turn.py'), 'RULES = 998\ndef broken(');
  await new Promise((r) => setTimeout(r, 2500));
  writeFileSync(at('state/new.py'), readFileSync(TURN, 'utf8').replace(/^RULES = \d+$/m, 'RULES = 999'));
  renameSync(at('state/new.py'), at('state/turn.py'));
  await until(() => tickets().filter((t) => t.rules === 999).length === 2);
  expect(tickets().map((t) => t.f)).toEqual(before);
  await leave('holder', second, third);
  expect([await second.exit, await third.exit]).toEqual([7, 0]);
  expect(readFileSync(at('order'), 'utf8')).toBe('second\nthird\n');
}, 120_000);

test.concurrent('says when only release checks are getting through', async ({ expect, onTestFinished }) => {
  const { turn, at, stay } = bench(onTestFinished);
  const env = { CS_TURNS_STALLED: '2' };
  turn(['mac', '--first', ...stay('release')], { env });
  await until(() => existsSync(at('release')));
  const waiting = turn(['mac', '--', 'true'], { env });
  await until(() => waiting.text().includes('STALLED: nothing ordinary has run on mac'));
  const status = turn(['status'], { env });
  await status.exit;
  expect(status.text()).toMatch(/^STALLED/);
}, 120_000);

test.concurrent('with memory nearly full, one run goes at a time and the lanes never stand idle, but a release check is not held up', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave, alive } = bench(onTestFinished);
  const env = { CS_TURNS_MEMORY: '2' };
  const mac = turn(['mac', ...stay('mac')], { env });
  await until(() => alive('mac'));
  const phone = turn(['phone', ...stay('phone')], { env });
  await until(() => phone.text().includes('Waiting for c0'));
  const release = turn(['phone', '--first', ...stay('release')], { env });
  await until(() => alive('release'));
  expect(alive('mac')).toBe(true);
  expect(existsSync(at('phone'))).toBe(false);
  const status = turn(['status'], { env });
  await status.exit;
  expect(status.text()).toMatch(/^MEMORY NEARLY FULL/);
  await leave('mac');
  await leave('release');
  expect([await mac.exit, await release.exit]).toEqual([0, 0]);
  await until(() => alive('phone'));
  const memory = turn(['memory'], { env });
  expect(await memory.exit).toBe(1);
}, 120_000);

test.concurrent('a place that is not a time is refused, saying what to use', async ({ expect, onTestFinished }) => {
  const { turn, at } = bench(onTestFinished);
  for (const place of ['first', '1798020350', '9'.repeat(19)]) {
    const run = turn(['mac', '--', 'touch', at('ran')], { env: { CS_TURN_PLACE: place } });
    expect(await run.exit).toBe(2);
    expect(run.text()).toMatch(/CS_TURN_PLACE is ".*nanoseconds: 19 digits/s);
  }
  expect(existsSync(at('ran'))).toBe(false);
}, 120_000);

test.concurrent('a bad entry in the queue stops neither status nor other runs', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const good = turn(['mac', ...stay('good')]);
  await until(() => existsSync(at('good')));
  // Held open, as a live run holds its entry, so they are not simply cleared away.
  const entries = { 'first-1.json': { id: 'first-1', lanes: ['phone'], checkout: '/x/worded', command: 'worded', since: 1, running: false, rank: 1, rules: 4 }, '5-5.json': { id: '5-5' }, '6-6.json': [] };
  for (const [name, entry] of Object.entries(entries)) writeFileSync(at(`state/queue/${name}`), JSON.stringify(entry));
  const hold = spawn('python3', ['-c', 'import fcntl,sys,time\nfs=[open(p) for p in sys.argv[1:]]\nfor f in fs: fcntl.flock(f, fcntl.LOCK_EX)\nprint("held", flush=True)\ntime.sleep(100)', ...Object.keys(entries).map((n) => at(`state/queue/${n}`))]);
  onTestFinished(() => void hold.kill('SIGKILL'));
  await new Promise((r) => hold.stdout.once('data', r));
  const status = turn(['status']);
  expect(await status.exit).toBe(0);
  expect(status.text()).toContain('c0: sh -c');
  expect(status.text()).toContain('worded: worded (waiting');
  const next = turn(['mac', '--', 'true']);
  await leave('good', next);
  expect([await good.exit, await next.exit]).toEqual([0, 0]);
}, 120_000);

test.concurrent('a run given an early place keeps its log while others finish and clear up', async ({ expect, onTestFinished }) => {
  const { turn, at, stay, leave } = bench(onTestFinished);
  const early = turn(['phone', ...stay('early')], { env: { CS_TURN_PLACE: '1000000000000000011', CS_TURNS_LOGS: '1' } });
  await until(() => existsSync(at('early')));
  for (let i = 0; i < 3; i++) expect(await turn(['mac', '--', 'true'], { env: { CS_TURNS_LOGS: '1' } }).exit).toBe(0);
  expect(readdirSync(at('state/logs')).some((f) => f.startsWith('1000000000000000011-'))).toBe(true);
  await leave('early');
  expect(await early.exit).toBe(0);
}, 120_000);

test('two different sets of rules never share a number, so the newest is always the one used', ({ expect, skip }) => {
  const main = spawnSync('git', ['show', 'main:scripts/turn.py'], { cwd: join(TURN, '../..'), encoding: 'utf8' });
  const [now, then] = [readFileSync(TURN, 'utf8'), main.stdout];
  if (main.status !== 0 || now === then) return skip();
  const number = (text: string) => Number(/^RULES = (\d+)$/m.exec(text)?.[1] ?? 0);
  // A lower number is an older copy, which hands over to the newer one.
  expect(number(now), 'scripts/turn.py differs from main: raise RULES above both').not.toBe(number(then));
});
