import { expect, expectHealthyLayout, savedSheetJson, test } from './fixtures';
import { tourLength } from './sections';

/** CS-164: phone and web set up a first sheet with no AI key, each in its own layout. */
test.use({ welcomeSeen: false });

test('after the tour, the first steps are in view and no card covers what it describes', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Take a tour' }).click();
  const card = page.locator('.cs-welcome-card');
  const steps = await tourLength(page);
  for (let step = 1; step <= steps; step++) {
    await expect(card).toContainText(`Step ${step} of ${steps}`);
    // The light slides to its next place, so wait for it to settle.
    await expect.poll(() => page.evaluate(() => {
      const [a, b] = ['.cs-welcome-spot', '.cs-welcome-card'].map((q) => document.querySelector(q)?.getBoundingClientRect());
      if (!a || !b) return Infinity; // Another tab is still drawing.
      return Math.min(a.right, b.right) > Math.max(a.left, b.left) ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) : 0;
    })).toBeLessThanOrEqual(1);
    await card.getByRole('button', { name: step < steps ? 'Next' : 'Finish' }).click();
  }
  await card.getByRole('button', { name: 'Quick picks' }).click();
  await expect(page.getByRole('heading', { name: 'Let’s fill me in' })).toBeInViewport();
});

test('the tour lights up its first stop even when the page draws late', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  // Hide every first stop, as on a slow phone that is still drawing.
  const late = await page.addStyleTag({ content: '.cs-hud-header, .cs-m-header, .csf-hero, header { display: none !important; }' });
  await page.getByRole('button', { name: 'Take a tour' }).click();
  await expect(page.locator('.cs-welcome-card')).toContainText('Step 1 of');
  await expect(page.locator('.cs-welcome-spot')).toHaveCount(0);
  await late.evaluate((el) => (el as HTMLElement).remove());
  await expect(page.locator('.cs-welcome-spot')).toBeVisible();
});

test('a newcomer picks a name, Quest, skill and enemy, and a restart half way loses nothing', async ({ page, isMobile }) => {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Quick picks' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  // On a phone nothing of the unfinished sheet shows round the questions.
  if (isMobile) for (const part of ['.csm-bar', '.csf-sheet', '.csf-checkin']) await expect(page.locator(part)).toBeHidden();
  else await expect(page.locator('.cs-floating-dock')).toBeHidden();
  await expect(page.getByText('Your own sheet is ready')).toHaveCount(0);
  const next = async () => { if (isMobile) await start.getByRole('button', { name: 'Next' }).click(); };

  await start.getByLabel('Your name or a nickname').fill('Robin');
  await expectHealthyLayout(page);
  await next();
  await start.getByLabel(/That’s a Quest/).fill('Repair the bike');
  await page.reload({ waitUntil: 'load' });
  await expect(start.getByLabel('Your name or a nickname')).toHaveValue('Robin');
  await next();
  await expect(start.getByLabel(/That’s a Quest/)).toHaveValue('Repair the bike');
  await next();
  await start.getByRole('button', { name: /^Bard Notice/ }).click();
  await expect(start).toContainText('Bard: Celebrate');
  if (isMobile) await next();
  else await start.getByRole('button', { name: /Your first Enemy/ }).click();
  await start.getByRole('button', { name: /^Wraith Putting/ }).click();
  await expectHealthyLayout(page);
  await start.getByRole('button', { name: 'Open my sheet' }).click();

  await expect(start).toHaveCount(0);
  await expect(page.getByText(/Imported/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeVisible();
  // The new Quest is in sight, ready to tick.
  await expect(page.getByText('Repair the bike').first()).toBeInViewport();
  const welcome = page.locator(isMobile ? '.csm-toast' : '.cs-notice-text');
  await expect(welcome).toContainText(isMobile ? 'Welcome, Robin. Your first Quest is ready to tick.' : 'Welcome, Robin. Your first Quest is in Quests.');
  await expect(page.getByText('Imported sheet')).toHaveCount(0);
  if (isMobile) await expect(page.locator('.csm-bar [data-tab="quests"]')).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Robin"');
  const saved = await savedSheetJson(page);
  for (const part of ['Repair the bike', '"classArtKey":"bard"', '"creatureKey":"wraith"']) expect(saved).toContain(part);
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByText('Robin').first()).toBeVisible();
  await expect(start).toHaveCount(0);
});

test('starting blank stays blank after a restart, and Settings brings the first steps back', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Quick picks' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  await start.getByRole('button', { name: 'Start blank' }).click();
  await expect(start).toHaveCount(0);
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByText('Adventurer').first()).toBeVisible();
  await expect(start).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Start again' }).click();
  await page.getByRole('button', { name: 'Open the quickstart' }).click();
  await expect(start).toBeVisible();
});

