/**
 * Puts the maker's private feedback page live (CS-528). Only the maker runs this, and it asks first.
 * Safe to run again: it keeps the notes and keys that are already there.
 *   node scripts/feedback-inbox/setup.ts          the real page, on the maker's own Cloudflare account
 *   node scripts/feedback-inbox/setup.ts --local  the same page on this computer only, to test it
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { addressesOf, onlyAccount, serves } from './addresses.ts';
import { SCHEMA } from './worker.ts';

const NAME = 'cs-alpha-feedback';
const APP = 'https://character-sheet.samuelsmanuals.com';
const WRANGLER = ['--yes', 'wrangler@4.173.1'];
const local = process.argv.includes('--local');
const work = mkdtempSync(join(tmpdir(), 'feedback-page-'));
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
let server: ChildProcess | undefined;

class Stop extends Error {}
function need(ok: unknown, why: string): asserts ok { if (!ok) throw new Stop(why); }

function cloudflare(why: string, args: string[], input?: string): string {
  try {
    return execFileSync('npx', [...WRANGLER, ...args], { cwd: work, env, encoding: 'utf8', input: input ?? '', stdio: 'pipe' });
  } catch (err) {
    const { stdout = '', stderr = '' } = err as { stdout?: string; stderr?: string };
    console.error(`${stdout}${stderr}`.trim().split('\n').slice(-6).join('\n'));
    throw new Stop(why);
  }
}

function layOut(database: string) {
  writeFileSync(join(work, 'wrangler.toml'), [
    `name = "${NAME}"`, 'pages_build_output_dir = "public"', 'compatibility_date = "2026-12-01"',
    '[[d1_databases]]', 'binding = "DB"', `database_name = "${NAME}"`, `database_id = "${database}"`, '',
  ].join('\n'));
}

/** Made the first time, then kept in the Mac's Keychain. Passed in by input, never on a command line, and never shown. */
function key(who: string): string {
  const read = () => {
    try {
      return execFileSync('security', ['find-generic-password', '-s', NAME, '-a', who, '-w'], { encoding: 'utf8', stdio: 'pipe' }).trim();
    } catch { return ''; }
  };
  if (!read()) execFileSync('security', ['-i'], { input: `add-generic-password -s ${NAME} -a ${who} -w ${randomBytes(24).toString('hex')}\n`, stdio: 'pipe' });
  const made = read();
  need(made.length >= 24, 'The keys could not be kept in the Keychain. Nothing was changed on Cloudflare.');
  return made;
}

async function goLive(): Promise<{ page: string; maker: string; helper: string }> {
  console.log('Checking your Cloudflare account...');
  const who = cloudflare('Cloudflare did not say who is signed in. Nothing was changed. If you are signed out, run: npx wrangler login', ['whoami', '--json']);
  const account = onlyAccount(who.slice(who.indexOf('{')));
  need(account, 'This needs exactly one Cloudflare account signed in, so the page can’t go in the wrong one. Nothing was changed.');
  const pages = () => {
    const said = cloudflare('Your pages could not be listed.', ['pages', 'project', 'list', '--json']);
    return said.slice(said.indexOf('['));
  };
  need(serves(new URL(APP).host, pages()), `The Cloudflare account signed in (${account}) is not the one with your Character Sheet website. Nothing was changed.`);
  console.log(`Signed in to Cloudflare as ${account}. It already has your Character Sheet website.

This puts your private feedback page live at https://${NAME}.pages.dev, on that account.
It keeps people's words, a contact or picture only if they add one, and the day. Nothing else.
Two keys open it: yours, and one for your assistant that can read but not delete. Both stay in this Mac's Keychain.
The app won't use the page until a later release.\n`);
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  ask.on('close', () => { if (!answered) { console.log('\nStopped. Nothing was changed.'); tidy(); process.exit(1); } });
  let answered = false;
  const typed = await ask.question('Type LIVE to approve that, or press Enter to stop: ');
  answered = true;
  ask.close();
  need(typed === 'LIVE', 'You stopped it. Nothing was changed.');
  const maker = key('maker');
  const helper = key('assistant');
  const database = () => {
    const said = cloudflare('Cloudflare did not answer. If it says you are signed out, run: npx wrangler login', ['d1', 'list', '--json']);
    return (JSON.parse(said.slice(said.indexOf('['))) as { name: string; uuid: string }[]).find((d) => d.name === NAME)?.uuid;
  };
  if (!database()) cloudflare('The place for the notes could not be made.', ['d1', 'create', NAME, '--jurisdiction', 'eu']);
  const id = database();
  need(id, 'The place for the notes could not be found.');
  layOut(id);
  cloudflare('The place for the notes could not be set up.', ['d1', 'execute', NAME, '--remote', '--yes', '--command', SCHEMA.replace(/\n/g, ' ')]);
  const addresses = () => addressesOf(NAME, pages());
  if (!addresses()) cloudflare('The page could not be made.', ['pages', 'project', 'create', NAME, '--production-branch', 'main']);
  // Cloudflare gives another address when someone else has the name. The keys must never be sent to theirs.
  need(addresses()?.includes(`${NAME}.pages.dev`), `Cloudflare gave the page a different address, so someone else may have ${NAME}.pages.dev. No key was sent anywhere. The setup needs a new name first.`);
  cloudflare('Your key could not be saved.', ['pages', 'secret', 'put', 'MAKER_KEY', '--project-name', NAME], maker);
  cloudflare('The assistant’s key could not be saved.', ['pages', 'secret', 'put', 'ASSISTANT_KEY', '--project-name', NAME], helper);
  cloudflare('The page could not be uploaded.', ['pages', 'deploy', '--branch', 'main', '--commit-dirty=true']);
  return { page: `https://${NAME}.pages.dev`, maker, helper };
}

