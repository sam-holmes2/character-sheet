import type { Page } from '@playwright/test';
import { expect, expectHealthyLayout, test } from './fixtures';

/** The web's shared text size: 18px body text, nothing under 15px, on the sheet and every section. The phone keeps its own. */
const small = (page: Page) => page.evaluate(() => {
  const top = [...document.querySelectorAll('.cs-modal, dialog[open]')].pop() ?? document.querySelector('.cs-app')!;
  const found = new Set<string>();
  const texts = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const el = texts.currentNode.parentElement!;
    if (!texts.currentNode.textContent!.trim() || !el.getClientRects().length || el.closest('option, style, script')) continue;
    const scale = el instanceof SVGGraphicsElement ? el.getScreenCTM()!.a : 1;
    const size = parseFloat(getComputedStyle(el).fontSize) * scale;
    if (size < 14.9) found.add(`${el.closest('[class]')?.getAttribute('class')} ${size.toFixed(1)}px`);
  }
  return [...found];
});

test('web text is 18px with nothing under 15px on the sheet and in every section', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'web sizes');
  test.slow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('.cs-hud-header')).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe('18px');
  expect(await small(page), 'the sheet').toEqual([]);
  const tabs = await page.locator('.cs-section-tab').evaluateAll((all) => all.map((tab) => (tab as HTMLElement).dataset.tab));
  for (const tab of tabs) {
    await page.locator(`.cs-section-tab[data-tab="${tab}"]`).click();
    await page.waitForTimeout(400);
    expect(await small(page), tab).toEqual([]);
    await page.keyboard.press('Escape');
  }
});

for (const width of [768, 1024]) {
  test(`at ${width}px wide the header fits, and urgent help shows its first number without scrolling`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'web sizes');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const header = page.locator('.cs-hud-header');
    await expect(header).toBeVisible();
    expect((await header.boundingBox())!.height).toBeLessThanOrEqual(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await expectHealthyLayout(page);

    await page.locator('.cs-floating-dock').getByRole('button', { name: 'Chat', exact: true }).click();
    const chat = page.getByRole('dialog', { name: 'Chat' });
    for (const [said, note, number] of [['i want to die', 'Help right now', '116 123'], ['i took too many tablets', 'Get medical help', '999']] as const) {
      await chat.getByLabel('Chat message').fill(said);
      await chat.getByRole('button', { name: 'Send' }).click();
      const help = chat.getByRole('note', { name: note });
      await expect(help.getByRole('link', { name: number, exact: true }).first()).toBeInViewport({ ratio: 1 });
      await expect(chat.getByLabel('Chat message')).toBeInViewport({ ratio: 1 });
      await expectHealthyLayout(page);
    }
  });
}

test('the phone keeps its own text sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-chromium', 'phone sizes');
  await page.goto('/');
  await expect(page.locator('.cs-app.is-phone')).toBeVisible();
  expect(await page.evaluate(() => [getComputedStyle(document.body).fontSize, getComputedStyle(document.documentElement).getPropertyValue('--cs-text-min')])).toEqual(['16px', '']);
});
