import { expect, savedSheetJson, test } from './fixtures';
import { showHeader, startBlank } from './sections';

/**
 * CS-394: swiping a Skill's picture (the portrait on the web, the row of five on the phone) moves one tier and saves it at once, in one Undo step. A fictional
 * Skill at 63% (III) swiped to IV saves 70%, Undo restores 63%, and the change survives a reload. A tap
 * enlarges and saves nothing, the slider changes the tier, a vertical drag saves nothing, fine-tuning still
 * works and an Enemy portrait does not swipe. Fictional own sheet at 390px (touch) and 1440px (mouse).
 */
test.use({ welcomeSeen: false, actionTimeout: 8_000 });

type Page = import('@playwright/test').Page;
type Locator = import('@playwright/test').Locator;
type Saved = { skills: { name: string; mastery: number }[]; enemies: { name: string; rank: number; playerText?: { name?: string } }[] };

const SKILL = 'Lantern Craft';

async function saved(page: Page): Promise<Saved> {
  return JSON.parse(await savedSheetJson(page)) as Saved;
}
const mastery = async (page: Page) => (await saved(page)).skills.find((s) => s.name === SKILL)?.mastery;

async function openSection(page: Page, link: string, destination: string) {
  await showHeader(page, page.viewportSize()!.width <= 600);
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: new RegExp('^' + link) }).click();
  const view = page.getByRole('dialog', { name: new RegExp('^' + destination) });
  await expect(view).toBeVisible();
  return view;
}

