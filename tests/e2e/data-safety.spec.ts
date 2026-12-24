import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { createBlankSheet } from '../../src/domain/blankSheet';
import { build13Sheet } from '../../src/domain/build13Sheet.fixture';
import { expect, test } from './fixtures';

const DB = 'character_sheet_v2';
const mira = { ...createBlankSheet('2026-12-22'), name: 'Mira', inbox: [{ id: 'i1', text: 'Buy climbing chalk', createdAt: '2026-12-22T09:00:00.000Z' }] };

const put = (page: Page, entries: Record<string, unknown>) =>
  page.evaluate(({ DB, entries }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      for (const [k, v] of Object.entries(entries)) v === null ? tx.objectStore('kv').delete(k) : tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), { DB, entries });

const get = (page: Page, key: string) =>
  page.evaluate(({ DB, key }) => new Promise<any>((resolve) => {
    const open = indexedDB.open(DB, 1);
    open.onsuccess = () => {
      const req = open.result.transaction('kv').objectStore('kv').get(key);
      req.onsuccess = () => { open.result.close(); resolve(req.result ?? null); };
    };
  }), { DB, key });

/** Writes records from a page of the same site that never starts the app. */
async function seed(page: Page, entries: Record<string, unknown>) {
  // Its own empty icon stops the browser asking the site for a missing favicon.
  await page.route('**/seed', (r) => r.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,"><title>Seed</title>' }));
  await page.goto('/seed');
  await put(page, entries);
}

const stopped = (page: Page) => page.getByRole('heading', { name: 'Your sheet did not open' });
const openSettings = (page: Page) =>
  page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csm-settings:visible').first().click();

test('a sheet that will not open is never replaced by a blank one', async ({ page }) => {
  const broken = { ...mira, quests: 'broken' };
  await seed(page, { sheet: broken });
  await page.goto('/');
  await expect(stopped(page)).toBeVisible();
  await page.reload();
  await expect(stopped(page)).toBeVisible();
  expect(await get(page, 'sheet')).toEqual(broken);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save a backup' }).click();
  expect(JSON.parse(await readFile(await (await download).path(), 'utf8')).sheet).toEqual(broken);
});

test('an earlier copy opens again, and the broken sheet is kept', async ({ page }) => {
  await seed(page, { sheet: mira });
  await page.goto('/');
  await expect.poll(() => get(page, 'sheetSafetyCopies')).toHaveLength(1);
  await seed(page, { sheet: { ...mira, quests: 'broken' } });
  await page.goto('/');
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: /^Go back to .*Mira/ }).click();
  await reloaded;
  await expect(stopped(page)).toHaveCount(0);
  expect((await get(page, 'sheet')).quests).toEqual([]);
  expect((await get(page, 'sheet')).inbox).toHaveLength(1);
  const kept = await page.evaluate((DB) => new Promise<string[]>((resolve) => {
    const open = indexedDB.open(DB, 1);
    open.onsuccess = () => {
      const req = open.result.transaction('kv').objectStore('kv').getAllKeys();
      req.onsuccess = () => { open.result.close(); resolve(req.result.map(String)); };
    };
  }), DB);
  expect(kept.some((k) => k.startsWith('sheetSetAside:'))).toBe(true);
});

test('storage that fails to read once does not cost the sheet', async ({ page }) => {
  await seed(page, { sheet: mira });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('healed')) return;
    const real = indexedDB.open.bind(indexedDB);
    let fail = true;
    IDBFactory.prototype.open = function (name: string, version?: number) {
      if (!fail || name !== 'character_sheet_v2') return real(name, version);
      const req = {} as IDBOpenDBRequest;
      setTimeout(() => req.onerror?.(new Event('error')), 0);
      return req;
    };
    Object.assign(window, { heal: () => { fail = false; sessionStorage.setItem('healed', '1'); } });
  });
  await page.goto('/');
  await expect(stopped(page)).toBeVisible();
  // Storage comes back while the app is still open: this visit's blank sheet must not be written.
  await page.evaluate(() => (window as unknown as { heal(): void }).heal());
  await page.getByRole('button', { name: 'Carry on without saving' }).click();
  await expect(page.getByRole('button', { name: /^Not saved(?: on device|\. Tap to back up)$/ })).toBeVisible();
  expect((await get(page, 'sheet')).name).toBe('Mira');
  await page.reload();
  await expect(stopped(page)).toHaveCount(0);
  expect((await get(page, 'sheet')).inbox).toHaveLength(1);
});

