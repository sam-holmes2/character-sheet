// @verify-web-version: 1.0.0
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import config from '../../verify.config';
import { expect, expectA11yClean, expectHealthyLayout, expectSecurityHeaders, test } from './fixtures';
import { shouldCheckSecurityHeaders } from './harness';

type A11yBucket = { initial?: Record<string, number>; modal?: Record<string, number> };
type BaselineFile = { desktop?: A11yBucket; mobile?: A11yBucket };

function loadBaseline(isMobile: boolean): A11yBucket {
  const p = join(process.cwd(), 'tests', 'e2e', 'a11y-baseline.json');
  if (!existsSync(p)) return {};
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as BaselineFile;
    return isMobile ? (parsed.mobile ?? {}) : (parsed.desktop ?? {});
  } catch {
    return {};
  }
}

function routeUrl(route: string, baseURL: string | undefined): string {
  if (config.target.kind === 'file' && baseURL) {
    if (!route || route === '/') return baseURL;
    if (route.startsWith('#')) return `${baseURL}${route}`;
    return new URL(route, baseURL).href;
  }
  return route;
}

async function settlePage(page: Page): Promise<void> {
  if (config.readySelector) {
    await expect(page.locator(config.readySelector).first()).toBeVisible();
  }
  await page.evaluate(() => document.fonts.ready);
}

const DEFAULT_IGNORE_NAMES = /delete|remove|reset|clear all|destroy|sign out|log out|logout|disconnect|unlink|purchase|buy now|pay/i;
const LAUNCHER_SELECTOR = [
  '[role="tab"]',
  '[aria-expanded]',
  '[aria-haspopup="dialog"]',
  '[aria-haspopup="true"]',
  'details > summary',
  'nav button',
].join(', ');