test('a word in the welcome explains itself, and Escape closes only the note', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  const welcome = page.getByRole('dialog', { name: 'Welcome to Character Sheet' });
  await welcome.getByRole('button', { name: 'Enemies', exact: true }).click();
  await expect(page.getByText('What gets in your way.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('What gets in your way.')).toHaveCount(0);
  await expect(welcome).toBeVisible();
});

test('someone with a backup can restore it from the first steps, or open Settings', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Quick picks' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  await start.getByRole('button', { name: /settings/i }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await start.getByLabel('Restore a backup').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from('{"name":"Fern","level":4,"coreSkills":[]}') });
  await expect(start).toHaveCount(0);
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Fern"');
});

test('Quickstart opens the guided chat, and someone with no key gets to the quick picks from there', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Begin Quickstart' }).click();
  const chat = page.getByRole('dialog', { name: 'Chat' });
  await expect(chat.getByLabel('Paste your key')).toBeVisible();
  await chat.getByRole('button', { name: 'No key? Use quick picks' }).click();
  await expect(chat).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Start your sheet' }).getByLabel('Your name or a nickname')).toBeInViewport();
});

test('Quickstart still opens the chat when it is tapped before the phone screen has loaded', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Only the phone screen loads as a separate piece.');
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route(/MobileShell/, async (route) => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'Begin Quickstart' }).click();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  release();
  await expect(page.getByRole('dialog', { name: 'Chat' }).getByLabel('Paste your key')).toBeVisible();
});

test('Help in Settings replays the tour, and hovering or focusing a word explains it on the web', async ({ page, isMobile }) => {
  await page.goto('/', { waitUntil: 'load' });
  if (!isMobile) {
    const word = page.getByRole('button', { name: 'Skills', exact: true });
    const line = page.getByText('Strengths you want to grow.');
    await word.hover();
    await expect(line).toBeVisible();
    await page.mouse.move(2, 2);
    await expect(line).toHaveCount(0);
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByText('What gets in your way.')).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'See Steve’s example' }).click();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Help' }).click();
  await expect(page.getByRole('dialog', { name: 'Help' })).toContainText('What I keep, and where');
  await page.getByRole('button', { name: 'Take a tour' }).click();
  await expect(page.getByRole('dialog')).toContainText('Step 1 of');
});

test('the hello fits narrow phones and small windows', async ({ page }) => {
  for (const width of [320, 390, 741, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByRole('button', { name: 'Begin Quickstart' })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Quick picks' })).toBeInViewport();
    await expectHealthyLayout(page);
  }
});

test('a first visit in the small hours still gets the picks, now and after a reload', async ({ page, isMobile }) => {
  const night = new Date();
  night.setHours(3, 30, 0, 0);
  await page.clock.setSystemTime(night);
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Quick picks' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  // The web logs Sleep by itself at night; a phone waits until the setup is over.
  if (!isMobile) await expect.poll(() => savedSheetJson(page)).toContain('"mode":"Sleep"');
  await expect(start).toBeVisible();
  await page.reload({ waitUntil: 'load' });
  await expect(start).toBeVisible();
});