async function closeAll(page: Page) {
  for (let i = 0; i < 6 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** A real touch drag on a phone (CDP touch events) or a mouse drag on desktop. */
async function drag(page: Page, target: Locator, dx: number, dy: number, phone: boolean) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (!phone) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  // Lifted while still moving, as people swipe. On the cloud's Linux computers the browser then loses a tap within 300 ms
  // every time, and at 700 ms never (8 tries each). It does the same on a blank page, so this wait hides no fault in the app.
  await page.waitForTimeout(700);
}

async function tapOrClick(target: Locator, phone: boolean) {
  if (phone) await target.tap();
  else await target.click();
}

async function openSkill(page: Page) {
  const view = await openSection(page, 'Strongest skills', 'Skills');
  await view.locator('.cs-class-grid .cs-class-card', { hasText: SKILL }).click();
  const drawer = page.getByRole('dialog', { name: 'skill details' });
  await expect(drawer).toBeVisible();
  return drawer;
}

test.describe('Skill swipe (CS-394)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone width');
  });

  test('skill-swipe: swiping a Skill portrait saves the next tier in one Undo step and survives reload', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    if (phone) await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date().setHours(10, 0, 0, 0));
    await page.goto('/', { waitUntil: 'load' });
    await startBlank(page);
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');

    // A fictional Skill in tier III: fine-tuned to 63% on the computer, set on the tier slider on the phone.
    const skills = await openSection(page, 'Strongest skills', 'Skills');
    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    const add = skills.getByRole('form', { name: 'Add Skill' });
    await add.getByLabel('Skill name').fill(SKILL);
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => mastery(page)).toBeDefined();
    await closeAll(page);

    let drawer = await openSkill(page);
    const portrait = drawer.locator(phone ? '.cs-tier-gallery' : '.cs-tier-portrait');
    const level = drawer.getByRole('slider', { name: 'Skill tier' });
    const start = phone ? 45 : 63;
    const purple = new RegExp(`Purple · ${start}%`);
    if (phone) {
      await level.fill('3');
    } else {
      await drawer.getByRole('button', { name: /Fine-tune mastery/ }).click();
      const fine = page.getByRole('dialog', { name: `${SKILL} mastery` });
      await fine.getByRole('slider', { name: 'Skill mastery' }).fill('63');
      await expect.poll(() => mastery(page)).toBe(63);
      await fine.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(fine).toHaveCount(0);
    }
    await expect.poll(() => mastery(page)).toBe(start);
    await expect(level).toHaveAttribute('aria-valuetext', purple);

    // A vertical drag is a scroll, not a swipe: nothing saves and nothing enlarges.
    await drag(page, portrait, 0, -120, phone);
    await page.waitForTimeout(300);
    expect(await mastery(page)).toBe(start);
    await expect(page.getByRole('dialog', { name: / artwork$/ })).toHaveCount(0);

    // Swipe left: III → IV saves 70% at once and does not open the enlarged painting.
    await drag(page, portrait, -160, 6, phone);
    await expect.poll(() => mastery(page)).toBe(70);
    await expect(level).toHaveAttribute('aria-valuetext', /Brown · 70%/);
    await expect(drawer.locator('.cs-tier-choice[aria-current="true"]')).toContainText('IV');
    await expect(page.getByRole('dialog', { name: / artwork$/ })).toHaveCount(0);

    // One Undo step restores the start (touch on the phone, a click on desktop).
    await tapOrClick(drawer.getByRole('button', { name: 'Undo last edit' }), phone);
    await expect.poll(() => mastery(page)).toBe(start);
    await expect(level).toHaveAttribute('aria-valuetext', purple);

    // Swipe right: III → II saves its floor; swipe left twice back up to IV.
    await drag(page, portrait, 160, 0, phone);
    await expect.poll(() => mastery(page)).toBe(20);
    await drag(page, portrait, -160, 0, phone);
    await expect.poll(() => mastery(page)).toBe(45);
    await drag(page, portrait, -160, 0, phone);
    await expect.poll(() => mastery(page)).toBe(70);

    // A tap still enlarges and saves nothing.
    await tapOrClick(portrait, phone);
    const big = page.getByRole('dialog', { name: / artwork$/ });
    await expect(big).toBeVisible();
    await big.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(big).toHaveCount(0);
    expect(await mastery(page)).toBe(70);

    // Reload: the swiped tier persisted.
    await closeAll(page);
    await page.reload({ waitUntil: 'load' });
    drawer = await openSkill(page);
    await expect(drawer.getByRole('slider', { name: 'Skill tier' })).toHaveAttribute('aria-valuetext', /Brown · 70%/);
    expect(await mastery(page)).toBe(70);

    // Another tier's picture shows large and saves nothing; the slider changes the tier.
    await tapOrClick(drawer.getByRole('button', { name: 'Master from 90%' }), phone);
    await expect(big).toBeVisible();
    await big.getByRole('button', { name: 'Close', exact: true }).click();
    await page.waitForTimeout(300);
    expect(await mastery(page)).toBe(70);
    await drawer.getByRole('slider', { name: 'Skill tier' }).fill('5');
    await expect.poll(() => mastery(page)).toBe(90);
    await page.screenshot({ path: testInfo.outputPath(`skill-swipe-${phone ? 390 : 1440}.png`) });
    expect(await drawer.locator('.cs-modal').first().evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });

  test('skill-swipe: an Enemy portrait does not swipe and its rank controls are unchanged', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    if (phone) await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date().setHours(10, 0, 0, 0));
    await page.goto('/', { waitUntil: 'load' });
    await startBlank(page);
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');

    const enemies = await openSection(page, 'Enemy', 'Enemies');
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    const form = enemies.getByRole('form', { name: 'Add Enemy' });
    await form.getByLabel('Enemy name').fill('Mirror Gremlin');
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Mirror Gremlin');
    const rank = async () => (await saved(page)).enemies.find((e) => (e.playerText?.name ?? e.name) === 'Mirror Gremlin')!.rank;
    const start = await rank();

    await enemies.locator('.cs-class-grid .cs-class-card', { hasText: 'Mirror Gremlin' }).click();
    const drawer = page.getByRole('dialog', { name: 'enemy details' });
    await expect(drawer).toBeVisible();
    await drag(page, drawer.locator(phone ? '.cs-tier-gallery' : '.cs-tier-portrait'), -160, 0, phone);
    await page.waitForTimeout(300);
    expect(await rank()).toBe(start);
    await drawer.getByRole('slider', { name: 'Enemy rank' }).fill('4');
    await expect.poll(rank).toBe(4);
  });
});
