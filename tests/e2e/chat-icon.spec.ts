import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * CS-510: Chat is recognisable by its icon. The shared ChatIcon in the desktop dock and the phone's bottom bar is a
 * two-way conversation (two overlapping filled speech bubbles) drawn with a dark outline, so it reads on bright
 * and dark scenes, at 27-34px on desktop and the size of its neighbours on the phone. The glyph is decorative: the button is named Chat, desktop keeps its visible
 * label, and keyboard or tap opens the existing Chat once. Fictional Steve demo only.
 */
async function chatButton(page: Page, phone: boolean) {
  return phone
    ? page.locator('.csm-bar').getByRole('button', { name: 'Chat', exact: true })
    : page.locator('.cs-floating-dock').getByRole('button', { name: 'Chat', exact: true });
}

test.describe('Chat icon (CS-510)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('Chat icon: two-way bubbles, decorative, named Chat, opens Chat once by keyboard and tap', async ({ page }, testInfo) => {
    const phone = testInfo.project.name === 'mobile-chromium';
    for (const width of phone ? [320, 390] : [741, 1440]) {
      const where = `${width}px`;
      await page.setViewportSize({ width, height: phone ? 839 : 900 });
      await page.goto('/');
      const button = await chatButton(page, phone);
      await expect(button, `${where}: one Chat`).toHaveCount(1);
      if (!phone) await expect(button, `${where}: visible label`).toHaveText('Chat');

      const glyph = button.locator('svg');
      await expect(glyph, `${where}: decorative`).toHaveAttribute('aria-hidden', 'true');
      const box = (await glyph.boundingBox())!;
      if (phone) {
        // The same size as the painted icon beside it.
        const beside = (await page.locator('.csm-bar [data-tab="quests"] img').boundingBox())!;
        expect(box.width, `${where}: size`).toBeCloseTo(beside.width, 0);
      } else {
        expect(box.width, `${where}: size`).toBeGreaterThanOrEqual(27);
        expect(box.width, `${where}: size`).toBeLessThanOrEqual(34);
      }

      // Two speech bubbles, each filled, with a dark outline that holds on light and dark scenes.
      const art = await glyph.evaluate((svg) => {
        const lum = (c: string) => {
          const [r, g, b] = (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const bubbles = [...svg.querySelectorAll('[data-bubble]')].map((el) => {
          const cs = getComputedStyle(el);
          return { fill: lum(cs.fill), stroke: cs.stroke === 'none' ? null : lum(cs.stroke) };
        });
        return bubbles;
      });
      expect(art.length, `${where}: two bubbles`).toBe(2);
      for (const b of art) {
        expect(b.stroke, `${where}: dark outline`).not.toBeNull();
        expect(b.stroke!, `${where}: dark outline`).toBeLessThan(0.05);
        // Fill against the outline is at least 3:1, so the shape reads against bright scenes too.
        expect((b.fill + 0.05) / (b.stroke! + 0.05), `${where}: fill vs outline`).toBeGreaterThanOrEqual(3);
      }

      // Keyboard then tap/click open the existing Chat exactly once.
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog'), `${where}: one Chat by keyboard`).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      if (phone) await button.tap();
      else await button.click();
      await expect(page.getByRole('dialog'), `${where}: one Chat by pointer`).toHaveCount(1);
      await page.keyboard.press('Escape');
    }
  });
});
