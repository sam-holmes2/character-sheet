import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { showHeader } from './sections';

/**
 * CS-505: the Camp scene shows behind the whole Sheet and through the header pins. On Steve (fictional),
 * by day and by night at 390, 741 and 1440: no pin, clock, Check-in or caption carries a filled backplate,
 * frame, glow or pill, in idle, due and Rest states; header labels keep composited contrast of at least
 * 4.5:1 (3:1 for large text) at the top and scrolled frames; keyboard outlines show; the pin and mode
 * pickers work. Contrast is measured on the screen: two shots of each label, ink on and ink transparent,
 * give the glyph pixels and the painting and shading actually under them. The ratio reported is the
 * 2nd percentile over glyph pixels, so a few anti-aliased edge pixels cannot hide a failure or fake one.
 */
const HOURS = [
  { name: 'day', hour: 10 },
  { name: 'night', hour: 22 },
] as const;

const DESKTOP_LABELS = [
  '.cs-hud-header .cs-header-slot-name',
  '.cs-hud-header .cs-ring-icon-caption',
  '.cs-hud-header .cs-char-name',
  '.cs-hud-header .cs-featured-title-btn',
  '.cs-hud-header .cs-big-time',
  '.cs-hud-header .cs-header-level-text',
  // The section nav stays in view once the header scrolls away.
  '.cs-sheet-nav .cs-section-tab',
].join(',');
const PHONE_LABELS = ['.csm-header h1 button', '.csm-header .csm-title', '.csm-pins .cs-header-slot', '.csm-head'].join(',');

/** Header parts that must sit straight on the painting. */
const PLATES = [
  '.cs-hud-header.cs-skin-scene .cs-header-slots',
  '.cs-hud-header.cs-skin-scene .cs-clock-row',
  '.cs-hud-header.cs-skin-scene .cs-header-slot',
  '.cs-hud-header.cs-skin-scene .cs-header-slot-plate',
  '.cs-hud-header.cs-skin-scene .cs-header-slot-name',
  '.cs-hud-header.cs-skin-scene .cs-ring-icon',
  '.cs-hud-header.cs-skin-scene .cs-ring-icon-caption',
  '.csm-header .csm-pins .cs-header-slot',
  '.csm-header .cs-header-slot-plate',
  '.csm-header .cs-header-slot-name',
].join(',');

async function open(page: Page, hour: number) {
  const t = new Date();
  t.setHours(hour, 0, 0, 0);
  await page.clock.setSystemTime(t);
  await page.goto('/', { waitUntil: 'load' });
  await showHeader(page, page.viewportSize()!.width <= 600);
  await expect(page.locator('.cs-hud-header:visible, .csm-header:visible')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '[data-cs-ink-off],[data-cs-ink-off] *{color:transparent!important;-webkit-text-fill-color:transparent!important}' });
}

async function expectNoBackplates(page: Page, where: string) {
  const filled = await page.locator(PLATES).evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).checkVisibility())
      .map((el) => {
        const s = getComputedStyle(el);
        const alpha = (c: string) => (c === 'transparent' ? 0 : Number(/rgba?\([^)]*?,\s*[^,]+,\s*[^,]+(?:,\s*([\d.]+))?\)/.exec(c)?.[1] ?? 1));
        const borders = ['Top', 'Right', 'Bottom', 'Left'].some(
          (side) => parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 && alpha(s.getPropertyValue(`border-${side.toLowerCase()}-color`)) > 0,
        );
        const bad = [
          s.backgroundImage !== 'none' && 'background image',
          alpha(s.backgroundColor) > 0 && `background ${s.backgroundColor}`,
          s.boxShadow !== 'none' && 'box shadow',
          borders && 'border',
        ].filter(Boolean);
        return bad.length ? `${el.className}: ${bad.join(', ')}` : '';
      })
      .filter(Boolean),
  );
  expect(filled, `${where}: filled backplates`).toEqual([]);
  await expect(page.locator('.cs-checkin-due-halo:visible')).toHaveCount(0);
  const discs = await page.locator('.cs-hud-header.cs-skin-scene .cs-ring-icon-disc img').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).filter).filter((f) => f !== 'none'),
  );
  expect(discs, `${where}: glowing ring icons`).toEqual([]);
}

