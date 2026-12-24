import type { Page } from '@playwright/test';
import { createBlankSheet } from '../../src/domain/blankSheet';
import { expect, savedSheetJson, test } from './fixtures';
import { closeAll, importSheet, openCard, openRoster, openSection } from './sections';

/** CS-166: while Hiding sensitive, no name of anything marked is readable, however it was renamed or nested. */
const HIDDEN = ['Moonlit errand', 'Buy a lantern', 'Quiet craft', 'Night market', 'One more stall', 'Late drinks'];
const quest = { kind: 'side', nextStep: '', completedDates: [], priority: 1, xpReward: 10, tags: [] };
const enemy = { rank: 2, hp: 60, priority: 3, desc: '', counter: '', element: 'Tank', counterSkillIds: [] };
const sheet = {
  ...createBlankSheet('2026-12-24'),
  name: 'Mira',
  quests: [
    { ...quest, id: 'q-plain', title: 'Water the ferns' },
    { ...quest, id: 'q-near', title: 'Plan around Night market' },
    { ...quest, id: 'q-secret', title: 'Moonlit errand', sensitive: true },
    { ...quest, id: 'q-step', title: 'Buy a lantern', parentId: 'q-secret' },
  ],
  skills: [{ id: 's1', classArtKey: '', className: 'Custom', role: 'Support', name: 'Saved name', playerText: { name: 'Quiet craft' }, mastery: 20, importance: 50, momentumDelta: 0, description: '', benefits: [], dangers: [], counterEnemyIds: [], sensitive: true }],
  enemies: [
    { ...enemy, id: 'e1', creatureKey: 'werewolf', name: 'Werewolf', playerText: { name: 'Night market' }, sensitive: true, minions: [{ id: 'm1', name: 'One more stall' }] },
    { ...enemy, id: 'e2', creatureKey: '', name: 'Doomscroll', minions: [{ id: 'm2', name: 'Late drinks', sensitive: true }] },
  ],
  story: { journal: [{ id: 'j1', date: '2026-12-23', text: 'Skipped the Night market, but not the late drinks.' }], timelineEvents: [], lifePeriods: [] },
};

/** Everything a person could read: words, what boxes hold, the chosen option and tooltips. */
const readable = (page: Page) => page.evaluate((names) => {
  const has = (t: string) => names.some((n) => t.toLowerCase().includes(n.toLowerCase()));
  const seen = (el: Element) => el.getClientRects().length > 0 && !el.closest('.cs-redacted') && !el.closest('[class*="sr-only"], .cs-visually-hidden');
  const out: string[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.parentElement && has(n.textContent ?? '') && seen(n.parentElement)) out.push(`text ${n.parentElement.className}: ${n.textContent}`);
  document.querySelectorAll<HTMLInputElement>('input, textarea').forEach((b) => { if (has(b.value) && seen(b)) out.push(`box: ${b.value}`); });
  document.querySelectorAll('[title]').forEach((e) => { if (has(e.getAttribute('title')!)) out.push(`tooltip: ${e.getAttribute('title')}`); });
  return out;
}, HIDDEN);

test('hidden names: none is readable on any page while Hiding sensitive', async ({ page, isMobile }, info) => {
  await page.goto('/?demo=steve');
  page.on('dialog', (d) => d.accept());
  await importSheet(page, sheet, isMobile);
  await expect.poll(async () => JSON.parse(await savedSheetJson(page)).name).toBe('Mira');
  await closeAll(page);
  await page.evaluate(() => localStorage.setItem('cs-sensitive-hidden', '1'));
  await page.reload();
  await expect(page.locator('body.cs-sensitive-on')).toHaveCount(1);
  const hidden = async (where: string) => {
    await expect.poll(() => readable(page), { message: where }).toEqual([]);
    await page.screenshot({ path: info.outputPath(`${where}.png`) });
  };
  await hidden('home');
  // On the web, Home lists them and the Quests page has them all.
  if (!isMobile) await expect(page.getByRole('region', { name: 'Quests' }).getByText('Water the ferns')).toBeVisible();
  await page.locator(isMobile ? '.csm-bar [data-tab="quests"]' : '.cs-section-tab[data-tab="quests"]').click();
  const quests = isMobile ? page.locator('.csm-page') : page.getByRole('dialog', { name: /^Quests/ });
  await expect(quests.getByText('Water the ferns').first()).toBeVisible();
  await hidden('quests');
  await closeAll(page);
  await openRoster(page, 'skill', isMobile);
  await hidden('skills');
  await closeAll(page);
  const enemies = await openRoster(page, 'enemy', isMobile);
  await hidden('enemies');
  await openCard(page, enemies, 'Doomscroll', 'enemy', isMobile);
  await expect(page.getByRole('region', { name: 'Minions' })).toBeVisible();
  await hidden('enemy page');
  await closeAll(page);
  await openSection(page, 'Story', isMobile);
  await hidden('story');
  await closeAll(page);

  // A row given a fresh class is blurred again, though none of its words changed.
  if (isMobile) await page.locator('.csm-bar [data-tab="quests"]').click();
  await page.evaluate(() => document.querySelectorAll('.cs-redacted').forEach((el) => el.classList.remove('cs-redacted')));
  await hidden('after a fresh class');

  // Typing goes on as normal in a box that has just been blurred.
  await closeAll(page);
  if (isMobile) await page.locator('.csm-bar [data-tab="quests"]').click();
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.id = 'probe';
    box.innerHTML = '<input aria-label="Probe box"><span title="Late drinks on Friday">note</span><select aria-label="Probe list"><option value="a">Plain</option><option value="b" selected>Quiet craft</option></select>';
    document.body.append(box);
  });
  const box = page.getByLabel('Probe box');
  await box.pressSequentially('go to Night market tonight');
  await expect(box).toHaveClass(/cs-redacted/);
  await expect(box).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await box.pressSequentially('!');
  await expect(box).toHaveValue('go to Night market tonigh!t');
  const list = page.locator('#probe select');
  await expect(list).toHaveClass(/cs-redacted/);
  await expect(list).toHaveValue('b');
  const tip = page.locator('#probe span');
  await expect(tip).not.toHaveAttribute('title');
  await page.evaluate(() => { localStorage.setItem('cs-sensitive-hidden', '0'); window.dispatchEvent(new Event('cs-sensitive-change')); });
  await expect(tip).toHaveAttribute('title', 'Late drinks on Friday');
  await expect(page.locator('.cs-redacted')).toHaveCount(0);
  await expect(list).toHaveValue('b');
});