test('a backup brings back sheet, chats and what the sheet knows on an empty device, without keys', async ({ page }) => {
  const chat = { id: 'c1', source: 'app', startedAt: '2026-12-22T09:00:00Z', messages: [{ id: 'm1', from: 'me', text: 'I want to climb outdoors', at: '2026-12-22T09:00:00Z' }] };
  const companion = { style: 'Kind friend', facts: [{ id: 'f1', text: 'Climbs on Tuesdays', at: '2026-12-22', chatId: 'c1', said: 'I climb on Tuesdays' }], interview: 'done', chatId: 'c1' };
  await seed(page, { sheet: mira, companion, 'chat:c1': chat, settings: { geminiKey: 'fictional-key-1', claudeKey: 'fictional-key-2', provider: 'byo-gemini' } });
  await page.goto('/');
  await openSettings(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save a backup' }).click();
  const text = await readFile(await (await download).path(), 'utf8');
  expect(text).not.toContain('fictional-key');

  await seed(page, { sheet: null, companion: { style: '', facts: [], interview: 'none' }, 'chat:c1': null, sheetSafetyCopies: null, settings: { geminiKey: 'new-phone-key' } });
  await page.goto('/');
  await openSettings(page);
  page.on('dialog', (d) => d.accept());
  const reloaded = page.waitForEvent('load');
  await page.locator('.cs-modal').getByRole('button', { name: 'Restore' }).click();
  await page.locator('.cs-modal input[type="file"]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await reloaded;
  expect((await get(page, 'sheet')).name).toBe('Mira');
  expect(await get(page, 'chat:c1')).toEqual(chat);
  expect(await get(page, 'companion')).toEqual(companion);
  expect((await get(page, 'sheet')).inbox).toHaveLength(1);
  expect(await get(page, 'settings')).toEqual({ geminiKey: 'new-phone-key', provider: 'byo-gemini' });
});

test('a build 13 device opens in this build with its sheet and AI key intact', async ({ page }) => {
  // The records as v2.0.0-build.13 leaves them: no safety copies, chats or companion yet.
  const settings = { chatBackend: 'byo-gemini', geminiKey: 'fictional-key-1' };
  await seed(page, { sheet: build13Sheet, pendingEdits: 3, settings });
  await page.goto('/');
  await expect.poll(async () => (await get(page, 'sheetSafetyCopies'))?.[0]?.sheet).toEqual(build13Sheet);
  await expect(stopped(page)).toHaveCount(0);
  expect(await get(page, 'sheet')).toMatchObject({ name: build13Sheet.name, skills: build13Sheet.skills, enemies: build13Sheet.enemies, allies: build13Sheet.allies, story: build13Sheet.story, inbox: build13Sheet.inbox });
  await page.reload();
  expect(await get(page, 'settings')).toEqual(settings);
  await openSettings(page);
  await expect(page.locator('.cs-modal').getByRole('button', { name: /AI key/ })).toContainText('Added');
  // Someone who added a key long ago can still read what Google may do with what is sent.
  await page.locator('.cs-modal').getByRole('button', { name: /AI key/ }).click();
  await expect(page.locator('.cs-modal').getByText('Your Gemini key is on this device')).toBeVisible();
  await expect(page.locator('.cs-modal').getByText('With a free key, Google may use them')).toBeVisible();
});

test('a file that is not a sheet is refused, and the sheet stays', async ({ page }) => {
  await page.goto('/');
  await openSettings(page);
  const before = (await get(page, 'sheet')).name;
  page.on('dialog', (d) => d.accept());
  await page.locator('.cs-modal').getByRole('button', { name: 'Restore' }).click();
  await page.locator('.cs-modal input[type="file"]').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":"there"}') });
  await expect(page.getByText('That file is not a character sheet or a backup. Your sheet has not changed.')).toBeVisible();
  expect((await get(page, 'sheet')).name).toBe(before);
});