/** Decodes Chrome's 8-bit, non-interlaced RGB or RGBA screenshot PNGs into RGBA pixels. */
function decodePng(png: Buffer): { width: number; height: number; data: Uint8Array } {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  const idat: Buffer[] = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.toString('ascii', pos + 4, pos + 8);
    const body = png.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0) throw Error('Unsupported PNG');
      channels = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0;
      if (!channels) throw Error('Unsupported PNG colour type');
    } else if (type === 'IDAT') idat.push(body);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const f = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x += 1) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= channels ? px[y * stride + x - channels]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? px[(y - 1) * stride + x - channels]! : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      px[y * stride + x] = (v + pred) & 255;
    }
  }
  if (channels === 4) return { width, height, data: px };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < px.length; i += 3, j += 4) {
    data[j] = px[i]!;
    data[j + 1] = px[i + 1]!;
    data[j + 2] = px[i + 2]!;
    data[j + 3] = 255;
  }
  return { width, height, data };
}

const lin = (v: number) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/** 2nd-percentile contrast between the ink colour and the pixels under the glyphs. */
function glyphContrast(onPng: Buffer, offPng: Buffer, color: string): number | null {
  const a = decodePng(onPng).data;
  const b = decodePng(offPng).data;
  const [r, g, bl] = (color.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number);
  const ink = lum(r!, g!, bl!);
  const ratios: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i += 4) {
    const diff = Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    if (diff < 90) continue; // not a glyph pixel
    const bg = lum(b[i]!, b[i + 1]!, b[i + 2]!);
    ratios.push((Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05));
  }
  if (ratios.length < 8) return null;
  ratios.sort((x, y) => x - y);
  return ratios[Math.floor(ratios.length * 0.02)]!;
}

interface Reading {
  text: string;
  ratio: number;
  need: number;
}

async function readContrast(page: Page, label: Locator): Promise<Reading | null> {
  const box = await label.boundingBox();
  const vp = page.viewportSize()!;
  if (!box || box.width < 2 || box.height < 2) return null;
  if (box.y < 0 || box.x < 0 || box.y + box.height > vp.height || box.x + box.width > vp.width) return null;
  const meta = await label.evaluate((el) => {
    const s = getComputedStyle(el);
    const px = parseFloat(s.fontSize);
    const bold = Number(s.fontWeight) >= 700;
    return { text: (el.textContent ?? '').trim(), color: s.color, large: px >= 24 || (bold && px >= 18.66) };
  });
  if (!meta.text) return null;
  const clip = { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width) + 1, height: Math.ceil(box.height) + 1 };
  const on = await page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  await label.evaluate((el) => el.setAttribute('data-cs-ink-off', ''));
  const off = await page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  await label.evaluate((el) => el.removeAttribute('data-cs-ink-off'));
  const ratio = glyphContrast(on, off, meta.color);
  return ratio === null ? null : { text: meta.text, ratio, need: meta.large ? 3 : 4.5 };
}

async function expectReadableLabels(page: Page, phone: boolean, where: string) {
  const labels = page.locator(phone ? PHONE_LABELS : DESKTOP_LABELS);
  const readings: Reading[] = [];
  for (let i = 0; i < (await labels.count()); i += 1) {
    const label = labels.nth(i);
    if (!(await label.isVisible())) continue;
    const r = await readContrast(page, label);
    if (r) readings.push(r);
  }
  const low = readings.filter((r) => r.ratio < r.need).map((r) => `"${r.text}" ${r.ratio.toFixed(2)}:1 < ${r.need}:1`);
  // Kept beside the run as evidence: every label and its measured ratio.
  const out = test.info().outputPath('contrast.txt');
  mkdirSync(dirname(out), { recursive: true });
  appendFileSync(out, `${where}\n${readings.map((r) => `  ${r.ratio.toFixed(2)}:1 (need ${r.need}) ${r.text.slice(0, 40)}`).join('\n')}\n`);
  expect(low, `${where}: labels under contrast`).toEqual([]);
  return readings.length;
}