function onThisComputer(): { page: string; maker: string; helper: string } {
  const [maker, helper] = [randomBytes(24).toString('hex'), randomBytes(24).toString('hex')];
  layOut('00000000-0000-0000-0000-000000000000');
  writeFileSync(join(work, '.dev.vars'), `MAKER_KEY=${maker}\nASSISTANT_KEY=${helper}\n`, { mode: 0o600 });
  cloudflare('The place for the notes could not be made.', ['d1', 'execute', NAME, '--local', '--command', SCHEMA.replace(/\n/g, ' ')]);
  server = spawn('npx', [...WRANGLER, 'pages', 'dev', '--port', '4197', '--ip', '127.0.0.1'], { cwd: work, env, stdio: 'ignore', detached: true });
  return { page: 'http://127.0.0.1:4197', maker, helper };
}

/** Proves the page before saying it is ready: private, takes notes only from the app, and both keys work. */
async function prove(page: string, maker: string, helper: string) {
  const get = (path: string, init: RequestInit = {}) => fetch(page + path, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init });
  const as = (k: string) => ({ authorization: `Basic ${btoa(`me:${k}`)}` });
  let status = 0;
  for (let i = 0; i < 40 && status !== 401; i += 1) {
    status = await get('/').then((r) => r.status, () => 0);
    if (status !== 401) await new Promise((done) => { setTimeout(done, 3000); });
  }
  need(status === 401, 'The page is not answering, or is not private. Don’t use it yet.');
  const words = `Setup test ${randomBytes(4).toString('hex')}`;
  const send = async (origin: string) => (await get('/note', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ words }) })).status;
  const notes = async (k: string) => {
    const res = await get('/notes.json', { headers: as(k) });
    need(res.status === 200, 'The notes could not be read back.');
    return (await res.json() as { notes: { id: string; words: string }[] }).notes;
  };
  need(await send('https://example.com') === 403, 'It took a note from another website. Don’t use it yet.');
  need(await send(APP) === 201, 'It would not take a note from the app.');
  need((await get('/notes.json', { headers: as('x'.repeat(48)) })).status === 401, 'A wrong key opened it. Don’t use it yet.');
  need((await notes(helper)).some((n) => n.words === words), 'The assistant’s key could not read the test note.');
  const id = (await notes(maker)).find((n) => n.words === words)?.id;
  need(id, 'Your key could not read the test note.');
  const remove = async (k: string) => (await get('/delete', { method: 'POST', headers: { ...as(k), origin: page }, body: new URLSearchParams({ id }) })).status;
  need(await remove(helper) === 403, 'The assistant’s key could delete notes. Don’t use it yet.');
  need(await remove(maker) === 303, 'The test note could not be deleted.');
  need(!(await notes(maker)).some((n) => n.id === id), 'The test note is still there.');
}

function tidy() {
  if (server?.pid) try { process.kill(-server.pid); } catch { /* already gone */ }
  rmSync(work, { recursive: true, force: true });
}

try {
  mkdirSync(join(work, 'functions'));
  mkdirSync(join(work, 'public'));
  for (const file of ['worker.ts', 'page.ts']) copyFileSync(join(import.meta.dirname, file), join(work, file));
  writeFileSync(join(work, 'functions', '[[path]].ts'), "export { onRequest } from '../page';\n");
  writeFileSync(join(work, 'public', 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  const { page, maker, helper } = local ? onThisComputer() : await goLive();
  if (!local) console.log('Uploaded. Checking it is private and works...');
  await prove(page, maker, helper);
  if (local) console.log('LOCAL TEST OK. Nothing on Cloudflare was touched.');
  else {
    // However this ends, the key does not stay on the clipboard.
    process.on('exit', () => { if (execFileSync('pbpaste', { encoding: 'utf8' }).trim() === maker) execFileSync('pbcopy', { input: '' }); });
    for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));
    execFileSync('pbcopy', { input: maker });
    console.log('DONE. Your page is live and private. It opens now: type any name, then paste for the password. Your key is already copied.');
    execFileSync('open', [page]);
    const wait = createInterface({ input: process.stdin, output: process.stdout });
    await wait.question('Once you are in, press Enter here and I’ll clear your key from the clipboard: ');
    wait.close();
    console.log(`Clearing it now. To copy it again: security find-generic-password -s ${NAME} -a maker -w | pbcopy`);
  }
} catch (err) {
  console.error(`NOT FINISHED. ${err instanceof Stop ? err.message : `Something unexpected happened: ${(err as Error).message}`}`);
  process.exitCode = 1;
} finally {
  tidy();
}
