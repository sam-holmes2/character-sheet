import { FakeDriveHttp } from '../../src/dev/fakeDriveHttp';
import {
  test as harnessTest,
  expect,
  expectHealthyLayout,
  expectA11yClean,
  expectSecurityHeaders,
  type BlockedRequest,
} from './harness';
import { noteLines } from './covered';

export { expect, expectHealthyLayout, expectA11yClean, expectSecurityHeaders, type BlockedRequest };

export interface CsOptions {
  phoneContext: boolean;
  /** Most specs start past the first-visit welcome; welcome.spec turns this off. */
  welcomeSeen: boolean;
}

export interface CsFixtures {
  fakeDrive: FakeDriveHttp;
  phoneSignIns: string[];
  _csEnv: void;
}

export const test = harnessTest.extend<CsOptions & CsFixtures>({
  phoneContext: [false, { option: true }],
  welcomeSeen: [true, { option: true }],
  fakeDrive: async ({}, use) => {
    await use(new FakeDriveHttp());
  },
  phoneSignIns: async ({}, use) => {
    await use([]);
  },
  _csEnv: [
    async ({ page, context, fakeDrive, phoneContext, phoneSignIns, welcomeSeen, _verifyGates }, use, info) => {
      void _verifyGates;
      if (welcomeSeen) {
        await context.addInitScript(() => localStorage.setItem('cs-welcome-seen-v1', '1'));
      }
      // Route Google endpoints to FakeDriveHttp (LIFO over harness default-deny).
      await context.route('https://accounts.google.com/gsi/client', (r) =>
        r.fulfill({
          contentType: 'text/javascript',
          body: `window.google={accounts:{oauth2:{initTokenClient:(c)=>({requestAccessToken:()=>c.callback({access_token:'tok',expires_in:3600})})}}};`,
        }),
      );
      await context.route('https://www.googleapis.com/**', async (r) => {
        const q = r.request();
        const h = q.headers();
        const res = await fakeDrive.fetch(q.url(), {
          method: q.method(),
          body: q.postData() ?? undefined,
          headers: { Authorization: h.authorization, ...(h['if-match'] ? { 'If-Match': h['if-match'] } : {}) },
        });
        await r.fulfill({ status: res.status, body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
      });

      if (phoneContext) {
        await ctxInstallCapacitorMock(context, phoneSignIns);
      }

      const morning = new Date();
      morning.setHours(10, 0, 0, 0);
      await page.clock.install({ time: morning });

      const noted = await noteLines(page, info);
      await use();
      await noted();
    },
    { auto: true },
  ],
});

async function ctxInstallCapacitorMock(context: Parameters<Parameters<typeof test>[2]>[0]['context'], signIns: string[]) {
  await context.exposeFunction('__csNativeCall', (method: string, opts: { interactive?: boolean }) => {
    if (method === 'authorize') signIns.push(opts?.interactive ? 'prompt' : 'silent');
    if (method === 'authorize' && !opts?.interactive && !signIns.includes('prompt')) return { error: 'SIGN_IN_NEEDED' };
    return { accessToken: 'tok' };
  });
  await context.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & { __csNativeCall(m: string, o: unknown): Promise<{ error?: string }> };
    const methods = (...names: string[]) => names.map((name) => ({ name, rtype: 'promise' }));
    w.androidBridge = { postMessage: () => undefined };
    w.Capacitor = {
      PluginHeaders: [
        { name: 'GoogleDriveAuth', methods: methods('authorize', 'clearToken') },
        { name: 'Haptics', methods: methods('impact', 'notification') },
        { name: 'App', methods: [...methods('minimizeApp', 'removeListener'), { name: 'addListener', rtype: 'callback' }] },
        {
          name: 'LocalNotifications',
          methods: [
            ...methods(
              'createChannel',
              'checkPermissions',
              'requestPermissions',
              'getPending',
              'cancel',
              'schedule',
              'getDeliveredNotifications',
              'removeDeliveredNotifications',
              'removeListener',
            ),
            { name: 'addListener', rtype: 'callback' },
          ],
        },
      ],
      nativePromise: async (plugin: string, method: string, opts: unknown) => {
        if (plugin === 'LocalNotifications') {
          if (method === 'checkPermissions' || method === 'requestPermissions') return { display: 'prompt' };
          if (method === 'getPending' || method === 'getDeliveredNotifications') return { notifications: [] };
          return {};
        }
        if (plugin !== 'GoogleDriveAuth') return {};
        const res = await w.__csNativeCall(method, opts);
        if (res.error) throw Object.assign(new Error(res.error), { code: res.error });
        return res;
      },
      nativeCallback: () => 'cb',
    };
  });
}

/**
 * The sheet as saved in this browser (IndexedDB), as JSON text. Saves are asynchronous, so a
 * test that reloads should first poll this for its change; otherwise a busy runner can reload
 * before the write lands.
 */
export async function savedSheetJson(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open('character_sheet_v2');
        // Looked before the app had made it: creating it here would leave the app an empty one it cannot open.
        open.onupgradeneeded = () => open.transaction!.abort();
        open.onerror = () => resolve('');
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('kv')) { db.close(); return resolve(''); }
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('sheet');
          get.onsuccess = () => resolve(JSON.stringify(get.result ?? null));
          get.onerror = () => resolve('');
        };
      }),
  );
}
