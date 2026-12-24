import type { Page } from '@playwright/test';

/**
 * Private add-on features are off on Steve (CS-542), so tests of those features need somebody's own sheet.
 * Serves the same fictional data under another name.
 */
export async function asOwnSheet(page: Pick<Page, 'route'>): Promise<void> {
  await page.route(/\/(steve\.json|index-[\w-]+\.js)(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/(\\?["']?name\\?["']?\s*:\s*\\?["'`])Steve(\\?["'`]\s*,\s*\\?["']?title)/, '$1Robin$2');
    await route.fulfill({ response: res, body });
  });
}
