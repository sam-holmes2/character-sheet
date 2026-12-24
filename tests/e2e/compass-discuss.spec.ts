import { test, expect } from '@playwright/test';
import { createServer } from 'vite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test.use({ serviceWorkers: 'block', launchOptions: { executablePath: process.env.CS_CHROMIUM } });
// This file starts its own development server, whose first pages are slow on a busy computer.
test.describe.configure({ timeout: 90_000 });

test('discussion belongs to the visible question and Journal needs a separate click', async ({ page }) => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'discuss-'));
  const requests: { headers: import('node:http').IncomingHttpHeaders; method?: string }[] = [];
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  const server = await createServer({
    configFile: false, envFile: false, cacheDir,
    optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-dev-runtime'] },
    server: { host: '127.0.0.1', port: 58951, hmr: false, watch: null },
    plugins: [{ name: 'discussion-fixture', configureServer(s) {
      s.middlewares.use('/__compass-discuss', async (req, res) => {
        const index = requests.push({ headers: req.headers, method: req.method });
        if (index === 1) await delay;
        const status = ['requested', 'secret-error', 'requested', 'use-journal'][index - 1];
        res.statusCode = index === 4 ? 409 : 202;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ status }));
      });
      s.middlewares.use('/example', (_, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end(`<div id="root"></div><button id="show">Show</button><button id="hide">Hide</button>
          <button id="change">Change</button><output id="journal"></output><script type="module" src="/mount.tsx"></script>`);
      });
    }, resolveId(id) { if (id === '/mount.tsx') return process.cwd() + '/mount.tsx'; },
    load(id) {
      if (id === process.cwd() + '/mount.tsx') return `
        import {createRoot} from 'react-dom/client';
        import {CompassDiscuss} from './src/ui/workbench/CompassDiscuss';
        const root = createRoot(document.querySelector('#root'));
        function display(privateVisible, version = 'a') {
          root.render(<CompassDiscuss id="c_0123456789-1" privateVisible={privateVisible}
            questionVersion={version.repeat(64)} disabled={false}
            onJournal={() => document.querySelector('#journal').textContent = 'opened'} />);
        }
        document.querySelector('#show').onclick = () => display(true);
        document.querySelector('#hide').onclick = () => display(false);
        document.querySelector('#change').onclick = () => display(true, 'b');
        display(false);
      `;
    } }],
  });
  try {
    await server.listen();
    const origin = new URL(server.resolvedUrls!.local[0]).origin;
    await page.goto(origin + '/example');
    const button = page.locator('.cs-card-discuss');
    const status = page.locator('span[role=status]');
    await expect(button).toHaveCount(0);
    await page.click('#show');
    await expect(button).toBeVisible();
    expect(requests).toHaveLength(0);
    await button.evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
    await expect(button).toBeDisabled();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0]).toMatchObject({ method: 'POST', headers: {
      'content-length': '0', 'sec-fetch-site': 'same-origin',
      origin, 'content-type': 'application/json', 'x-cs-id': 'c_0123456789-1',
      'x-cs-discuss': 'private-visible', 'x-cs-question-version': 'a'.repeat(64),
    } });
    await page.click('#change');
    await expect(button).toBeEnabled();
    release();
    await button.click();
    await expect(status).toContainText('Couldn’t confirm');
    expect(requests[1].headers['x-cs-question-version']).toBe('b'.repeat(64));
    await button.click();
    await expect(status).toContainText('Chat requested');
    await page.click('#hide');
    await expect(button).toHaveCount(0);
    await page.click('#show');
    await expect(status).toHaveCount(0);
    await button.click();
    await expect(status).toContainText('Sheet Journal');
    await expect(page.locator('#journal')).toBeEmpty();
    await page.getByText('Open Journal').click();
    await expect(page.locator('#journal')).toHaveText('opened');
    expect(requests).toHaveLength(4);
  } finally {
    release();
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});
