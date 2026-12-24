/**
 * Uses the app the way a person would and keeps a picture of every step.
 *
 *   npm run journey -- web "tap See Steve’s example" "tap Quests" "see Quests"
 *   npm run journey -- phone "tap Quick picks" "look"
 *
 * Steps:  tap WORDS   the button, tab, link or box with those words, or a CSS selector starting with . # or [
 *         type TEXT   into the box last tapped        see WORDS   fails unless they are on screen
 *         back        phone Back, or Escape            press KEY   web only, such as Enter
 *         scroll      one screen down                  look        just the picture      wait SECONDS
 *
 *   web    this checkout's own code on its own port, as a first-time visitor. --small makes it phone-sized.
 *          Nothing outside this computer is reachable. It needs no turn, unless memory is nearly full: then it
 *          queues as a short run.
 *   phone  this checkout's app, freshly installed on the Android emulator beside any other copy, with stand-ins
 *          for Google. Builds the app if the code is newer. --keep carries on from the last journey's data.
 *   --first  for a release: goes ahead of ordinary runs wherever it has to queue.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from 'playwright-core';
import { onePlace } from './one-at-a-time.ts';

const APK = 'android/app/build/outputs/apk/journey/app-journey.apk';
const JAVA = '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home';

/** Runs in the page. The middle of the best visible match in the top pop-up, or on the page when none is open. */
export function findInPage([wanted, bring]: readonly [string, boolean]): { x: number; y: number; covered: string } | { seen: string[] } {
  const root = [...document.querySelectorAll('[role=dialog], dialog[open]')].filter((d) => d.getClientRects().length).pop() ?? document;
  const shown = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const css = /^[.#[]/.test(wanted);
  const all = [...root.querySelectorAll<HTMLElement>(css ? wanted : 'button, a, summary, label, input, textarea, select, [contenteditable=true], [role=button], [role=tab], [role=link], [role=option], [role=menuitem], [role=switch], [role=checkbox]')].filter(shown);
  const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
  const name = (e: HTMLElement) => tidy(e.getAttribute('aria-label') || e.innerText || (e as HTMLInputElement).labels?.[0]?.innerText || (e as HTMLInputElement).placeholder || e.title || e.querySelector('img')?.alt || '');
  const want = wanted.toLowerCase();
  const rank = (e: HTMLElement) => {
    const n = name(e).toLowerCase();
    return css || n === want ? 0 : n.startsWith(want) ? 1 : n.includes(want) ? 2 : 3;
  };
  const best = all.map((e) => ({ e, r: rank(e) })).filter((m) => m.r < 3).sort((a, b) => a.r - b.r)[0]?.e;
  if (!best) return { seen: [...new Set(all.map(name).filter(Boolean))].map((n) => n.slice(0, 40)) };
  if (bring) best.scrollIntoView({ block: 'center' });
  const r = best.getBoundingClientRect();
  const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
  const hit = document.elementFromPoint(x, y);
  const reached = !hit || best.contains(hit) || hit.contains(best) || hit.closest('label')?.control === best;
  return { x, y, covered: reached ? '' : `${hit.tagName.toLowerCase()}.${hit.className}` };
}

interface Device {
  tap(words: string): Promise<void>;
  type(text: string): Promise<void>;
  back(): Promise<void>;
  scroll(): Promise<void>;
  press?(key: string): Promise<void>;
  page(): Page;
  picture(file: string): Promise<void>;
  /** What went wrong behind the scenes. */
  problems(): string[];
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function find(page: Page, words: string) {
  let last: ReturnType<typeof findInPage> = { seen: [] };
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(200)) {
    last = await page.evaluate(findInPage, [words, true] as const);
    if ('x' in last && !last.covered) {
      await sleep(250); // It may still be sliding into place.
      last = await page.evaluate(findInPage, [words, false] as const);
      if ('x' in last && !last.covered) return last;
    }
  }
  throw new Error('x' in last ? `"${words}" is there, but ${last.covered} is on top of it` : `Nothing to tap called "${words}". There is: ${last.seen.slice(0, 40).join(' | ')}`);
}

async function web(small: boolean): Promise<Device> {
  const { chromium } = await import('playwright-core');
  const { createServer } = await import('vite');
  const { browserPath } = await import('./browser-path.ts');
  process.env.VITE_DEFAULT_SHEET = 'steve';
  delete process.env.CS_PLUGIN;
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, logLevel: 'error' });
  await server.listen();
  const url = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}`;
  const browser = await chromium.launch({ executablePath: browserPath(process.env.CS_CHROMIUM, chromium.executablePath()) });
  const context = await browser.newContext(small ? { viewport: { width: 412, height: 839 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } });
  const problems: string[] = [];
  await context.route((u) => !['127.0.0.1', 'localhost'].includes(u.hostname) && /^https?:$/.test(u.protocol), (r) => {
    problems.push(`tried to reach ${new URL(r.request().url()).hostname}`);
    return r.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console error: ${m.text()}`));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('button').length > 0);
  return {
    tap: async (words) => {
      const { x, y } = await find(page, words);
      await (small ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    },
    type: (text) => page.keyboard.type(text, { delay: 15 }),
    back: () => page.keyboard.press('Escape'),
    press: (key) => page.keyboard.press(key),
    scroll: async () => {
      await page.mouse.move(small ? 206 : 720, 450);
      await page.mouse.wheel(0, 600);
    },
    page: () => page,
    picture: async (file) => void (await page.screenshot({ path: file })),
    problems: () => problems,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

async function phone(apk: string, keep: boolean, out: string): Promise<Device> {
  const p = await import('./phone.ts');
  await p.usePhone('emulator-5580', out, 'uk.samholmes.charactersheet.journey');
  if (!keep) {
    try { p.adb('uninstall', p.APP); } catch { /* It was not installed. */ }
  }
  p.adb('install', '-r', apk);
  if (!keep) p.sh(`pm grant ${p.APP} android.permission.POST_NOTIFICATIONS || true`);
  await p.openApp();
  const { x: wide, y: high } = await p.page.evaluate(() => ({ x: innerWidth * devicePixelRatio, y: innerHeight * devicePixelRatio }));
  return {
    tap: async (words) => {
      const { x, y } = await find(p.page, words);
      const [dx, dy] = p.pageCorner();
      const ratio = await p.page.evaluate(() => devicePixelRatio);
      p.sh(`input tap ${Math.round(x * ratio + dx)} ${Math.round(y * ratio + dy)}`);
    },
    type: p.type,
    back: p.back,
    scroll: async () => void p.sh(`input swipe ${wide / 2 | 0} ${high * 0.75 | 0} ${wide / 2 | 0} ${high * 0.3 | 0} 400`),
    page: () => p.page,
    picture: async (file) => p.picture(basename(file, '.png')),
    problems: () => [],
    close: () => p.close(),
  };
}

export async function walk(device: Device, steps: string[], out: string): Promise<boolean> {
  const note = (line: string) => {
    console.log(line);
    appendFileSync(join(out, 'steps.txt'), `${line}\n`);
  };
  let ok = true;
  await sleep(800);
  await device.picture(join(out, '00-start.png'));
  for (const [i, step] of steps.entries()) {
    const [, verb = '', rest = ''] = step.match(/^(\S+)\s*([\s\S]*)$/) ?? [];
    const file = `${String(i + 1).padStart(2, '0')}-${step.replace(/\W+/g, '-').slice(0, 40).replace(/-$/, '')}.png`;
    try {
      if (verb === 'tap') await device.tap(rest);
      else if (verb === 'type') await device.type(rest);
      else if (verb === 'back') await device.back();
      else if (verb === 'scroll') await device.scroll();
      else if (verb === 'press' && device.press) await device.press(rest);
      else if (verb === 'wait') await sleep(Number(rest) * 1000);
      else if (verb === 'see') {
        await device.page().waitForFunction((w) => document.body.innerText.toLowerCase().includes(w), rest.toLowerCase(), { timeout: 8000 })
          .catch(() => { throw new Error(`"${rest}" never showed`); });
      } else if (verb !== 'look') throw new Error(`Unknown step "${step}". See the top of scripts/journey.ts.`);
      await sleep(600);
      note(`ok    ${step}   ${file}`);
    } catch (e) {
      note(`FAIL  ${step}: ${(e as Error).message.split('\n')[0]}   ${file}`);
      ok = false;
    }
    await device.picture(join(out, file)).catch((e: Error) => note(`no picture: ${e.message.split('\n')[0]}`));
    if (!ok) break;
  }
  for (const problem of new Set(device.problems())) note(`PROBLEM  ${problem}`);
  return ok && !device.problems().length;
}

const newest = (path: string): number => {
  const s = statSync(path);
  return s.isDirectory() ? Math.max(0, ...readdirSync(path).filter((n) => n !== 'build' && n !== '.gradle').map((n) => newest(join(path, n)))) : s.mtimeMs;
};

if (import.meta.main) {
  const { values: opt, positionals: [where, ...steps] } = parseArgs({
    allowPositionals: true,
    options: { small: { type: 'boolean' }, keep: { type: 'boolean' }, apk: { type: 'string' }, out: { type: 'string' }, first: { type: 'boolean' } },
  });
  if ((where !== 'web' && where !== 'phone') || !steps.length) {
    console.error('Say where and what: npm run journey -- web "tap Quests" "look". The steps are listed at the top of scripts/journey.ts.');
    process.exit(2);
  }
  const root = process.cwd();
  // Kept in the main checkout, because the checkout doing the work is deleted once its branch has joined.
  const main = dirname(resolve(execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim()));
  const stamp = new Date().toLocaleString('sv').replace(' ', '-').replaceAll(':', '');
  const out = opt.out ?? join(main, 'journeys.local', `${stamp}-${basename(root)}-${where}${opt.small ? '-small' : ''}`);
  mkdirSync(out, { recursive: true });

  const first = opt.first ? ['--first'] : [];
  // One more browser can be what tips a full computer into standing still.
  if (where === 'web' && !process.env.CS_TURN_ID && spawnSync('python3', [join(import.meta.dirname, 'turn.py'), 'memory']).status === 1) {
    console.log('Memory is nearly full, so this journey waits for a turn.');
    const again = ['scripts/in-turn.ts', 'mac', ...(opt.first ? first : ['--short']), 'node', 'scripts/journey.ts', 'web', '--out', out, ...(opt.small ? ['--small'] : []), '--', ...steps];
    process.exit(spawnSync('node', again, { stdio: 'inherit' }).status ?? 1);
  }
  if (where === 'phone' && process.env.CS_TURN_LANES !== 'phone') {
    const apk = resolve(APK);
    const built = existsSync(apk) ? statSync(apk).mtimeMs : 0;
    if (Math.max(...['src', 'public', 'index.html', 'package.json', 'android/app/src/main/java', 'android/app/src/main/res', 'android/app/build.gradle'].filter(existsSync).map(newest)) > built) {
      const env = { ...process.env, JAVA_HOME: process.env.JAVA_HOME ?? JAVA, ANDROID_HOME: process.env.ANDROID_HOME ?? '/opt/homebrew/share/android-commandlinetools' };
      const build = spawnSync('node', ['scripts/in-turn.ts', 'mac', ...first, 'sh', '-c', 'PATH="$PWD/node_modules/.bin:$PATH" node scripts/core-build.ts android && cd android && sh ./gradlew assembleJourney'], { stdio: 'inherit', env });
      if (build.status !== 0) process.exit(build.status ?? 1);
    }
    const again = ['scripts/in-turn.ts', 'phone', ...first, 'node', 'scripts/journey.ts', 'phone', '--out', out, '--apk', apk, ...(opt.keep ? ['--keep'] : []), '--', ...steps];
    process.exit(spawnSync('node', again, { stdio: 'inherit' }).status ?? 1);
  }

  // The place goes back when this process ends.
  if (where === 'web') await onePlace('browser tests');
  const device = where === 'web' ? await web(!!opt.small) : await phone(opt.apk!, !!opt.keep, out);
  const ok = await walk(device, steps, out).finally(() => device.close().catch(() => {}));
  console.log(`${ok ? 'PASSED' : 'FAILED'}. Pictures: ${out}`);
  process.exit(ok ? 0 : 1);
}
