import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { importSheet, openCard, openRoster, openSection, showHeader } from './sections';

/**
 * Every item opens on its own page: name and description first, Close always in reach, nothing cut off,
 * and everything on it can be changed by hand. Steve's demo, one phone and one desktop project.
 */
const saved = async (page: Page) => JSON.parse(await savedSheetJson(page));

/** The page fits its window, starts with its words, and keeps Close on screen when scrolled to the end. */
async function checkPage(page: Page, dialog: Locator, nameLabel: string, shot: string, closeName = 'Close') {
  const panel = dialog.locator('.cs-modal');
  const name = dialog.getByLabel(nameLabel, { exact: true });
  const about = dialog.getByLabel('Description', { exact: true });
  await expect(name).toBeInViewport({ ratio: 1 });
  await expect(about).toBeInViewport();
  const bar = (await dialog.locator('.cs-item-head').boundingBox())!;
  expect((await name.boundingBox())!.y, `${shot}: the top bar does not cover the first words`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  await page.screenshot({ path: test.info().outputPath(`${shot}.png`) });
  const cut = await panel.evaluate((root) => {
    const box = root.getBoundingClientRect();
    const wide = [...root.querySelectorAll<HTMLElement>('*')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1);
    }).map((el) => el.className || el.tagName);
    const clipped = [...root.querySelectorAll('textarea')].filter((t) => t.scrollHeight > t.clientHeight + 1).map((t) => t.ariaLabel);
    return { sideways: root.scrollWidth - root.clientWidth, offLeft: box.left < -1, offRight: box.right > innerWidth + 1, offBottom: box.bottom > innerHeight + 1, wide, clipped };
  });
  expect(cut, shot).toEqual({ sideways: 0, offLeft: false, offRight: false, offBottom: false, wide: [], clipped: [] });
  await panel.evaluate((root) => { root.scrollTop = root.scrollHeight; });
  const close = dialog.locator('.cs-item-head').getByRole('button', { name: closeName, exact: true });
  await expect(close).toBeInViewport({ ratio: 1 });
  expect(Math.abs((await dialog.locator('.cs-item-head').boundingBox())!.y - (await panel.boundingBox())!.y), `${shot}: nothing shows above the bar`).toBeLessThanOrEqual(6);
  expect(await close.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2));
  }), `${shot}: nothing covers Close`).toBe(true);
  await page.screenshot({ path: test.info().outputPath(`${shot}-end.png`) });
  await panel.evaluate((root) => { root.scrollTop = 0; });
}

