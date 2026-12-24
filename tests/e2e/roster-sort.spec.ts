import { expect, savedSheetJson, test } from './fixtures';
import { showHeader } from './sections';

/**
 * CS-54: Skill and Enemy cards show a milestone track marked I to V, and both popouts get
 * display-only sort toggles (level low to high, priority low to high). Steve's example sheet has
 * rank ties and different HP. Ties keep the default order; nothing is saved.
 */
type Page = import('@playwright/test').Page;
type Locator = import('@playwright/test').Locator;
type SteveSkill = { name: string; mastery: number; importance: number; role: string };
type SteveEnemy = { name: string; rank: number; priority: number; hp: number };

/** The existing belt thresholds (belts.ts BELTS minMastery): Rank I from 0, II 20, III 45, IV 70, V 90. */
const beltTier = (mastery: number) => [0, 20, 45, 70, 90].filter((min) => mastery >= min).length;
const NUMERALS = ['I', 'II', 'III', 'IV', 'V'];

async function openRoster(page: Page, section: 'Skills' | 'Enemies') {
  await showHeader(page, Boolean(test.info().project.use.isMobile));
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
  await overview.getByRole('button', { name: section === 'Skills' ? /^Strongest skills/ : /^Enemy/ }).click();
  const view = page.getByRole('dialog', { name: section });
  await expect(view).toBeVisible();
  return view;
}

async function savedRoster(page: Page): Promise<{ skills: SteveSkill[]; enemies: SteveEnemy[] }> {
  const sheet = JSON.parse(await savedSheetJson(page));
  return { skills: sheet.skills, enemies: sheet.enemies };
}

async function closeAll(page: Page) {
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Card names in grid order (the subtitle is the Skill or Enemy name). */
const order = (scope: Locator) => scope.locator('.cs-class-grid .cs-class-card small').allTextContents();

/** Stable sort of the default order by one field: what the toggle must show, ties included. */
function expected<T>(defaultOrder: string[], by: Map<string, T>, key: (row: T) => number) {
  return [...defaultOrder].sort((a, b) => key(by.get(a)!) - key(by.get(b)!));
}

/** Every card: five numerals I..V visible, inside the card, not overlapping; the lit stop is the card's tier. */
async function expectTracks(scope: Locator, tierOf: (name: string) => number) {
  const cards = scope.locator('.cs-class-grid .cs-class-card');
  const n = await cards.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i += 1) {
    const card = cards.nth(i);
    const name = (await card.locator('small').textContent()) ?? '';
    const track = card.locator('.cs-rank-track');
    await expect(track, `${name} track`).toHaveAttribute('data-tier', String(tierOf(name)));
    const stops = track.locator('.cs-rank-stop');
    await expect(stops).toHaveText(NUMERALS);
    await expect(track.locator('.cs-rank-stop.is-current')).toHaveText(NUMERALS[tierOf(name) - 1]);
    await expect(track.locator('.cs-rank-stop.is-reached')).toHaveCount(tierOf(name));
    if (i > 2) continue; // geometry on the first three is enough; same CSS on every card
    await card.scrollIntoViewIfNeeded();
    const box = (await card.boundingBox())!;
    let prevRight = -Infinity;
    for (let s = 0; s < 5; s += 1) {
      await expect(stops.nth(s)).toBeVisible();
      const b = (await stops.nth(s).boundingBox())!;
      expect(b.x, `${name} ${NUMERALS[s]} inside card`).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(b.x + b.width, `${name} ${NUMERALS[s]} inside card`).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(b.x, `${name} ${NUMERALS[s]} clear of ${NUMERALS[s - 1] ?? 'edge'}`).toBeGreaterThanOrEqual(prevRight - 0.5);
      prevRight = b.x + b.width;
    }
  }
}

