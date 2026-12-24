import { expect, test } from './fixtures';

test.use({ welcomeSeen: false });

test('private-flash: while hiding, a private Quest is blurred before its page is first drawn', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the phone changes page; the computer shows one long one');
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Quick picks' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  await start.getByRole('button', { name: 'Skip' }).click();
  await start.getByLabel(/That’s a Quest/).fill('Ring the clinic tomorrow at 9am');
  await start.getByRole('button', { name: 'Next' }).click();
  await start.getByRole('button', { name: 'Skip' }).click();
  await start.getByRole('button', { name: 'Open my sheet' }).click();
  await page.locator('.csm-bar [data-tab="quests"]').click();
  await page.locator('.csm-later').click();
  await page.getByRole('button', { name: 'Mark sensitive' }).click();
  await page.getByRole('button', { name: 'Close' }).first().click();
  await page.evaluate(() => { localStorage.setItem('cs-sensitive-hidden', '1'); });
  await page.reload({ waitUntil: 'load' });
  await page.locator('.csm-bar [data-tab="skills"]').click();
  await expect(page.locator('.csm-later')).toHaveCount(0);

  // The task straight after the tap, before the next frame.
  const filter = await page.evaluate(async () => {
    document.querySelector<HTMLElement>('.csm-bar [data-tab="quests"]')!.click();
    await new Promise((next) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = next; port2.postMessage(0); });
    return getComputedStyle(document.querySelector('.csm-later')!).filter;
  });
  expect(filter).toContain('blur');
});
