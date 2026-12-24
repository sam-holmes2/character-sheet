import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** What can be tapped under the message, in the window it lies over (or on the page, when none is open). */
async function covered(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const toast = document.querySelector('.csm-toast')!;
    const box = toast.getBoundingClientRect();
    const found = new Set<string>();
    for (let x = box.left + 2; x < box.right; x += 6) {
      for (let y = box.top + 1; y < box.bottom; y += 6) {
        const stack = document.elementsFromPoint(x, y);
        const at = stack.indexOf(toast);
        if (at < 0) continue; // something above hides the message, so it covers nothing here
        for (const el of stack.slice(at + 1)) {
          const tap = el.closest('button, a[href], input, select, textarea, [role="button"], [role="slider"]');
          if (tap) found.add(`${tap.tagName.toLowerCase()} ${tap.getAttribute('aria-label') ?? tap.textContent?.trim().slice(0, 30)}`);
          if (el.matches('.cs-backdrop')) break; // whatever is behind an open window cannot be tapped anyway
        }
      }
    }
    return [...found];
  });
}

/** Scrolls whatever scrolls to the top, the middle and the end, checking each time. */
async function expectClear(page: Page, where: string) {
  await expect(page.locator('.csm-toast'), `${where}: message still up`).toHaveCount(1);
  for (const part of [0, 0.5, 1]) {
    await page.evaluate((f) => {
      const open = [...document.querySelectorAll<HTMLElement>('.cs-backdrop')].pop();
      const scrollers = open ? [...open.querySelectorAll<HTMLElement>('*')].filter((e) => e.scrollHeight > e.clientHeight + 4) : [];
      for (const el of scrollers) el.scrollTop = (el.scrollHeight - el.clientHeight) * f;
    }, part);
    expect(await covered(page), `${where}, scrolled ${part * 100}%: under the message`).toEqual([]);
  }
}

test.describe('Phone messages never cover something to tap', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'The phone message exists only on the phone'));

  test('every window ends above the message, and every page scrolls clear of it', async ({ page }) => {
    test.setTimeout(120_000);
    // Keep the message up for the whole walk instead of a few seconds.
    await page.addInitScript(() => {
      const later = window.setTimeout.bind(window);
      window.setTimeout = ((fn: TimerHandler, ms = 0, ...rest: unknown[]) => later(fn, ms >= 5_000 && ms <= 20_000 ? ms * 100 : ms, ...rest)) as typeof window.setTimeout;
    });
    await page.goto('/');
    const tab = (id: string) => page.locator(`.csm-bar [data-tab="${id}"]`).click();
    await tab('quests');
    await page.locator('.csm-quest-tick').first().click();
    await expect(page.locator('.csm-toast')).toBeVisible();

    for (const id of ['quests', 'sheet', 'skills', 'enemies']) {
      await tab(id);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(150);
      expect(await covered(page), `${id} page at its end: under the message`).toEqual([]);
    }

    const windows: [string, string, string][] = [
      ['Achievements', 'sheet', '.csf-more button:has-text("Achievements")'],
      ['Stats', 'sheet', '.csf-more button:has-text("Stats")'],
      ['Counters', 'sheet', '.csf-more button:has-text("Counters")'],
      ['Settings', 'sheet', '.csm-settings'],
      ['Allies', 'sheet', '[data-tile="allies"]'],
      ['Inventory', 'sheet', '[data-tile="weapons"]'],
      ['Story', 'sheet', '[data-tile="story"]'],
      ['Main Quest', 'sheet', '.csf-main'],
      ['Quest', 'quests', '.csm-later'],
      ['Skill', 'skills', '.csm-card'],
      ['Enemy', 'enemies', '.csm-card'],
      ['Activity', 'quests', '.csm-icon-btn'],
    ];
    for (const [name, id, opener] of windows) {
      await tab(id);
      await page.locator(opener).first().click();
      await expect(page.locator('.cs-backdrop').first(), `${name} opens`).toBeVisible();
      await expectClear(page, name);
      if (name === 'Achievements') {
        // The longest message on the narrowest phone, wrapping after it appeared.
        const size = page.viewportSize()!;
        const words = page.locator('.csm-toast span');
        const short = await words.textContent();
        await page.setViewportSize({ width: 320, height: 640 });
        await words.evaluate((el) => { el.textContent = 'Your sheet is back, but some chats or settings are not. Keep the backup, free up some space on this device and restore it again.'; });
        await page.waitForTimeout(150);
        await expectClear(page, 'Achievements at 320px, long message');
        await words.evaluate((el, text) => { el.textContent = text; }, short);
        await page.setViewportSize(size);
      }
      if (name === 'Allies') {
        await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
        await expectClear(page, 'Edit Ally');
      }
      for (let i = 0; i < 4 && (await page.locator('.cs-backdrop').count()) > 0; i += 1) await page.keyboard.press('Escape');
      await expect(page.locator('.cs-backdrop')).toHaveCount(0);
    }
  });
});
