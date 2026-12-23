/**
 * Uses the Android app as a person would, on an emulator: real taps, the on-screen keyboard and whole-screen
 * pictures. Run it before every release, with the last release and the new build as debug APKs (one debug key):
 *
 *   npm run phone -- --from old.apk --to new.apk [--serial emulator-5580] [--out folder]
 *
 * It erases the app on that phone, so it only accepts emulators. The person, chat and AI key are made up, and
 * Google's answers are stand-ins: nothing leaves the emulator.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { _android as android, type Page } from 'playwright-core';

const APP = 'uk.samholmes.charactersheet';
const { values: args } = parseArgs({
  options: { from: { type: 'string' }, to: { type: 'string' }, serial: { type: 'string', default: 'emulator-5580' }, out: { type: 'string' } },
});
const { from, to, serial } = args;
if (!from || !to || !existsSync(from) || !existsSync(to)) throw new Error('Give two debug APKs: --from <last release> --to <new build>');
if (!serial.startsWith('emulator-')) throw new Error(`${serial} is not an emulator. This test erases the app, so it never runs on a real phone.`);
const sdk = process.env.ANDROID_HOME;
if (!sdk) throw new Error('Set ANDROID_HOME to the Android SDK folder.');
if (!execFileSync(join(sdk, 'platform-tools', 'adb'), ['devices']).toString().includes(`${serial}\tdevice`)) {
  throw new Error(`${serial} is not running. Start it with: $ANDROID_HOME/emulator/emulator -avd <name> -port ${serial.replace('emulator-', '')}`);
}
const out = args.out ?? mkdtempSync(join(tmpdir(), 'cs-phone-'));
mkdirSync(out, { recursive: true });

const adb = (...a: string[]) => execFileSync(join(sdk, 'platform-tools', 'adb'), ['-s', serial, ...a], { maxBuffer: 1e8 });
const sh = (command: string) => adb('shell', command).toString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const picture = (name: string) => writeFileSync(join(out, `${name}.png`), adb('exec-out', 'screencap', '-p'));
async function until(what: string, ready: () => boolean | Promise<boolean>, ms = 12_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await ready()) return;
  picture('stuck');
  throw new Error(`Waited too long for ${what}. See stuck.png in ${out}`);
}

const failures: string[] = [];
function check(what: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failures.push(what);
}

type Box = [left: number, top: number, right: number, bottom: number];
/** Where Android itself says a system bar or the keyboard is, in screen pixels. */
function bar(type: 'ime' | 'statusBars' | 'navigationBars'): Box | undefined {
  const found = [...sh('dumpsys window').matchAll(new RegExp(`type=${type}\\b[^\\n]*?frame=\\[(-?\\d+),(-?\\d+)\\]\\[(\\d+),(\\d+)\\]`, 'g'))];
  return found.map((m) => m.slice(1).map(Number) as Box).filter((b) => b[3] > b[1]).pop();
}
const keyboardUp = () => /mInputShown=true/.test(sh('dumpsys input_method'));