test.describe('Rank milestones and roster sort (CS-54)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone width');
  });

  test('tracks show I to V and the sort toggles reorder both popouts without saving', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await page.goto('/?demo=steve', { waitUntil: 'load' });
    await expect(page.locator('.cs-hud-header, .csf-page').first()).toBeVisible();
    // Boot normalizes the example roster and adds stock entries absent from the raw fixture.
    await expect.poll(() => savedSheetJson(page), { timeout: 15000 }).toContain('"name":"Steve"');
    const steve = await savedRoster(page);
    const skillBy = new Map(steve.skills.map((s) => [s.name, s]));
    const enemyBy = new Map(steve.enemies.map((e) => [e.name, e]));
    expect(new Set(steve.enemies.map((e) => e.rank)).size).toBeLessThan(steve.enemies.length);
    const skillTier = (name: string) => beltTier(skillBy.get(name)!.mastery);
    const enemyTier = (name: string) => enemyBy.get(name)!.rank;

    if (!phone) {
      await expectTracks(page.getByRole('region', { name: 'Skills' }), skillTier);
      await expectTracks(page.getByRole('region', { name: 'Enemies' }), enemyTier);
    }

    // Enemies: rank low to high, then priority low to high, then back to default.
    let view = await openRoster(page, 'Enemies');
    await expect(view.locator('.cs-class-grid .cs-class-card')).toHaveCount(steve.enemies.length);
    await expectTracks(view, enemyTier);
    const enemyDefault = await order(view);
    const rankToggle = view.getByRole('button', { name: 'Rank: low to high' });
    const enemyPrio = view.getByRole('button', { name: 'Priority: low to high' });
    await rankToggle.click();
    await expect(rankToggle).toHaveAttribute('aria-pressed', 'true');
    const byRank = expected(enemyDefault, enemyBy, (e) => e.rank);
    expect(byRank).not.toEqual(enemyDefault);
    await expect.poll(() => order(view)).toEqual(byRank);
    await expectTracks(view, enemyTier);
    await enemyPrio.click();
    await expect(rankToggle).toHaveAttribute('aria-pressed', 'false');
    const byPrio = expected(enemyDefault, enemyBy, (e) => e.priority);
    expect(byPrio).not.toEqual(byRank);
    await expect.poll(() => order(view)).toEqual(byPrio);
    await enemyPrio.click();
    await expect.poll(() => order(view)).toEqual(enemyDefault);
    await rankToggle.click();
    await closeAll(page);
    view = await openRoster(page, 'Enemies');
    await expect.poll(() => order(view), 'sort is not remembered').toEqual(enemyDefault);
    await closeAll(page);

    // Skills: mastery low to high, importance low to high, with a role filter kept.
    view = await openRoster(page, 'Skills');
    await expect(view.locator('.cs-class-grid .cs-class-card')).toHaveCount(steve.skills.length);
    await expectTracks(view, skillTier);
    const skillDefault = await order(view);
    const mastery = view.getByRole('button', { name: 'Mastery: low to high' });
    const importance = view.getByRole('button', { name: 'Importance: low to high' });
    // Skills are listed by role, and each sort works inside a role.
    const roles = [...new Set(skillDefault.map((n) => skillBy.get(n)!.role))];
    const byRole = (key: (s: (typeof steve.skills)[number]) => number) =>
      roles.flatMap((role) => expected(skillDefault.filter((n) => skillBy.get(n)!.role === role), skillBy, key));
    expect(skillDefault, 'one group for each role').toEqual(byRole(() => 0));
    await mastery.click();
    await expect.poll(() => order(view)).toEqual(byRole((s) => s.mastery));
    await importance.click();
    await expect.poll(() => order(view)).toEqual(byRole((s) => s.importance));
    await view.getByRole('button', { name: 'Tank', exact: true }).click();
    const tanks = skillDefault.filter((n) => skillBy.get(n)!.role === 'Tank');
    await expect.poll(() => order(view)).toEqual(expected(tanks, skillBy, (s) => s.importance));
    await mastery.click();
    await expect.poll(() => order(view)).toEqual(expected(tanks, skillBy, (s) => s.mastery));
    await expectTracks(view, skillTier);
    await mastery.click();
    await expect.poll(() => order(view)).toEqual(tanks);
    await closeAll(page);

    // Display only: the saved sheet (order, mastery, HP, rank, priority) is unchanged.
    expect(await savedRoster(page)).toEqual(steve);
  });
});

test('existing Skill supports fine-tuning and Undo, Enemy uses ranks only', async ({ page }, info) => {
  test.skip(!['desktop-chromium', 'mobile-chromium'].includes(info.project.name));
  await page.goto('/?demo=steve');
  const skills = await openRoster(page, 'Skills');
  const first = skills.locator('.cs-class-grid .cs-class-card').first();
  const name = await first.locator('small').innerText();
  const mastery = async () => (await savedRoster(page)).skills.find((skill) => skill.name === name)!.mastery;
  const before = await mastery();
  await first.click();
  const drawer = page.getByRole('dialog', { name: 'skill details' });
  const fine = drawer.getByRole('button', { name: /Fine-tune mastery/ });
  const phone = info.project.name === 'mobile-chromium';
  if (phone) {
    // Exact percent stays on the computer; a phone sets mastery by tier, on the slider.
    await expect(fine).toHaveCount(0);
    const [tier, value] = before === 90 ? ['3', 45] as const : ['5', 90] as const;
    await drawer.getByRole('slider', { name: 'Skill tier' }).fill(tier);
    await expect.poll(mastery).toBe(value);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  } else {
    await fine.press('Enter');
    await expect(page.locator('.cs-tier-popout-panel')).toBeFocused();
    const slider = page.getByRole('slider', { name: 'Skill mastery' });
    await slider.press(before === 100 ? 'Home' : 'End');
    await expect.poll(mastery).toBe(before === 100 ? 0 : 100);
    await slider.blur();
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(mastery).toBe(before);
  if (!phone) {
    await page.keyboard.press('Escape');
    await expect(fine).toBeFocused();
  }
  await expect(drawer).toBeVisible();
  await closeAll(page);
  const enemies = await openRoster(page, 'Enemies');
  await enemies.locator('.cs-class-grid .cs-class-card').first().click();
  const enemy = page.getByRole('dialog', { name: 'enemy details' });
  await expect(enemy.getByRole('button', { name: /^Rank [IV]+$/ })).toHaveCount(5);
  await expect(enemy.getByText(/Fine-tune mastery/)).toHaveCount(0);
});
