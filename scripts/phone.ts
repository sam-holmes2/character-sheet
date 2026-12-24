/** An Android emulator used the way a person uses a phone: real taps, the on-screen keyboard, whole-screen pictures. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _android as android, type Page } from 'playwright-core';

export let APP = 'uk.samholmes.charactersheet';
export const SDK = process.env.ANDROID_HOME ?? '/opt/homebrew/share/android-commandlinetools';
let serial = '';
let out = '';
const running = () => execFileSync(join(SDK, 'platform-tools', 'adb'), ['devices']).toString().includes(`${serial}\tdevice`);

/** Picks the emulator and where its pictures go, and starts it if it is off. It stays on for the next run. */
export async function usePhone(name: string, pictures: string, app = APP): Promise<void> {
  if (!name.startsWith('emulator-')) throw new Error(`${name} is not an emulator. These tests erase the app, so they never run on a real phone.`);
  if (!existsSync(SDK)) throw new Error('Set ANDROID_HOME to the Android SDK folder.');
  [serial, out, APP] = [name, pictures, app];
  mkdirSync(out, { recursive: true });
  if (running()) return;
  const emulator = join(SDK, 'emulator', 'emulator');
  const avd = execFileSync(emulator, ['-list-avds']).toString().split('\n').find((l) => /^[\w.-]+$/.test(l));
  if (!avd) throw new Error('This computer has no Android emulator set up.');
  console.log(`Starting ${avd}`);
  spawn(emulator, ['-avd', avd, '-port', serial.replace('emulator-', ''), '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-gpu', 'swiftshader_indirect'], { detached: true, stdio: 'ignore' }).unref();
  for (const end = Date.now() + 240_000; Date.now() < end; await sleep(2000)) {
    if (running() && sh('getprop sys.boot_completed').trim() === '1') return;
  }
  throw new Error(`${avd} did not start within 4 minutes`);
}

export const adb = (...a: string[]) => execFileSync(join(SDK, 'platform-tools', 'adb'), ['-s', serial, ...a], { maxBuffer: 1e8 });
export const sh = (command: string) => adb('shell', command).toString();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const picture = (name: string) => writeFileSync(join(out, `${name}.png`), adb('exec-out', 'screencap', '-p'));
export async function until(what: string, ready: () => boolean | Promise<boolean>, ms = 12_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await ready()) return;
  picture('stuck');
  throw new Error(`Waited too long for ${what}. See stuck.png in ${out}`);
}

export type Box = [left: number, top: number, right: number, bottom: number];
/** Where Android itself says a system bar or the keyboard is, in screen pixels. */
export function bar(type: 'ime' | 'statusBars' | 'navigationBars'): Box | undefined {
  const found = [...sh('dumpsys window').matchAll(new RegExp(`type=${type}\\b[^\\n]*?frame=\\[(-?\\d+),(-?\\d+)\\]\\[(\\d+),(\\d+)\\]`, 'g'))];
  return found.map((m) => m.slice(1).map(Number) as Box).filter((b) => b[3] > b[1]).pop();
}
export const keyboardUp = () => /mInputShown=true/.test(sh('dumpsys input_method'));

export let page!: Page;
export let close: () => Promise<void> = async () => {};
export async function attach(): Promise<void> {
  const device = (await android.devices()).find((d) => d.serial() === serial);
  if (!device) throw new Error(`${serial} is not running`);
  close = () => device.close();
  page = await (await device.webView({ pkg: APP })).page();
  page.setDefaultTimeout(8000);
}
export async function openApp(): Promise<void> {
  await close().catch(() => {});
  sh(`am start -W -n ${APP}/uk.samholmes.charactersheet.MainActivity`);
  await attach();
  await until('the app to draw', () => page.evaluate(() => document.querySelectorAll('button').length > 0));
  await page.evaluate(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes('generativelanguage.googleapis.com')) return real(input, init);
      if (!url.includes(':generateContent')) {
        return Response.json({ models: [{ name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] }] });
      }
      // The app also asks Google to write its next notifications. That is not an answer to the chat.
      if (String(init?.body).includes('write your next messages now')) return Response.json({ candidates: [{ content: { parts: [{ text: '{"messages":[]}' }] } }] });
      (window as unknown as { asked: string }).asked = String(init?.body ?? '');
      const { next = {}, slow = 0 } = window as unknown as { next?: object; slow?: number };
      Object.assign(window, { next: {}, slow: 0 });
      await new Promise((r) => setTimeout(r, slow));
      const answer = { reply: 'Made-up answer: that sounds like a good day.', options: [], changes: [], remember: [], summary: '', asked: [], settled: [], style: '', depth: 'unchanged', hardDay: false, interviewDone: false, messaging: 'none', ...next };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
    };
  });
  await sleep(1000);
}
export const stopApp = () => sh(`am force-stop ${APP}`);