let page!: Page;
let close: () => Promise<void> = async () => {};
async function attach(): Promise<void> {
  const device = (await android.devices()).find((d) => d.serial() === serial);
  if (!device) throw new Error(`${serial} is not running`);
  close = () => device.close();
  page = await (await device.webView({ pkg: APP })).page();
  page.setDefaultTimeout(8000);
}
async function openApp(): Promise<void> {
  await close().catch(() => {});
  sh(`am start -W -n ${APP}/.MainActivity`);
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
const stopApp = () => sh(`am force-stop ${APP}`);

/** The page starts below the status bar and, sideways, after the camera cut-out. Slow to ask, so kept until the phone turns. */
let corner: [number, number] | null = null;
function pageCorner(): [number, number] {
  const view = sh('dumpsys activity top').match(/CapacitorWebView\{[^}]*? (-?\d+),(-?\d+)-(\d+),(\d+)/);
  return view ? [Number(view[1]), Number(view[2])] : [0, bar('statusBars')?.[3] ?? 0];
}
/** The first visible match in the top pop-up, or on the page when none is open, in screen pixels. */
async function where(selector: string, text = '', scroll = false): Promise<Box | null> {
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
async function tap(selector: string, text = ''): Promise<void> {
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
const type = async (words: string) => {
  await until('the keyboard', keyboardUp);
  sh(`input text "${words.replaceAll(' ', '%s')}"`);
  await sleep(700);
};
const back = async () => {
  sh('input keyevent 4');
  await sleep(1000);
};

const LOG = '.cs-journal-log';
const LATEST = `${LOG} .cs-journal-msg:last-of-type`;
const CHAT_BOX = '.cs-journal-input textarea';
const SEND = '.cs-journal-input [type=submit]';
async function chatFits(name: string, keyboard: boolean): Promise<void> {
  await until(keyboard ? 'the keyboard' : 'the keyboard to close', () => keyboardUp() === keyboard);
  await sleep(900);
  picture(name);
  const edge = (keyboard ? bar('ime') : bar('navigationBars'))?.[1] ?? 0;
  const [log, latest, box, send] = [await where(LOG), await where(LATEST), await where(CHAT_BOX), await where(SEND)];
  const place = JSON.stringify({ edge, log, latest, box, send });
  check(`${name}: the text box is above the ${keyboard ? 'keyboard' : 'gesture bar'}`, !!box && box[3] <= edge, place);
  check(`${name}: Send is above the ${keyboard ? 'keyboard' : 'gesture bar'}`, !!send && send[3] <= edge, place);
  check(`${name}: the end of the latest message shows`, !!log && !!latest && latest[3] <= Math.min(edge, log[3] + 3) && latest[3] > log[1] + 40, place);
}
const draft = () => page.evaluate((css) => document.querySelector<HTMLTextAreaElement>(css)?.value, CHAT_BOX);
/** What the app last sent to Google, which here is only our stand-in. */
const asked = () => page.evaluate(() => (window as unknown as { asked?: string }).asked ?? '');
/** Long enough to feel slow if the app draws or reads too much: about a year of daily chatting. */
const [OLD_CHAT, OPEN_CHAT] = [4000, 1000];
const saved = () => page.evaluate(() => new Promise<number>((ok, no) => {
  const open = indexedDB.open('character_sheet_v2', 1);
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const chat = open.result.transaction('kv').objectStore('kv').get('chat:c2');
    chat.onsuccess = () => { open.result.close(); ok(chat.result?.messages.length ?? 0); };
  };
}));
/** Sends what is typed and waits for the stand-in answer to be saved. */
async function sendAndWait(): Promise<void> {
  const had = await saved();
  await tap(SEND);
  await until('a reply', async () => (await saved()) === had + 2, 30_000);
  await sleep(500);
}
/** The longest the screen froze while something happened, in milliseconds. An emulator is slower than a phone. */
async function longestFreeze(during: () => Promise<void>): Promise<number> {
  await page.evaluate(() => {
    const w = window as unknown as { freeze: number; watching: boolean };
    w.freeze = 0;
    w.watching = true;
    let last = performance.now();
    const frame = (now: number) => {
      w.freeze = Math.max(w.freeze, now - last);
      last = now;
      if (w.watching) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await during();
  return page.evaluate(() => {
    const w = window as unknown as { freeze: number; watching: boolean };
    w.watching = false;
    return Math.round(w.freeze);
  });
}
/** What the stand-in says next, in the shape Google is asked for. */
const nextAnswer = (next: object, slow = 0) => page.evaluate((given) => { Object.assign(window, given); }, { next, slow });
const MAX_FREEZE = 700;
const messagesShown = () => page.evaluate(() => document.querySelectorAll('.cs-journal-msg').length);

type Records = Record<string, unknown>;
const records = () => page.evaluate(() => new Promise<Records>((ok, no) => {
  const open = indexedDB.open('character_sheet_v2', 1);
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const store = open.result.transaction('kv').objectStore('kv');
    const keys = store.getAllKeys();
    const all = store.getAll();
    all.onsuccess = () => {
      open.result.close();
      ok(Object.fromEntries(keys.result.map((k, i) => [String(k), all.result[i]])));
    };
  };
}));
/** History too long to type by hand, in the shapes the app stores. */
const addHistory = () => page.evaluate((sizes) => new Promise<void>((ok, no) => {
  const at = (day: number, minute: number) => new Date(Date.UTC(2026, 10, day, 9, minute)).toISOString();
  const chat = (id: string, day: number, length: number) => ({
    id, source: 'app', startedAt: at(day, 0),
    messages: Array.from({ length }, (_, i) => ({ id: `${id}-${i}`, from: i % 2 ? 'me' : 'ai', text: `Message ${i}: “climbing” 🧗, then soup.\nA second line.`, at: at(day, i) })),
  });
  const open = indexedDB.open('character_sheet_v2', 1);
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const work = open.result.transaction('kv', 'readwrite');
    const kv = work.objectStore('kv');
    kv.put({ geminiKey: 'made-up-key', provider: 'byo-gemini', chatBackend: 'byo-gemini' }, 'settings');
    kv.put({ style: 'Kind, short sentences', facts: [{ id: 'f1', text: 'Climbs on Tuesdays', at: at(20, 1), chatId: 'c1', said: 'I climb on Tuesdays' }], interview: 'done', chatId: 'c2' }, 'companion');
    for (const c of [chat('c1', 1, sizes[0]), chat('c2', 21, sizes[1])]) kv.put(c, `chat:${c.id}`);
    // Android sets a check-in reminder only for someone who has checked in.
    const sheet = kv.get('sheet');
    sheet.onsuccess = () => kv.put({ ...sheet.result, lastCheckInAt: new Date().toISOString() }, 'sheet');
    work.oncomplete = () => { open.result.close(); ok(); };
    work.onabort = () => no(work.error);
  };
}), [OLD_CHAT, OPEN_CHAT] as const);

/** Every screen with something to type in, and the taps that reach it from the sheet. */
const TYPING: [screen: string, taps: [selector: string, text?: string][]][] = [
  ['main-quest', [['.csf-main']]],
  ['new-quest', [['.csm-bar [data-tab=quests]'], ['.csm-fab']]],
  ['skill', [['.csm-bar [data-tab=skills]'], ['button', 'Add']]],
  ['enemy', [['.csm-bar [data-tab=enemies]'], ['button', 'Add']]],
  ['allies', [['.csf-tiles button', 'Allies'], ['button', 'Add']]],
  ['weapons', [['.csf-tiles button', 'Weapons'], ['button', 'Add'], ['button', 'Custom item']]],
  ['armor', [['.csf-tiles button', 'Armor'], ['button', 'Add'], ['button', 'Custom item']]],
  ['story', [['.csf-tiles button', 'Story'], ['button', '+ Event']]],
  ['check-in', [['.csf-checkin']]],
  ['settings-personality', [['.csf-more button', 'Settings'], ['.cs-settings-row', 'Personality']]],
  ['settings-advanced', [['.csf-more button', 'Settings'], ['.cs-settings-row', 'Advanced']]],
];
/** Marks the boxes of the top pop-up, or of the page when none is open, and names them. */
const markFields = () => page.evaluate(() => {
  const picker = /^(button|checkbox|color|date|datetime-local|file|image|month|radio|range|reset|submit|time|week)$/;
  document.querySelectorAll('[data-typed]').forEach((e) => e.removeAttribute('data-typed'));
  const root = [...document.querySelectorAll('[role=dialog], dialog[open]')].pop() ?? document;
  return [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')]
    .filter((e) => !(e instanceof HTMLInputElement && picker.test(e.type)) && !e.readOnly && !e.disabled && e.getClientRects().length)
    .slice(0, 12)
    .map((e, i) => {
      e.dataset.typed = String(i);
      return (e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.placeholder || `box ${i + 1}`).split('\n')[0].slice(0, 40);
    });
});
async function everyBox(screen: string): Promise<void> {
  const names = await markFields();
  check(`${screen}: has somewhere to type`, names.length > 0);
  if (!names.length) picture(`${screen}-empty`);
  for (const [i, name] of names.entries()) {
    const field = `[data-typed="${i}"]`;
    if (!(await where(field))) continue;
    await tap(field);
    await until(`the keyboard for ${screen}, ${name}`, keyboardUp, 5000).catch(() => {});
    await sleep(700);
    const edge = bar('ime')?.[1] ?? 0;
    const box = await where(field);
    const seen = await page.evaluate((css) => {
      const e = document.querySelector<HTMLElement>(css);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, Math.max(r.top, 0) + Math.min(14, r.height / 2));
      const save = e.closest('form')?.querySelector<HTMLElement>('[type=submit]')?.getBoundingClientRect();
      return { focused: document.activeElement === e, onTop: e.contains(hit), over: hit?.className, saveBottom: save ? save.bottom : 0, page: innerHeight, bars: !!document.querySelector('.csm-bar')?.getClientRects().length };
    }, field);
    const ok = keyboardUp() && !!box && box[1] >= 0 && Math.min(box[3], box[1] + 100) <= edge && !!seen?.focused && seen.onTop && !seen.bars && seen.saveBottom <= seen.page + 1;
    if (!ok) picture(`${screen}-${name.replace(/\W+/g, '-')}`);
    check(`${screen}: "${name}" and its button stay above the keyboard`, ok, JSON.stringify({ box, edge, ...seen }));
    if (keyboardUp()) await back();
  }
}
async function toSheet(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    if (keyboardUp()) await back();
    if (!(await page.evaluate(() => !!document.querySelector('[role=dialog], dialog[open]')))) break;
    await back();
  }
  if (await where('.csm-bar')) await tap('.csm-bar [data-tab=sheet]');
}

/** Taps something Android draws itself, such as the list a drop-down opens. */
async function tapAndroid(text: RegExp): Promise<void> {
  let box: string[] | null = null;
  await until(`${text} on Android's own screen`, () => {
    sh('uiautomator dump /sdcard/cs-screen.xml');
    const node = [...sh('cat /sdcard/cs-screen.xml').matchAll(/<node [^>]*>/g)].map((m) => m[0]).find((n) => text.test(n.match(/ text="([^"]*)"/)?.[1] ?? ''));
    box = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/) ?? null;
    return box !== null;
  });
  const [x1, y1, x2, y2] = box!.slice(1).map(Number);
  sh(`input tap ${(x1 + x2) / 2 | 0} ${(y1 + y2) / 2 | 0}`);
  await sleep(1000);
}
/** What Android itself is holding for later, title and words. */
const remindersSet = () => page.evaluate(async () => {
  const { Capacitor } = window as unknown as { Capacitor: { Plugins: { LocalNotifications: { getPending(): Promise<{ notifications: { title: string; body: string }[] }> } } } };
  return (await Capacitor.Plugins.LocalNotifications.getPending()).notifications.map((n) => `${n.title}: ${n.body}`);
});
const isSet = async (words: string) => (await remindersSet()).some((n) => n.includes(words));
/** The words on Android's own screen, such as the lock screen or the notification list. */
const androidWords = () => {
  sh('uiautomator dump /sdcard/cs-screen.xml');
  return sh('cat /sdcard/cs-screen.xml');
};
/** Notifications of the app that Android is showing now. */
const showing = () => sh('dumpsys notification --noredact').split(/(?=NotificationRecord\()/).filter((n) => n.startsWith('NotificationRecord(') && n.includes(`pkg=${APP}`));
const PIN = '1234';
const lock = async () => {
  sh('input keyevent 223');
  await sleep(1500);
  sh('input keyevent 224');
  await sleep(1500);
};
const unlock = async () => {
  sh('wm dismiss-keyguard');
  await sleep(1000);
  sh(`input text ${PIN}`);
  sh('input keyevent 66');
  await sleep(1500);
};

/** Stock pictures a build can show: files named by their hash, which its code spells out. */
function stockPictures(apk: string): { files: Set<string>; named: Set<string> } {
  const files = new Set(execFileSync('unzip', ['-Z1', apk], { maxBuffer: 1e8 }).toString().match(/[0-9a-f]{64}(?=\.\w+$)/gm) ?? []);
  const code = execFileSync('unzip', ['-p', apk, 'assets/public/assets/*.js'], { maxBuffer: 1e9 }).toString();
  return { files, named: new Set(code.match(/[0-9a-f]{64}/g) ?? []) };
}
const allyPicture = () => page.evaluate(() => {
  const img = document.querySelector<HTMLImageElement>('[role=dialog] article img');
  return img ? { src: img.src.split('/').pop(), drawn: img.complete && img.naturalWidth > 0 } : null;
});
async function openAlly(): Promise<void> {
  await tap('.csf-tiles button', 'Allies');
  await until('the ally', async () => !!(await allyPicture())?.drawn).catch(() => {});
}

const rotate = async (sideways: boolean) => {
  sh('settings put system accelerometer_rotation 0');
  sh(`settings put system user_rotation ${sideways ? 1 : 0}`);
  corner = null;
  await sleep(2500);
};

try {
  sh('settings put secure show_ime_with_hard_keyboard 1');
  await rotate(false);
  if (sh(`pm list packages ${APP}`).includes(APP)) adb('uninstall', APP);

  // A new player on the last release.
  adb('install', from);
  await openApp();
  await tap('.cs-quickstart input:not([type=file])');
  await type('Mira');
  await back();
  await tap('button', 'Start blank');
  await tap('.csf-main');
  await tap('input');
  await type('Climb the north wall');
  await back();
  await tap('button', 'Save Main Quest');
  await sleep(1000);
  await tap('.csf-tiles button', 'Allies');
  await tap('button', 'Add');
  await tap('input[placeholder]');
  await type('Rowan');
  await back();
  await tap('button', 'Artwork');
  await tap('button[aria-pressed=false]');
  // Up to v2.0.2, pressing back here closed every pop-up and lost the ally.
  await tap('button', 'Close');
  await tap('[type=submit]');
  await toSheet();
  await openAlly();
  const picture1 = await allyPicture();
  await toSheet();
  await addHistory();
  stopApp();
  await openApp();
  await tap('.csm-bar [data-tab=chat]');
  await tap(CHAT_BOX);
  await type('Typed before the update');
  // Up to v2.0.1 the keyboard covered Send, so people had to close it first.
  await back();
  await sendAndWait();
  const before = await records();
  check('setup: the name, Main Quest and chat were saved', JSON.stringify(before.sheet).includes('Climb the north wall') && JSON.stringify(before['chat:c2']).includes('Typed before the update'));

  // The update, installed over the top like a real one.
  stopApp();
  adb('install', '-r', to);
  await openApp();
  picture('after-update');
  const after = await records();
  for (const [key, value] of Object.entries(before)) {
    // A new version adds a safety copy of the sheet, so there only the older copies must remain.
    const kept = key === 'sheetSafetyCopies'
      ? (value as unknown[]).every((copy) => (after[key] as unknown[]).some((c) => isDeepStrictEqual(c, copy)))
      : isDeepStrictEqual(value, after[key]);
    check(`update: ${key} is unchanged`, kept);
  }
  const opening = Date.now();
  await tap('.csm-bar [data-tab=chat]');
  await until('the chat', async () => (await messagesShown()) > 0);
  console.log(`      a chat of ${OPEN_CHAT + 2} messages opened in ${Date.now() - opening} ms, including the tap`);
  check('update: the chat reopens at the latest message', await page.evaluate(() => [...document.querySelectorAll('.cs-journal-msg')].pop()?.textContent?.includes('Made-up answer') ?? false));
  const swipe = async (down: boolean) => {
    for (let i = 0; i < 4; i++) sh(`input swipe 540 ${down ? 700 : 1500} 540 ${down ? 1500 : 700} 150`);
    await sleep(500);
  };
  const scrolling = await longestFreeze(async () => { await swipe(true); await swipe(false); });
  check(`update: a long chat scrolls smoothly (longest freeze ${scrolling} ms)`, scrolling < MAX_FREEZE);
  await tap(CHAT_BOX);
  const typing = await longestFreeze(() => type('Typing in a long chat'));
  check(`update: typing in a long chat keeps up (longest freeze ${typing} ms)`, typing < MAX_FREEZE && (await draft()) === 'Typing in a long chat', String(await draft()));
  await sendAndWait();
  await back();
  for (let i = 0; i < 10 && (await where('button', 'Show earlier messages')); i++) await tap('button', 'Show earlier messages');
  check('update: every earlier message can be reached', (await messagesShown()) === OPEN_CHAT + 4, `${await messagesShown()} of ${OPEN_CHAT + 4}`);
  await back();
  await tap('.csm-bar [data-tab=chat]');
  await tap('.cs-journal-head-actions button', 'Settings');
  await until('the notes', async () => !!(await where('textarea')));
  check('update: what it knows about you still shows', await page.evaluate(() => [...document.querySelectorAll('textarea')].some((t) => t.value === 'Climbs on Tuesdays')));
  picture('about-us');
  await tap('button', 'Back to chat');

  // Chatting back and forth.
  await chatFits('chat', false);
  await tap(CHAT_BOX);
  await chatFits('chat-keyboard', true);
  await type('A made up message long enough that the text box has to grow onto a second line');
  await chatFits('chat-typed', true);
  await sendAndWait();
  await chatFits('chat-answered', true);
  const sent = await asked();
  check('update: earlier messages are used in the chat', sent.includes('Typed before the update'));
  await type('When do I go climbing on Tuesdays');
  await sendAndWait();
  check('update: what it knows about you is used in the chat', (await asked()).includes('Climbs on Tuesdays'));

  // Back closes the keyboard first and the chat second.
  await type('Half a thought');
  await back();
  await chatFits('chat-back', false);
  check('back: the first press keeps the chat and the draft', (await draft()) === 'Half a thought', String(await draft()));

  // Another app, then back again.
  await tap(CHAT_BOX);
  await until('the keyboard', keyboardUp);
  sh('am start -W -a android.settings.SETTINGS');
  await sleep(1500);
  sh(`am start -W -n ${APP}/.MainActivity`);
  await sleep(1500);
  check('switching apps: the draft is still there', (await draft()) === 'Half a thought', String(await draft()));
  if (!keyboardUp()) await tap(CHAT_BOX);
  await chatFits('chat-returned', true);

  // Sideways and upright again.
  await back();
  await rotate(true);
  picture('sideways');
  check('sideways: the draft is still there', (await draft()) === 'Half a thought', String(await draft()));
  await tap(CHAT_BOX);
  await until('the keyboard', keyboardUp);
  await sleep(900);
  picture('sideways-keyboard');
  const [box, edge] = [await where(CHAT_BOX), bar('ime')?.[1] ?? 0];
  check('sideways: the text box is above the keyboard', !!box && box[1] >= 0 && box[3] <= edge, JSON.stringify({ box, edge }));
  await back();
  await rotate(false);
  await tap(CHAT_BOX);
  await chatFits('chat-upright-again', true);

  await back();
  await back();
  check('back: the second press closes the chat', (await where(CHAT_BOX)) === null);
  await sleep(500);
  picture('home');
  const nav = await where('.csm-bar');
  check('home: the bottom bar is back', !!nav && nav[3] <= (bar('navigationBars')?.[3] ?? 0), JSON.stringify(nav));

  // Someone updating has never been asked about notifications. The app asks first, then Android does.
  const allowed = () => /POST_NOTIFICATIONS: granted=true/.test(sh(`dumpsys package ${APP}`));
  check('permission: nothing is allowed before they say yes', !allowed());
  await tap('.csm-bar [data-tab=chat]');
  await tap('button', 'Sounds good');
  await sleep(1000);
  picture('permission');
  await tapAndroid(/^allow$/i);
  check('permission: saying yes allows notifications', allowed());

  // A reminder asked for in the chat, due in three minutes.
  const due = new Date(Date.now() + 3 * 60_000);
  const say = async (words: string) => {
    await tap(CHAT_BOX);
    await type(words);
    await sendAndWait();
  };
  await nextAnswer({ reply: 'Your reminder is set.', changes: [{ kind: 'reminder', name: 'Water the plants', title: 'Water the plants', time: due.toTimeString().slice(0, 5) }] });
  await say('Remind me to water the plants');
  await until('the reminder', () => isSet('Water the plants'), 8000).catch(() => {});
  check('chat: a reminder asked for is set on the phone', await isSet('Water the plants'), (await remindersSet()).join(' | '));

  // Something coming up that the sheet will ask about, then a change to how often it messages.
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString('sv');
  await nextAnswer({ remember: [{ text: 'Has a job interview', kind: 'plan', day: tomorrow, time: '13:00', ask: 'How did the interview go?', big: true, sensitive: false }] });
  await say('I have a job interview tomorrow');
  await until('the follow-up', () => isSet('How did the interview go?'), 8000).catch(() => {});
  check('chat: a follow-up is waiting', await isSet('How did the interview go?'), (await remindersSet()).join(' | '));

  // Their own boss, with a minion, added with a tap and still there after a restart.
  await nextAnswer({ changes: [{ kind: 'enemy', name: 'The Grey Fog', custom: true, creature: 'wraith', minions: ['Scrolling in bed until noon'] }] });
  await say('Add my own enemy called The Grey Fog');
  await back();
  picture('boss-offer');
  await tap('button', 'Tap to add');
  type Boss = { name: string; minions?: { name: string }[] };
  const fog = (all: Records) => (all.sheet as { enemies: Boss[] }).enemies.find((e) => e.name === 'The Grey Fog');
  const hasFog = (all: Records) => fog(all)?.minions?.some((m) => m.name === 'Scrolling in bed until noon') ?? false;
  await until('the boss to be saved', async () => hasFog(await records()), 8000).catch(() => {});
  check('chat: their own boss and its minion are added', hasFog(await records()));

  // A reply that comes after they leave, on a locked phone.
  sh(`locksettings set-pin ${PIN}`);
  await nextAnswer({ reply: 'A made-up late reply.' }, 6000);
  await tap(CHAT_BOX);
  await type('Tell me something while I am away');
  await tap(SEND);
  // While attached, Playwright keeps the page marked as visible, so the app would think it is still open.
  await close();
  sh('input keyevent 3');
  await lock();
  const landed = (words: string) => showing().find((n) => n.includes(words));
  await until('the late reply', () => !!landed('A made-up late reply.'), 30_000).catch(() => {});
  check('notification: a reply after leaving pops up', !!landed('A made-up late reply.'));
  const left = due.getTime() - Date.now();
  await until('the reminder to arrive', () => !!landed('Water the plants'), Math.max(left, 0) + 240_000).catch(() => {});
  check('notification: the reminder set by chat arrives', !!landed('Water the plants'));
  console.log(`      it arrived ${Math.round((Date.now() - due.setSeconds(0, 0)) / 1000)} seconds after its time`);
  await lock();
  picture('locked');
  const words = androidWords();
  check('locked phone: the lock screen is up', /keyguard|lock_icon|lockscreen/i.test(words));
  check('locked phone: nothing they or the sheet wrote shows', !/late reply|Water the plants|Your sheet/.test(words));
  await unlock();
  sh('cmd statusbar expand-notifications');
  await sleep(1500);
  picture('notifications');
  await tapAndroid(/A made-up late reply\./);
  await sleep(2500);
  await attach();
  check('notification: tapping the reply opens the chat with it', await page.evaluate(() => [...document.querySelectorAll('.cs-journal-msg')].pop()?.textContent?.includes('A made-up late reply.') ?? false));
  picture('reply-opened');
  sh(`locksettings clear --old ${PIN}`);

  stopApp();
  await openApp();
  check('restart: the boss, its minion, the reminder and the follow-up are kept', hasFog(await records()) && JSON.stringify((await records()).sheet).includes('Water the plants') && (await isSet('How did the interview go?')), (await remindersSet()).join(' | '));
  await toSheet();

  await openAlly();
  const picture2 = await allyPicture();
  picture('ally');
  check('update: the chosen ally picture still shows', !!picture1?.drawn && picture2?.drawn === true && picture2.src === picture1.src, JSON.stringify({ picture1, picture2 }));
  await toSheet();
  const [old, next] = [stockPictures(from), stockPictures(to)];
  const missing = [...old.named].filter((hash) => old.files.has(hash) && !next.files.has(hash));
  check(`update: every stock picture the last release could show is still there (${old.named.size})`, old.named.size > 0 && !missing.length, missing.slice(0, 5).join(', '));

  // Back closes one pop-up at a time, so nothing half made is lost.
  await tap('.csf-tiles button', 'Allies');
  await tap('button', 'Add');
  await tap('input[placeholder]');
  await type('Willow');
  await back();
  await tap('button', 'Change picture');
  await back();
  check('back: only the top pop-up closes', await page.evaluate(() => document.querySelector<HTMLInputElement>('[aria-label="Add Ally"] input')?.value === 'Willow'));
  await toSheet();

  // Check-in reminders off and on, without restarting.
  await tap('.csf-more button', 'Settings');
  await tap('.cs-settings-row', 'Messages');
  const choose = async (label: string, choice: RegExp) => {
    await page.evaluate((words) => document.querySelectorAll('label').forEach((l) => l.toggleAttribute('data-here', l.innerText.includes(words))), label);
    await tap('label[data-here] select');
    await tapAndroid(choice);
    await sleep(2500);
  };
  await choose('How often I start a chat', /^Every 2 days$/);
  check('settings: changing how often it messages keeps the follow-up', await isSet('How did the interview go?'), (await remindersSet()).join(' | '));
  const pick = async (choice: RegExp) => {
    await choose('Check-in reminder', choice);
    return isSet('Check-in due');
  };
  await pick(/^Every 2 hours$/);
  check('reminders: Off cancels the check-in reminder', !(await pick(/^Off$/)));
  check('reminders: turning them on again sets one straight away', await pick(/^Every 4 hours$/), (await remindersSet()).join(', '));
  picture('reminders');
  await toSheet();

  // The pictures to pick from all draw.
  for (const tile of ['Weapons', 'Armor']) {
    await tap('.csf-tiles button', tile);
    await tap('button', 'Add');
    const blank = () => page.evaluate(async () => {
      const top = [...document.querySelectorAll('[role=dialog], dialog[open]')].pop()!;
      const all = [...top.querySelectorAll('img')];
      for (const img of all) img.scrollIntoView();
      await new Promise((ok) => setTimeout(ok, 1000));
      return { all: all.length, blank: all.filter((i) => !(i.complete && i.naturalWidth)).map((i) => i.src.split('/').pop()) };
    });
    await until('the pictures', async () => (await blank()).blank.length === 0).catch(() => {});
    const seen = await blank();
    picture(`${tile}-pictures`);
    check(`${tile}: every picture to pick from draws (${seen.all})`, seen.all > 0 && !seen.blank.length, seen.blank.slice(0, 4).join(', '));
    await toSheet();
  }

  // Everywhere else someone can type.
  for (const [screen, taps] of TYPING) {
    try {
      for (const [selector, text] of taps) await tap(selector, text);
      await everyBox(screen);
      await toSheet();
    } catch (err) {
      picture(`${screen}-stuck`);
      check(`${screen}: opens (${(err as Error).message.split('\n')[0]})`, false);
      stopApp();
      await openApp();
    }
  }

  // A backup of everything, restored into a fresh install.
  sh('rm -f /sdcard/Download/character-sheet-backup*');
  await tap('.csf-more button', 'Settings');
  const kept = await records();
  await tap('button', 'Save a backup');
  await tapAndroid(/^save$/i);
  const saving = Date.now();
  const file = () => sh('ls -s /sdcard/Download/ | grep character-sheet-backup || true').trim();
  let size = '';
  await until('the backup file', async () => {
    const last = size;
    size = file();
    await sleep(300);
    return size !== '' && !size.startsWith('0 ') && size === last;
  }, 60_000);
  console.log(`      a backup with ${OLD_CHAT + OPEN_CHAT} messages was written about ${Date.now() - saving} ms after choosing Save: ${size}`);
  check('backup: the AI key is left out', sh('grep -c made-up-key /sdcard/Download/character-sheet-backup* || true').trim() === '0');
  await close();
  adb('uninstall', APP);
  adb('install', to);
  await openApp();
  await toSheet();
  await tap('.csf-more button', 'Settings');
  await tap('.cs-settings-row', 'Restore');
  // While attached, Playwright answers the app's confirm box itself, so let go before choosing the file.
  const file1 = (await where('input[type=file]', '', true))!;
  await close();
  sh(`input tap ${Math.round(file1[0] + 80)} ${Math.round((file1[1] + file1[3]) / 2)}`);
  await sleep(2000);
  await tapAndroid(/^character-sheet-backup.*json$/);
  await tapAndroid(/^ok$/i);
  const restoring = Date.now();
  await sleep(500);
  await attach();
  await until('every chat to be restored', async () => (await saved()) === (kept['chat:c2'] as { messages: unknown[] }).messages.length, 60_000);
  console.log(`      it was restored within ${Date.now() - restoring} ms of tapping OK`);
  await sleep(1500);
  picture('restored');
  const restored = await records();
  // A file cannot hold a field that is there but empty.
  const asFile = (value: unknown) => JSON.parse(JSON.stringify(value));
  for (const [key, value] of Object.entries(kept)) {
    // A new install asks about messages again, and works out follow-ups from the notes it got back.
    if (key === 'pendingEdits' || key === 'sheetSafetyCopies' || key === 'outreach') continue;
    const expected = key === 'settings' ? Object.fromEntries(Object.entries(value as Records).filter(([k]) => k !== 'geminiKey')) : value;
    check(`backup: ${key} is restored unchanged`, isDeepStrictEqual(asFile(expected), asFile(restored[key])));
  }
  check('backup: their own boss and its minion come back', hasFog(restored));
  check('backup: how often it messages comes back', (restored.outreach as { prefs: { everyDays: number } } | undefined)?.prefs.everyDays === 2);
} catch (err) {
  picture('stopped');
  check(`finished every step (${(err as Error).message.split('\n')[0]})`, false);
} finally {
  sh('settings put system user_rotation 0');
  sh(`locksettings clear --old ${PIN} || true`);
  await close().catch(() => {});
}
console.log(`\n${failures.length ? `FAILED: ${failures.length}` : 'PASSED'}. Pictures: ${out}`);
process.exit(failures.length ? 1 : 0);
