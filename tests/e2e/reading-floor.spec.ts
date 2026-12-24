import { expect, test } from './fixtures';
import { showHeader } from './sections';

/**
 * CS-171: a visitor can read Steve's sheet. Body text is at least 14px and nothing a visitor must
 * read is under 12px, on the home screen, the Character Sheet overview and the Skills view (card
 * subtitles and the I to V rank stops included). Long labels stay unclipped at the larger size.
 * CS-7 later raises the floor to 16px; this is the minimum regression check under it.
 */
type Page = import('@playwright/test').Page;
type Locator = import('@playwright/test').Locator;
type Sample = { text: string; px: number; cls: string };

const LABEL_FLOOR = 12;
const BODY_FLOOR = 14;

/** Every visible element with its own text inside `scope`: text, computed size and class. */
async function visibleText(scope: Locator): Promise<Sample[]> {
  return scope.evaluate((root) => {
    const out: { text: string; px: number; cls: string }[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      const text = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!el || !text || seen.has(el)) continue;
      seen.add(el);
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (el.closest('[aria-hidden="true"], .sr-only, .visually-hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const own = (e: Element) => (typeof e.className === 'string' ? e.className : (e.getAttribute('class') ?? '')).trim();
      const named = el.closest('[class]:not(svg *), svg[class]');
      const cls = own(el) || (named ? `<${own(named).split(' ')[0]}>` : '');
      // SVG text scales with its viewBox: measure the size on screen, not in user units.
      const scale = el instanceof SVGGraphicsElement ? Math.abs(el.getScreenCTM()?.d ?? 1) : 1;
      out.push({ text: text.slice(0, 40), px: parseFloat(getComputedStyle(el).fontSize) * scale, cls: `${el.tagName.toLowerCase()}.${cls}` });
    }
    return out;
  });
}

function floorFailures(samples: Sample[], floor: number) {
  return samples.filter((s) => s.px < floor - 0.01).map((s) => `${s.px.toFixed(2)}px ${s.cls} "${s.text}"`);
}

function smallest(samples: Sample[]) {
  return samples.reduce((a, b) => (b.px < a.px ? b : a));
}

/** Text that overflows its own box (clipped or ellipsised) inside `scope`. */
async function clipped(scope: Locator, selector: string): Promise<string[]> {
  return scope.locator(selector).evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).checkVisibility())
      .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map((el) => `${el.className} "${(el.textContent ?? '').trim().slice(0, 40)}" ${el.scrollWidth}/${el.clientWidth}`),
  );
}

async function measure(page: Page, scope: Locator, where: string, phone: boolean, log: string[]) {
  const samples = await visibleText(scope);
  expect(samples.length, `${where} has visible text`).toBeGreaterThan(0);
  const min = smallest(samples);
  log.push(`${phone ? 'mobile' : 'desktop'} ${where}: ${samples.length} labels, smallest ${min.px.toFixed(2)}px ${min.cls} "${min.text}"`);
  expect.soft(floorFailures(samples, LABEL_FLOOR), `${where}: visible text under ${LABEL_FLOOR}px`).toEqual([]);
  return samples;
}