/** The fixed scene layer behind the Sheet: the same painting at every scroll position. */
async function sceneLayer(page: Page) {
  return page.locator('main.cs-app').evaluate((el) => getComputedStyle(el, '::before').backgroundImage);
}

for (const width of [390, 741, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width < 600 ? 844 : 900 } });

    for (const { name, hour } of HOURS) {
      test(`Camp scene: ${name} header shows the painting through pins with readable labels at ${width}px`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop-chromium', 'Widths run once on the desktop project');
        test.setTimeout(90_000);
        const phone = width < 601;
        await open(page, hour);
        const header = page.locator(phone ? '.csm-header' : '.cs-hud-header.cs-skin-scene');
        await expect(header).toBeVisible();
        await expect(header).toHaveAttribute('data-tod', hour === 10 ? /day|dawn/ : /night|dusk/);
        expect(await header.evaluate((el) => getComputedStyle(el).backgroundImage), 'header paints the scene').toContain('url(');
        const layerTop = await sceneLayer(page);
        expect(layerTop, 'scene behind the whole Sheet').toContain('url(');

        await expectNoBackplates(page, `${width}px ${name} top`);
        expect(await expectReadableLabels(page, phone, `${width}px ${name} top`)).toBeGreaterThan(2);

        await page.mouse.move(width / 2, 500);
        await page.mouse.wheel(0, 700);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
        await page.waitForTimeout(250);
        expect(await sceneLayer(page), 'same scene when scrolled').toBe(layerTop);
        await expectNoBackplates(page, `${width}px ${name} scrolled`);
        // The phone header and the wide section nav stay in view. Up to 960px the nav takes two rows, so it scrolls away.
        const stays = phone || width > 960;
        if (!phone) await expect(page.locator('.cs-sheet-nav')).toHaveCSS('position', stays ? 'sticky' : 'static');
        const read = await expectReadableLabels(page, phone, `${width}px ${name} scrolled`);
        if (stays) expect(read).toBeGreaterThan(2);
        await page.mouse.wheel(0, -2000);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

        // Keyboard outlines stay on the header controls.
        const control = header.locator(phone ? '.csm-pins .cs-header-slot' : '.cs-header-slot.is-enemy').first();
        await control.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(control).toBeFocused();
        expect(await control.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');

        // The pin picker still works.
        if (!phone) {
          await control.click();
          const picker = page.locator('dialog.cs-avatar-picker');
          await expect(picker).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(picker).toBeHidden();
        } else {
          await control.click();
          await expect(page.getByRole('dialog').first()).toBeVisible();
          await page.keyboard.press('Escape');
        }
      });
    }

    test(`Camp scene: Rest keeps captions free of pills and readable at ${width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop-chromium', 'Widths run once on the desktop project');
      test.setTimeout(90_000);
      const phone = width < 601;
      await open(page, 22);
      // The mode picker still works: choose Rest.
      await page.getByRole('button', { name: /^(Current mode|What now|Current activity)/ }).first().click();
      const rest = page.getByRole('button', { name: /^Rest\b/ }).first();
      await expect(rest).toBeVisible();
      await rest.click();
      await expect(page.locator(phone ? '.csm-header' : '.cs-hud-header')).toHaveAttribute('data-mode', 'Rest');
      // Choosing a mode may leave the Activity menu open; close it before reading the header.
      const menu = page.getByRole('dialog', { name: 'Activity' });
      if (await menu.isVisible()) await menu.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(menu).toBeHidden();
      await expect(page.getByRole('button', { name: /Current mode: Rest/ }).first()).toBeVisible();
      await expectNoBackplates(page, `${width}px Rest`);
      await expectReadableLabels(page, phone, `${width}px Rest`);
    });
  });
}