test.describe('Item pages', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(info.project.name), 'one desktop and one phone project');
    await page.goto('/');
  });

  for (const kind of ['skill', 'enemy'] as const) {
    test(`item-pages: a built-in ${kind} can be put in your own words and put back`, async ({ page, isMobile }) => {
      const view = await openRoster(page, kind, isMobile);
      const dialog = await openCard(page, view, null, kind, isMobile);
      await checkPage(page, dialog, 'Name', kind);
      // The words come first, then the level: its pictures, the slider and what it means. The web puts a portrait beside them.
      const top = async (l: Locator) => (await l.boundingBox())!;
      const heading = dialog.getByRole('heading', { name: kind === 'skill' ? 'Mastery' : 'Level', exact: true });
      const meaning = dialog.locator('.cs-tier-meaning');
      const slider = dialog.getByRole('slider', { name: kind === 'skill' ? 'Skill tier' : 'Enemy rank' });
      const pictures = dialog.locator('.cs-tier-gallery');
      await expect(pictures.locator('.cs-tier-choice')).toHaveCount(5);
      const [words, level, five, slide, says] = [await top(dialog.getByLabel('Description', { exact: true })), await top(heading), await top(pictures), await top(slider), await top(meaning)];
      expect(level.y < five.y && five.y + five.height <= slide.y + 1 && slide.y + slide.height <= says.y + 1, 'level, five pictures, slider, meaning').toBe(true);
      const counters = dialog.locator('.cs-counter-list');
      if (await counters.count()) expect((await top(counters.first())).y, 'counters come after the level').toBeGreaterThan(says.y + says.height);
      if (isMobile) {
        expect(words.y + words.height, 'phone: words, then level').toBeLessThanOrEqual(level.y);
        await expect(dialog.locator('.cs-tier-portrait'), 'phone: the five pictures are the only pictures').toHaveCount(0);
      } else {
        const picture = await top(dialog.locator('.cs-tier-portrait'));
        expect(picture.x + picture.width < level.x && picture.y < words.y, 'web: picture and words beside the level').toBe(true);
      }
      const said = new Set<string>();
      for (const step of ['1', '2', '3', '4', '5']) {
        await slider.fill(step);
        const roman = ['I', 'II', 'III', 'IV', 'V'][Number(step) - 1]!;
        await expect(slider).toHaveAttribute('aria-valuetext', new RegExp(`^${roman} of V`));
        await expect(pictures.locator('[aria-current="true"]')).toHaveText(roman);
        said.add(await meaning.innerText());
      }
      expect(said.size, 'each step has its own meaning').toBe(5);
      const name = dialog.getByLabel('Name', { exact: true });
      const before = await name.inputValue();
      await name.fill('My own words');
      await dialog.getByRole('button', { name: `Save ${kind} text` }).click();
      await expect.poll(() => savedSheetJson(page)).toContain('My own words');
      await dialog.getByRole('button', { name: 'Put the original words back' }).click();
      await expect(name).toHaveValue(before);
      await expect.poll(() => savedSheetJson(page)).not.toContain('My own words');
      if (kind === 'enemy') return;
      await dialog.getByRole('button', { name: 'Motto, benefits and dangers' }).click();
      const pop = page.getByRole('dialog', { name: 'Motto, benefits and dangers' });
      await pop.getByLabel('What it gives you, one on each line').fill('Calm\nSleep');
      await pop.getByLabel('Motto', { exact: true }).fill('One step more');
      await pop.getByRole('button', { name: 'Close', exact: true }).click();
      await dialog.locator('.cs-item-head').getByRole('button', { name: 'Close', exact: true }).click();
      await expect.poll(async () => (await saved(page)).skills.some((s: { benefits: string[]; motto: string }) => s.benefits.join() === 'Calm,Sleep' && s.motto === 'One step more')).toBe(true);
    });
  }

  test('item-pages: a counter opens its own page, with its name in normal case', async ({ page, isMobile }) => {
    const view = await openRoster(page, 'enemy', isMobile);
    const enemy = await openCard(page, view, null, 'enemy', isMobile);
    const counter = enemy.locator('.cs-counter-list button').first();
    const name = (await counter.locator('b').innerText()).trim();
    // Words still being typed are kept when a counter takes them to another page.
    await enemy.getByLabel('Description', { exact: true }).fill('Typed just before leaving');
    await counter.click();
    const skill = page.getByRole('dialog', { name: 'skill details' });
    await expect(skill.getByLabel('Name', { exact: true })).toHaveValue(name);
    await expect(skill.locator('.cs-item-head > strong')).toBeFocused();
    await expect.poll(() => savedSheetJson(page)).toContain('Typed just before leaving');
    await expect(enemy).toHaveCount(0);
    const back = skill.locator('.cs-counter-list button').first();
    expect(await back.innerText()).toMatch(/[a-z]/);
    await back.click();
    await expect(enemy).toBeVisible();
  });

  test('item-pages: a quest shows the few things people use, and its description and links can be edited', async ({ page, isMobile }) => {
    if (isMobile) await page.locator('.csm-bar [data-tab=quests]').click();
    await (isMobile ? page.locator('.csm-quest-open') : page.getByRole('region', { name: 'Quests' }).locator('.cs-quest-title-btn')).first().click();
    const dialog = page.getByRole('dialog', { name: 'quest details' });
    await checkPage(page, dialog, 'Title', 'quest');
    const steps = await dialog.locator('.cs-quest-step').count();
    expect(await dialog.locator('button, input, select, textarea, a').count() - steps * 3).toBeLessThanOrEqual(18);
    await dialog.getByLabel('Description', { exact: true }).fill('Why I started this');
    await dialog.getByRole('button', { name: /^(Add a link|Edit links)$/ }).click();
    const links = page.getByRole('dialog', { name: 'Links' });
    await links.getByLabel('Web address').fill('not a link');
    await expect(links.getByRole('button', { name: 'Add link' })).toBeDisabled();
    await links.getByLabel('Link name').fill('Route map');
    await links.getByLabel('Web address').fill('example.com/map');
    await links.getByRole('button', { name: 'Close', exact: true }).click();
    await dialog.getByRole('button', { name: 'History and other days' }).click();
    const history = page.getByRole('dialog', { name: 'History and other days' });
    await expect(history.getByRole('button', { name: 'Late', exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('quest-history.png') });
    await page.keyboard.press('Escape');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => (await saved(page)).quests.find((q: { notes?: string }) => q.notes === 'Why I started this')?.links?.at(-1))
      .toEqual({ url: 'https://example.com/map', label: 'Route map' });
  });

  test('item-pages: achievements and titles can be added, changed and removed by hand', async ({ page, isMobile }) => {
    const view = await openSection(page, 'Achievements', isMobile);
    await view.getByRole('button', { name: 'Add an achievement' }).click();
    const item = page.getByRole('dialog', { name: 'achievement details' });
    await item.getByLabel('Name', { exact: true }).fill('Swam in the sea in December');
    // Closed by accident, a new one keeps its words.
    await page.keyboard.press('Escape');
    await expect(item).toHaveCount(0);
    await view.getByRole('button', { name: 'Add an achievement' }).click();
    await expect(item.getByLabel('Name', { exact: true })).toHaveValue('Swam in the sea in December');
    await checkPage(page, item, 'Name', 'achievement');
    await item.getByLabel('Effort and courage it took').selectOption('A lot');
    await item.getByRole('button', { name: 'Add', exact: true }).click();
    await view.getByRole('button', { name: 'Swam in the sea in December', exact: true }).click();
    await item.getByLabel('Description', { exact: true }).fill('Only for a minute');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await saved(page)).achievements.at(-1)).toMatchObject({ title: 'Swam in the sea in December', description: 'Only for a minute', importance: 2 });
    await view.getByRole('button', { name: 'Swam in the sea in December', exact: true }).click();
    await item.getByRole('button', { name: 'Remove' }).click();
    await expect.poll(() => savedSheetJson(page)).not.toContain('Swam in the sea');
    await page.locator('.csm-toast, .cs-close-save-toast').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Swam in the sea');
    await expect(view, 'Undo leaves the page it was pressed on open').toBeVisible();

    await view.getByRole('button', { name: 'Add your own title' }).click();
    const title = page.getByRole('dialog', { name: 'title details' });
    await title.getByLabel('Name', { exact: true }).fill('the Cold Swimmer');
    await title.getByRole('button', { name: 'Add and wear it' }).click();
    await expect(view.getByRole('button', { name: /^the Cold Swimmer/ })).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: test.info().outputPath('achievements.png') });
  });

  test('item-pages: a timeline event opens in full view', async ({ page, isMobile }) => {
    await openSection(page, 'Story', isMobile);
    await page.getByRole('button', { name: '+ Event' }).click();
    const item = page.getByRole('dialog', { name: 'event details' });
    await checkPage(page, item, 'Event', 'event');
  });

  test('item-pages: an empty activity list offers examples, and ideas can be added, changed and removed', async ({ page, isMobile }) => {
    const blank = { ...JSON.parse(readFileSync(join(process.cwd(), 'src/domain/demo/steve.json'), 'utf8')).sheet, name: 'Robin', activityMenus: [] };
    page.on('dialog', (d) => d.accept());
    await importSheet(page, blank, isMobile);
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Robin"');
    await page.goto('/');
    await showHeader(page, isMobile);
    await page.locator('.cs-ring-icon:not(.is-checkin):visible, .csm-icon-btn[aria-label^="Current mode"]:visible, .csm-icon-btn[aria-label="What now?"]:visible').click();
    const menu = page.getByRole('dialog', { name: 'Activity', exact: true });
    await expect(menu.getByRole('heading', { name: 'What do you like doing?' })).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath('activity-empty.png') });
    await menu.getByRole('button', { name: 'Add Go for a walk' }).click();
    await expect(menu.getByRole('region', { name: 'Recommended now' }).getByRole('button')).toHaveText(['Go for a walk']);
    await menu.getByRole('button', { name: 'Add your own' }).click();
    const idea = page.getByRole('dialog', { name: 'activity details' });
    await idea.getByLabel('Name', { exact: true }).fill('Whittle a spoon');
    await checkPage(page, idea, 'Name', 'activity');
    await idea.getByLabel('Minutes (optional)').fill('30');
    await idea.getByRole('button', { name: 'Add', exact: true }).click();
    await menu.getByRole('button', { name: 'Change ideas' }).click();
    const list = page.getByRole('dialog', { name: 'Your activity ideas' });
    await page.screenshot({ path: test.info().outputPath('activity-list.png') });
    await list.getByRole('button', { name: 'Change Whittle a spoon' }).click();
    await idea.getByLabel('Name', { exact: true }).fill('Carve a spoon');
    await page.keyboard.press('Escape');
    await list.getByRole('button', { name: 'Change Go for a walk' }).click();
    await idea.getByRole('button', { name: 'Remove' }).click();
    await expect.poll(async () => (await saved(page)).activityMenus.flatMap((m: { activities: object[] }) => m.activities))
      .toEqual([expect.objectContaining({ title: 'Carve a spoon', durationMins: 30 })]);
  });

  for (const [section, title, picture] of [['Allies', 'Edit Ally', '.cs-item-picture'], ['Inventory', 'Edit Inventory Item', '.cs-gear-preview']] as const) {
    test(`item-pages: ${section} open with their words first and no level slider`, async ({ page, isMobile }) => {
      const list = await openSection(page, section, isMobile);
      const card = section === 'Allies' ? list.locator('.cs-ally-card').first() : list.locator('.cs-inv-card').first();
      await card.getByRole('button', { name: 'Edit', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: title });
      await checkPage(page, dialog, 'Name', section.toLowerCase(), 'Cancel');
      const words = (await dialog.getByLabel('Description', { exact: true }).boundingBox())!;
      const art = (await dialog.locator(picture).boundingBox())!;
      if (isMobile) expect(words.y, 'phone: words, then picture').toBeLessThan(art.y);
      else expect(art.x + art.width, 'web: picture beside the words').toBeLessThanOrEqual(words.x);
      await dialog.getByLabel('Description', { exact: true }).fill('In my own words');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect.poll(() => savedSheetJson(page)).toContain('In my own words');
    });
  }
});