test.describe('Default verification coverage', () => {
  test('routes settle with valid layout, a11y, headers, and same-origin 200s', async ({
    page,
    baseURL,
    isMobile,
  }, testInfo) => {
    const routes = config.routes?.length ? config.routes : ['/'];
    const baseline = loadBaseline(isMobile);
    const sameOriginUrls = new Set<string>();
    const ownOrigin = baseURL && !baseURL.startsWith('file://') ? new URL(baseURL).origin : '';

    for (let i = 0; i < routes.length; i += 1) {
      const target = routeUrl(routes[i]!, baseURL);
      const res = await page.goto(target, { waitUntil: 'load' });
      await settlePage(page);

      if (i === 0) {
        if (shouldCheckSecurityHeaders(config)) {
          expectSecurityHeaders(res);
        }
        if (
          process.env.VERIFY_PROOF === '1' &&
          (testInfo.project.name === 'desktop-chromium' || testInfo.project.name === 'mobile-chromium')
        ) {
          const proofDir = process.env.CODEX_QA_OUTPUT_DIR
            ? resolve(process.env.CODEX_QA_OUTPUT_DIR)
            : resolve(process.cwd(), 'test-results', 'proof');
          const { mkdirSync } = await import('node:fs');
          mkdirSync(proofDir, { recursive: true });
          await page.screenshot({ path: join(proofDir, `${testInfo.project.name}-settled.png`), fullPage: false });
        }
      }

      const primary = i === 0 ? (config.crawl?.primarySelectors ?? []).map((s) => page.locator(s).first()) : [];
      await expectHealthyLayout(page, { primary });
      await expectA11yClean(page, { baseline: baseline.initial });

      const discovered = await page.evaluate(() => {
        const urls: string[] = [];
        const pushAttr = (el: Element, attr: string) => {
          const v = el.getAttribute(attr)?.trim();
          if (!v || v.startsWith('#') || /^(mailto:|tel:|javascript:|data:|blob:)/i.test(v)) return;
          urls.push(v);
        };
        document.querySelectorAll('a[href], link[href]').forEach((el) => pushAttr(el, 'href'));
        document.querySelectorAll('img[src], script[src], source[src], video[src], audio[src]').forEach((el) => pushAttr(el, 'src'));
        return urls;
      });

      const pageUrl = page.url();
      for (const raw of discovered) {
        try {
          const resolved = new URL(raw, pageUrl);
          resolved.hash = '';
          if (config.target.kind === 'file') {
            if (resolved.protocol === 'file:') sameOriginUrls.add(resolved.href);
          } else if (resolved.origin === ownOrigin) {
            sameOriginUrls.add(resolved.href);
          }
        } catch {
          // Ignore malformed non-URL attributes.
        }
      }
    }

    const broken: string[] = [];
    for (const url of sameOriginUrls) {
      if (config.target.kind === 'file') {
        try {
          if (!existsSync(fileURLToPath(url))) broken.push(`${url} (missing file)`);
        } catch {
          broken.push(`${url} (invalid file URL)`);
        }
      } else {
        const r = await page.request.get(url);
        if (r.status() >= 400) broken.push(`${url} (${r.status()})`);
      }
    }
    expect(broken, `Broken same-origin links/assets: ${broken.join(', ')}`).toEqual([]);
  });

  test('role-based crawl of tabs, disclosures, and dialog launchers', async ({ page, baseURL, isMobile }) => {
    test.skip(config.crawl?.enabled === false, 'crawl disabled in verify.config.ts');
    const routes = config.routes?.length ? config.routes : ['/'];
    const baseline = loadBaseline(isMobile);
    const full = process.env.VERIFY_FULL === '1';
    const maxPerRoute = full ? Number.POSITIVE_INFINITY : (config.crawl?.maxLaunchersPerRoute ?? 12);
    const ignoreSelectors = config.crawl?.ignoreSelectors ?? [];
    const ignoreNames = config.crawl?.ignoreNames ?? DEFAULT_IGNORE_NAMES;
    const selector = [LAUNCHER_SELECTOR, ...(config.crawl?.launcherSelectors ?? [])].join(', ');

    for (const route of routes) {
      await page.goto(routeUrl(route, baseURL), { waitUntil: 'load' });
      await settlePage(page);

      const candidates = await page.evaluate(
        ({ sel, ignoreSels, ignoreReSrc, ignoreReFlags }) => {
          const ignoreRe = new RegExp(ignoreReSrc, ignoreReFlags);
          const found: { id: string; tag: string; isDisclosure: boolean }[] = [];
          const seen = new Set<Element>();
          let seq = 0;
          for (const el of document.querySelectorAll(sel)) {
            if (seen.has(el)) continue;
            seen.add(el);
            if (ignoreSels.some((ig) => el.matches(ig))) continue;
            if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0 || style.display === 'none' || style.visibility === 'hidden') continue;
            const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim();
            if (label && ignoreRe.test(label)) continue;
            const id = `v-crawl-${seq++}`;
            el.setAttribute('data-verify-crawl-id', id);
            const isDisclosure = el.tagName === 'SUMMARY' || el.hasAttribute('aria-expanded');
            found.push({ id, tag: el.tagName, isDisclosure });
          }
          return found;
        },
        {
          sel: selector,
          ignoreSels: ignoreSelectors,
          ignoreReSrc: ignoreNames.source,
          ignoreReFlags: ignoreNames.flags,
        },
      );

      // Each launcher runs a click, a layout check and an axe pass (~1-3s on a loaded machine),
      // so the budget scales with the work instead of one fixed 30s for the whole crawl.
      const toVisit = candidates.slice(0, maxPerRoute);
      test.info().setTimeout(test.info().timeout + toVisit.length * 8_000);

      for (const item of toVisit) {
        const loc = page.locator(`[data-verify-crawl-id="${item.id}"]`);
        if ((await loc.count()) === 0 || !(await loc.first().isVisible())) continue;

        const visibleDialogs = page.locator('[role="dialog"]:visible, dialog[open]:visible');
        const hadDialog = (await visibleDialogs.count()) > 0;
        await loc.first().click({ timeout: 10_000 }); // A slow computer needs more than a moment. One that is covered still fails.
        // Chat and other parts load on first use, so give their window a moment before deciding there is none.
        const opensHere = item.isDisclosure || (await loc.first().getAttribute('aria-current').catch(() => null)) !== null;
        if (!hadDialog && !opensHere) await visibleDialogs.first().waitFor({ state: 'visible', timeout: 1500 }).catch(() => undefined);
        await page.evaluate(() => document.fonts.ready);

        await expectHealthyLayout(page);
        const hasDialog = (await visibleDialogs.count()) > 0;
        await expectA11yClean(page, { baseline: hasDialog ? baseline.modal : baseline.initial });

        if (!hadDialog && hasDialog) {
          await page.keyboard.press('Escape');
          if ((await visibleDialogs.count()) > 0) {
            const closeBtn = page.locator('[role="dialog"]:visible button[aria-label*="close" i], dialog[open]:visible button[aria-label*="close" i]').first();
            if ((await closeBtn.count()) > 0 && (await closeBtn.isVisible())) {
              await closeBtn.click();
            } else {
              await page.goto(routeUrl(route, baseURL), { waitUntil: 'load' });
              await settlePage(page);
            }
          }
        } else if (item.isDisclosure && (await loc.count()) > 0 && (await loc.first().isVisible())) {
          const expanded = await loc.first().evaluate((el) => {
            if (el.tagName === 'SUMMARY') return (el.parentElement as HTMLDetailsElement | null)?.open ?? false;
            return el.getAttribute('aria-expanded') === 'true';
          });
          if (expanded) {
            await loc.first().click({ timeout: 10_000 });
          }
        }
      }
    }
  });

  test('keyboard tab-walk (no traps, visible focus, Escape restores focus)', async ({ page, baseURL }) => {
    const firstRoute = config.routes?.[0] ?? '/';
    await page.goto(routeUrl(firstRoute, baseURL), { waitUntil: 'load' });
    await settlePage(page);

    const focusableCount = await page.evaluate(() => {
      const sel = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
      return Array.from(document.querySelectorAll(sel)).filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
      }).length;
    });

    if (focusableCount > 0) {
      const steps = Math.min(focusableCount + 2, process.env.VERIFY_FULL === '1' ? 30 : 15);
      const history: string[] = [];
      const needsBlurCompare: { idx: number; label: string; focusedStyle: string }[] = [];

      for (let i = 0; i < steps; i += 1) {
        await page.keyboard.press('Tab');
        const info = await page.evaluate((stepIdx) => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body || el === document.documentElement) {
            return { isBody: true, sig: 'BODY', visible: true, hasRing: true, label: 'body', styleKey: '' };
          }
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          const p = el.parentElement ? getComputedStyle(el.parentElement) : null;
          const visible = r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
          const hasOutline = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (p ? p.outlineStyle !== 'none' && parseFloat(p.outlineWidth) > 0 : false);
          const hasShadow = s.boxShadow !== 'none' || (p ? p.boxShadow !== 'none' : false);
          const focusVisible = el.matches(':focus-visible');
          const sig = `${el.tagName}#${el.id}.${el.className}:${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}`;
          const styleKey = JSON.stringify({
            b: s.borderColor,
            bg: s.backgroundColor,
            c: s.color,
            td: s.textDecorationLine,
            tf: s.transform,
            pb: p?.borderColor ?? '',
            pbg: p?.backgroundColor ?? '',
          });
          if (focusVisible && !hasOutline && !hasShadow) {
            el.setAttribute('data-verify-focus-check', String(stepIdx));
          }
          return {
            isBody: false,
            sig,
            visible,
            hasRing: !focusVisible || hasOutline || hasShadow,
            label: sig,
            styleKey,
          };
        }, i);

        expect(info.visible, `Focused element is hidden/zero-sized: ${info.label}`).toBe(true);
        if (!info.isBody && !info.hasRing) {
          needsBlurCompare.push({ idx: i, label: info.label, focusedStyle: info.styleKey });
        }
        history.push(info.sig);
        if (focusableCount >= 2 && history.length >= 3) {
          const last3 = history.slice(-3);
          expect(
            last3[0] !== 'BODY' && last3[0] === last3[1] && last3[1] === last3[2],
            `Keyboard trap detected on ${last3[0]}`,
          ).toBe(false);
        }
      }

      if (needsBlurCompare.length > 0) {
        const missingIndicator = await page.evaluate((checks) => {
          (document.activeElement as HTMLElement | null)?.blur();
          const bad: string[] = [];
          for (const c of checks) {
            const el = document.querySelector(`[data-verify-focus-check="${c.idx}"]`) as HTMLElement | null;
            if (!el) continue;
            const s = getComputedStyle(el);
            const p = el.parentElement ? getComputedStyle(el.parentElement) : null;
            const unfocused = JSON.stringify({
              b: s.borderColor,
              bg: s.backgroundColor,
              c: s.color,
              td: s.textDecorationLine,
              tf: s.transform,
              pb: p?.borderColor ?? '',
              pbg: p?.backgroundColor ?? '',
            });
            if (unfocused === c.focusedStyle) bad.push(c.label);
          }
          return bad;
        }, needsBlurCompare);
        expect(missingIndicator, `Missing visible :focus-visible indicator on: ${missingIndicator.join(', ')}`).toEqual([]);
      }
    }

    if (config.crawl?.escapeFocusRestore !== false) {
      const dialogSel = config.crawl?.dialogLauncherSelector ?? '[aria-haspopup="dialog"], [aria-haspopup="true"], [role="tab"]';
      const launchers = page.locator(dialogSel);
      const count = Math.min(await launchers.count(), 5);
      for (let i = 0; i < count; i += 1) {
        const launcher = launchers.nth(i);
        if (!(await launcher.isVisible())) continue;
        await launcher.focus();
        await launcher.press('Enter');
        const dialog = page.locator('[role="dialog"]:visible, dialog[open]:visible').first();
        if ((await dialog.count()) > 0) {
          const innerFocus = dialog.locator('button:not([disabled]), a[href], input:not([disabled])').first();
          if ((await innerFocus.count()) > 0 && (await innerFocus.isVisible())) {
            await innerFocus.focus();
          }
          await page.keyboard.press('Escape');
          await expect(page.locator('[role="dialog"]:visible, dialog[open]:visible')).toHaveCount(0);
          await expect(launcher, 'Escape closed dialog without restoring focus to launcher').toBeFocused();
          break;
        }
      }
    }
  });

  test('XSS canary in visible text inputs', async ({ page, baseURL }) => {
    const routes = config.routes?.length ? config.routes : ['/'];
    const canary = '<img src=x data-verify-xss=1 onerror="window.__verifyXss=1">';
    const inputSelector =
      'input:not([type]):not([disabled]):not([readonly]), input[type="text"]:not([disabled]):not([readonly]), input[type="search"]:not([disabled]):not([readonly]), input[type="email"]:not([disabled]):not([readonly]), input[type="url"]:not([disabled]):not([readonly]), input[type="tel"]:not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly])';

    for (const route of routes) {
      await page.goto(routeUrl(route, baseURL), { waitUntil: 'domcontentloaded' });
      await settlePage(page);
      const inputs = page.locator(inputSelector);
      const count = await inputs.count();
      for (let i = 0; i < count; i += 1) {
        const input = inputs.nth(i);
        if (!(await input.isVisible())) continue;
        await input.fill(canary);
        await input.blur();
      }
      const xssState = await page.evaluate(() => ({
        executed: (window as unknown as { __verifyXss?: unknown }).__verifyXss !== undefined,
        injectedNodes: document.querySelectorAll('img[data-verify-xss="1"]').length,
      }));
      expect(xssState.executed, 'XSS canary script executed').toBe(false);
      expect(xssState.injectedNodes, 'XSS canary rendered unescaped HTML element').toBe(0);
    }
  });

  test('reduced-motion media renders cleanly', async ({ page, baseURL }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const firstRoute = config.routes?.[0] ?? '/';
    await page.goto(routeUrl(firstRoute, baseURL), { waitUntil: 'load' });
    await settlePage(page);
    const reducedMatches = await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    expect(reducedMatches).toBe(true);
    await expectHealthyLayout(page);
  });

  test('offline reload works when service worker is active', async ({ page, context, baseURL }, testInfo) => {
    const mode = config.offlineCheck ?? 'auto';
    test.skip(mode === 'off' || config.target.kind === 'file', 'offline check disabled or file target');
    test.skip(
      mode !== 'always' && (process.env.VERIFY_FULL !== '1' || testInfo.project.name !== 'desktop-chromium'),
      'offline reload runs in --full desktop mode',
    );

    const firstRoute = config.routes?.[0] ?? '/';
    await page.goto(routeUrl(firstRoute, baseURL), { waitUntil: 'load' });
    await settlePage(page);

    // The app registers its worker a moment after it opens, so wait for it: looking straight away finds none.
    const ready = await page.evaluate(() => Promise.race([
      'serviceWorker' in navigator ? navigator.serviceWorker.ready.then(() => true) : false,
      new Promise<boolean>((done) => setTimeout(() => done(false), 15_000)),
    ]));
    // Only the built app has one. A dev server, which --dev tests, does not.
    const dev = await page.locator('script[src="/@vite/client"]').count();
    test.skip(!ready && dev > 0, 'a dev server has no service worker');
    expect(ready, 'the service worker is ready within 15 seconds').toBe(true);
    const titleBefore = await page.title();
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(titleBefore);
    await settlePage(page);
  });
});