test.describe('Visitor reading floor (CS-171)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone width');
  });

  test('Visitor reading floor: Steve home, overview and Skills read at 14px body and 12px labels', async ({ page }, testInfo) => {
    test.setTimeout(180_000); // three views at two widths, measured element by element
    const phone = testInfo.project.name === 'mobile-chromium';
    const log: string[] = [];
    await page.goto('/?demo=steve', { waitUntil: 'load' });
    await showHeader(page, phone);
    const open = page.getByRole('button', { name: 'Open Character Sheet', exact: true });
    await expect(open).toBeVisible({ timeout: 20_000 }); // the single-tab gate may show its wait notice first
    await page.evaluate(() => document.fonts.ready);

    // Body text: the document base and every visible paragraph meet 14px.
    const bodyPx = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
    expect(bodyPx, 'body font size').toBeGreaterThanOrEqual(BODY_FLOOR);
    log.push(`${phone ? 'mobile' : 'desktop'} body: ${bodyPx}px`);
    // No global zoom: the web's own text size is a percentage of the browser's, the phone keeps the browser's, and nothing scales the page.
    const zoom = await page.evaluate(() => ({
      root: parseFloat(getComputedStyle(document.documentElement).fontSize),
      zoom: getComputedStyle(document.body).getPropertyValue('zoom') || '1',
    }));
    expect(zoom.root, 'root font size').toBe(phone ? 16 : 18);
    expect(['1', 'normal', '']).toContain(zoom.zoom);

    const home = await measure(page, page.locator('body'), 'home', phone, log);
    // Long header labels (pinned names, ring captions) and tab counts stay whole at the larger size.
    expect.soft(await clipped(page.locator('body'), '.cs-header-slot-name, .cs-ring-icon-caption, .cs-section-tab, .csm-sync, .cs-quest-ribbon'), 'home labels clipped').toEqual([]);
    const homeParas = home.filter((s) => s.cls.startsWith('p.'));
    expect.soft(floorFailures(homeParas, BODY_FLOOR), 'home paragraphs under 14px').toEqual([]);

    // The current Character Sheet overview, then Skills from it.
    await open.click();
    const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
    await expect(overview).toBeVisible();
    const over = await measure(page, overview, 'overview', phone, log);
    expect.soft(floorFailures(over.filter((s) => s.cls.startsWith('p.')), BODY_FLOOR), 'overview paragraphs under 14px').toEqual([]);

    await overview.getByRole('button', { name: /^Strongest skills/ }).click();
    const skills = page.getByRole('dialog', { name: 'Skills' });
    await expect(skills).toBeVisible();
    const cards = skills.locator('.cs-class-grid .cs-class-card');
    expect(await cards.count()).toBeGreaterThan(0);
    const all = await measure(page, skills, 'Skills', phone, log);

    // Skill subtitles (11.84px in CS-91) now read as body text, in full.
    const subtitles = skills.locator('.cs-class-grid .cs-class-card small');
    const subPx = await subtitles.evaluateAll((els) =>
      els.filter((el) => (el as HTMLElement).checkVisibility()).map((el) => parseFloat(getComputedStyle(el).fontSize)),
    );
    expect(subPx.length, 'Skill subtitles visible').toBe(await cards.count());
    expect(Math.min(...subPx), 'Skill subtitle size').toBeGreaterThanOrEqual(BODY_FLOOR);
    expect(await clipped(skills, '.cs-class-grid .cs-class-card small'), 'Skill subtitles clipped').toEqual([]);

    // Rank stops I to V: at least 12px, inside the card and clear of each other.
    const stops = skills.locator('.cs-rank-stop');
    const stopPx = await stops.evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
    expect(stopPx.length).toBe((await cards.count()) * 5);
    expect(Math.min(...stopPx), 'rank stop size').toBeGreaterThanOrEqual(LABEL_FLOOR);
    expect(await clipped(skills, '.cs-rank-stop'), 'rank numerals clipped').toEqual([]);
    // Geometry on every card in one pass: each numeral inside its card and clear of the previous one.
    const overlaps = await cards.evaluateAll((els) =>
      els.flatMap((card, i) => {
        const box = card.getBoundingClientRect();
        const bad: string[] = [];
        let prevRight = -Infinity;
        card.querySelectorAll('.cs-rank-stop').forEach((stop, s) => {
          const b = stop.getBoundingClientRect();
          if (b.left < box.left - 0.5 || b.right > box.right + 0.5) bad.push(`card ${i} stop ${s + 1} outside card`);
          if (b.left < prevRight - 0.5) bad.push(`card ${i} stop ${s + 1} overlaps the previous`);
          prevRight = b.right;
        });
        return bad;
      }),
    );
    expect(overlaps, 'rank stops inside cards and apart').toEqual([]);

    // Long labels: the sort and role filter buttons keep their full text.
    expect(await clipped(skills, 'button'), 'Skills buttons clipped').toEqual([]);
    const longest = all.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    log.push(`${phone ? 'mobile' : 'desktop'} Skills: subtitles min ${Math.min(...subPx)}px, rank stops min ${Math.min(...stopPx)}px, longest label "${longest.text}"`);

    await testInfo.attach('reading-floor', { body: log.join('\n'), contentType: 'text/plain' });
    console.log(log.join('\n'));
  });

  /**
   * CS-426: the full Skills and Enemies grids read at 16px (names, subtitles, badges, all five rank
   * numerals) with nothing clipped or overlapping, while portraits keep their framing. Camp panels
   * keep their compact sheet. The phone project covers 320 and 390, desktop 741 and 1440. The
   * portrait baseline is the same page with the CS-426 rules removed (classCardReading.css marks
   * every rule with GRID_MARKER); CS-425 recorded 171, 216 and 218px squares at 390, 741 and 1440.
   */
  test('Visitor reading floor: Skills and Enemies grid labels read at 16px with portraits unchanged', async ({ page }, testInfo) => {
    test.setTimeout(150_000); // two grids at two widths, each loaded fresh from home
    const phone = testInfo.project.name === 'mobile-chromium';
    const widths = phone ? [320, 390] : [741, 1440];
    const height = phone ? 839 : 900;
    const ACTION = 8_000;
    const GRID_FLOOR = 16;
    const GRID_MARKER = '.cs-class-grid:not(.is-panel)';
    const CS425: Record<number, number> = { 390: 171, 741: 216, 1440: 218 };
    const surfaces = [
      { name: 'Skills', from: /^Strongest skills/ },
      { name: 'Enemies', from: /^Enemy ↗/ },
    ] as const;
    const log: string[] = [];
    const { createHash } = await import('node:crypto');

    for (const width of widths) {
      for (const surface of surfaces) {
        const where = `${width}px ${surface.name}`;
        await page.setViewportSize({ width, height });
        await page.goto('/?demo=steve', { waitUntil: 'load', timeout: ACTION });
        await showHeader(page, phone);
        const open = page.getByRole('button', { name: 'Open Character Sheet', exact: true });
        await expect(open).toBeVisible({ timeout: ACTION });
        await page.evaluate(() => document.fonts.ready);

        // Camp panels stay outside this slice: their rank stops keep the CS-171 size.
        if (surface.name === 'Skills') {
          const panelStops = await page.locator('.cs-class-grid.is-panel .cs-rank-stop').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
          expect.soft(panelStops.filter((px) => px >= GRID_FLOOR), `${where}: Camp panel stops changed`).toEqual([]);
          log.push(`${where}: Camp panel stops ${panelStops.length ? `${Math.min(...panelStops)}-${Math.max(...panelStops)}px x${panelStops.length}` : 'none rendered'}`);
        }

        await open.click({ timeout: ACTION });
        const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
        await expect(overview).toBeVisible({ timeout: ACTION });
        await overview.getByRole('button', { name: surface.from }).click({ timeout: ACTION, noWaitAfter: true });
        const dialog = page.getByRole('dialog', { name: surface.name });
        await expect(dialog).toBeVisible({ timeout: ACTION });
        const grid = dialog.locator(GRID_MARKER).first();
        const cards = grid.locator('.cs-class-card');
        await expect(cards.first()).toBeVisible({ timeout: ACTION });
        const count = await cards.count();
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0); // no hover lift while measuring

        // Computed sizes of every grid label, card by card.
        const sizes = await cards.evaluateAll((els) =>
          els.map((card) => {
            const px = (sel: string) => [...card.querySelectorAll(sel)].map((el) => parseFloat(getComputedStyle(el).fontSize));
            return { name: px('.cs-class-card-text strong'), sub: px('.cs-class-card-text small'), badge: px('.cs-class-card-badge > *'), stops: px('.cs-rank-stop') };
          }),
        );
        const flat = (k: keyof (typeof sizes)[number]) => sizes.flatMap((s) => s[k]);
        for (const k of ['name', 'sub', 'badge'] as const) {
          expect(flat(k).length, `${where}: one ${k} per card`).toBe(count);
        }
        expect(sizes.every((s) => s.stops.length === 5), `${where}: all five rank stops on every card`).toBe(true);
        const under = (['name', 'sub', 'badge', 'stops'] as const).flatMap((k) => flat(k).filter((px) => px < GRID_FLOOR - 0.01).map((px) => `${k} ${px}px`));
        expect(under, `${where}: grid labels under ${GRID_FLOOR}px`).toEqual([]);

        // Nothing clipped: names wrap rather than ellipsise, and every label fits its own box.
        expect(await clipped(grid, '.cs-class-card-text strong, .cs-class-card-text small, .cs-class-card-badge > *, .cs-rank-stop'), `${where}: grid labels clipped`).toEqual([]);
        const nowrap = await grid.locator('.cs-class-card-text strong').evaluateAll((els) =>
          els.filter((el) => getComputedStyle(el).whiteSpace === 'nowrap' || getComputedStyle(el).textOverflow === 'ellipsis').length,
        );
        expect(nowrap, `${where}: names set to nowrap or ellipsis`).toBe(0);

        // Geometry: all five stops inside the card and apart; text band below the art; rows stacked
        // without overlap (track, badge, name, subtitle) and inside the card.
        const layout = await cards.evaluateAll((els) =>
          els.flatMap((card, i) => {
            const bad: string[] = [];
            const box = card.getBoundingClientRect();
            const r = (sel: string) => card.querySelector(sel)?.getBoundingClientRect();
            let prevRight = -Infinity;
            card.querySelectorAll('.cs-rank-stop').forEach((stop, s) => {
              const b = stop.getBoundingClientRect();
              if (b.left < box.left - 0.5 || b.right > box.right + 0.5) bad.push(`card ${i} stop ${s + 1} outside card`);
              if (b.left < prevRight - 0.5) bad.push(`card ${i} stop ${s + 1} overlaps the previous`);
              prevRight = b.right;
            });
            const stage = r('.cs-class-card-stage');
            const rows = [
              ['track', r('.cs-rank-track')],
              ['badge', r('.cs-class-card-badge')],
              ['name', r('.cs-class-card-head')],
              ['subtitle', r('.cs-class-card-text small')],
            ] as const;
            let prevBottom = stage ? stage.bottom : box.top;
            for (const [label, b] of rows) {
              if (!b) continue;
              if (b.top < prevBottom - 0.5) bad.push(`card ${i} ${label} overlaps the row above`);
              if (b.left < box.left - 0.5 || b.right > box.right + 0.5 || b.bottom > box.bottom + 0.5) bad.push(`card ${i} ${label} outside card`);
              prevBottom = b.bottom;
            }
            return bad;
          }),
        );
        expect(layout, `${where}: grid labels inside cards and apart`).toEqual([]);
        const wrapped = await grid.locator('.cs-class-card-text strong').evaluateAll((els) =>
          els.filter((el) => el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight) * 1.5).length,
        );

        const shot = await dialog.screenshot({ timeout: ACTION });
        await testInfo.attach(`CS-426 ${where}`, { body: shot, contentType: 'image/png' });
        const hash = createHash('sha256').update(shot).digest('hex').slice(0, 16);

        // Portrait geometry versus baseline: the same cards with the CS-426 rules removed.
        const portraits = () =>
          cards.evaluateAll((els) =>
            els.map((card) => {
              const c = card.getBoundingClientRect();
              const s = card.querySelector('.cs-class-card-stage')!.getBoundingClientRect();
              const img = card.querySelector('img.cs-class-card-art')!;
              const a = img.getBoundingClientRect();
              const st = getComputedStyle(img);
              return [c.width, s.width, s.height, s.left - c.left, s.top - c.top, a.width, a.height, a.left - s.left, a.top - s.top].map((n) => Math.round(n * 2) / 2).join(',') + ` ${st.objectFit} ${st.objectPosition} ${st.padding}`;
            }),
          );
        const after = await portraits();
        const removed = await page.evaluate((marker) => {
          let n = 0;
          const strip = (list: CSSRuleList) => {
            for (let i = list.length - 1; i >= 0; i--) {
              const rule = list[i];
              if (rule instanceof CSSStyleRule && rule.selectorText.includes(marker)) {
                ((rule.parentRule as CSSGroupingRule | null) ?? rule.parentStyleSheet!).deleteRule(i);
                n++;
              } else if (rule instanceof CSSGroupingRule) strip(rule.cssRules);
            }
          };
          for (const sheet of [...document.styleSheets]) strip(sheet.cssRules);
          return n;
        }, GRID_MARKER);
        expect(removed, `${where}: CS-426 rules found to remove`).toBeGreaterThan(0);
        const baseFloor = await grid.locator('.cs-rank-stop').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(baseFloor, `${where}: baseline restores the CS-171 stop size`).toBeLessThan(GRID_FLOOR);
        const before = await portraits();
        expect(after, `${where}: portrait geometry matches baseline`).toEqual(before);

        const art = parseFloat(after[0].split(',')[5]);
        const known = CS425[width] ? `, CS-425 ${CS425[width]}px` : '';
        log.push(`${where}: ${count} cards, names ${Math.min(...flat('name'))}px (${wrapped} wrapped), subtitles ${Math.min(...flat('sub'))}px, badges ${Math.min(...flat('badge'))}px, stops ${Math.min(...flat('stops'))}px x${flat('stops').length}, portrait ${art}px square${known}, unchanged across ${removed} rules, screenshot sha256 ${hash}`);
      }
    }

    await testInfo.attach('reading-floor-grids', { body: log.join('\n'), contentType: 'text/plain' });
    console.log(log.join('\n'));
  });
});
