import { expect, test } from './fixtures';
import { showHeader } from './sections';

test('Steve can change each header pin and keep it after reload', async ({ page, isMobile }) => {
  await page.goto('/');
  await showHeader(page, isMobile);
  const header = page.locator('.cs-hud-header:visible, .csm-header:visible');
  const title = header.locator('.cs-identity-sub, .csm-title');
  await expect(title).toContainText('Title:');
  await expect(title.locator('button, span').last()).toHaveCSS('font-style', 'normal');
  const chosen: string[] = [];
  for (const kind of ['skill', 'enemy', 'item', 'ally']) {
    const slot = header.locator('.cs-header-slot.is-' + kind);
    await slot.click({timeout: 4000});
    const picker = page.locator('dialog.cs-avatar-picker');
    await expect(picker).toBeVisible({timeout: 3000});
    const images = picker.locator('.cs-avatar-option img');
    expect(await images.count()).toBeGreaterThan(1);
    await images.evaluateAll(imgs => Promise.all(imgs.map(img => (img as HTMLImageElement).decode())));
    const option = picker.locator('.cs-avatar-option:not(.is-current)').first();
    const src = await option.locator('img').getAttribute('src');
    chosen.push(src!);
    await option.click();
    await expect(picker).toBeHidden();
    await expect(slot.locator('img')).toHaveAttribute('src', src!);
  }
  await page.reload();
  await showHeader(page, isMobile);
  await expect.poll(() => header.locator('.cs-header-slot img').evaluateAll(imgs => imgs.map(i => i.getAttribute('src')))).toEqual(chosen);
  await header.locator('.is-ally').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.cs-avatar-picker')).toBeHidden();
});

test('hover explanations remain visible past the XP bar', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Pointer hover on the desktop header');
  await page.goto('/');
  for (const kind of ['skill', 'enemy', 'item', 'ally']) {
    await page.locator('.cs-hud-header .cs-header-slot.is-' + kind).hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toBeVisible();
    await expect.poll(() => tip.evaluate(el => {
      const r = el.getBoundingClientRect();
      // Hit-test the painted surface, including the portion outside the header.
      const before = el.style.pointerEvents;
      el.style.pointerEvents = 'auto';
      try {
        return [r.top + 3, r.top + r.height / 2, r.bottom - 3].every(y =>
          el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
      } finally {
        el.style.pointerEvents = before;
      }
    })).toBe(true);
  }
});