/** The page starts below the status bar and, sideways, after the camera cut-out. Slow to ask, so kept until the phone turns. */
let corner: [number, number] | null = null;
export const turned = () => { corner = null; };
export function pageCorner(): [number, number] {
  const view = sh('dumpsys activity top').match(/CapacitorWebView\{[^}]*? (-?\d+),(-?\d+)-(\d+),(\d+)/);
  return view ? [Number(view[1]), Number(view[2])] : [0, bar('statusBars')?.[3] ?? 0];
}
/** The first visible match in the top pop-up, or on the page when none is open, in screen pixels. */
export async function where(selector: string, text = '', scroll = false): Promise<Box | null> {
  const found = await page.evaluate(([css, words, bring]) => {
    const root = [...document.querySelectorAll('[role=dialog], dialog[open]')].pop() ?? document;
    const el = [...root.querySelectorAll<HTMLElement>(css)]
      .find((e) => e.getClientRects().length && `${e.getAttribute('aria-label') ?? ''} ${e.innerText}`.includes(words));
    if (!el) return null;
    if (bring) el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom].map((n) => n * devicePixelRatio);
  }, [selector, text, scroll] as const);
  if (!found) return null;
  corner ??= pageCorner();
  const [dx, dy] = corner;
  return [found[0] + dx, found[1] + dy, found[2] + dx, found[3] + dy];
}
export async function tap(selector: string, text = ''): Promise<void> {
  // At some hours the app offers an activity by itself. People close it and carry on.
  if (await page.evaluate(() => !!document.querySelector('[role=dialog][aria-label=Activity]'))) {
    sh('input keyevent 4');
    await sleep(1000);
  }
  await until(`${selector} ${text}`, async () => (await where(selector, text)) !== null);
  await where(selector, text, true);
  await sleep(300);
  const box = (await where(selector, text))!;
  sh(`input tap ${Math.round((box[0] + box[2]) / 2)} ${Math.round((box[1] + box[3]) / 2)}`);
  await sleep(700);
}
export const type = async (words: string) => {
  await until('the keyboard', keyboardUp);
  sh(`input text "${words.replaceAll(' ', '%s')}"`);
  await sleep(700);
};
export const back = async () => {
  sh('input keyevent 4');
  await sleep(1000);
};
/**
 * Opens and closes the keyboard over and over. Each time the page must make room, then get all its height back.
 * Returns what went wrong. A picture taken too soon on a busy computer looks stuck, so this waits before it says so.
 */
export async function keyboardRounds(box: string, rounds: number): Promise<string[]> {
  const height = () => page.evaluate(() => Math.round(innerHeight * devicePixelRatio));
  const wait = async (ready: () => Promise<boolean>) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(200)) if (await ready()) return true;
    return false;
  };
  const tall = await height();
  const wrong: string[] = [];
  for (let i = 1; i <= rounds; i++) {
    await tap(box);
    if (!(await wait(async () => keyboardUp() && (await height()) < tall - 300))) wrong.push(`round ${i}: no room was made for the keyboard, page ${await height()} of ${tall}`);
    // By turns: the phone's own back, and leaving the box, as a button does.
    if (i % 2) await back();
    else await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    if (await wait(async () => !keyboardUp() && (await height()) >= tall - 3)) continue;
    picture(`keyboard-round-${i}`);
    wrong.push(`round ${i}: page ${await height()} of ${tall}, keyboard ${keyboardUp() ? 'open' : 'closed'}, Android says it is at ${JSON.stringify(bar('ime') ?? null)}`);
  }
  return wrong;
}
