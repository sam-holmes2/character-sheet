import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

const local = {
  platform: String(process.platform),
  arch: String(process.arch),
  executable(path: string) {
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch { return false; }
  },
  entries(path: string): string[] {
    try { return readdirSync(path); } catch { return []; }
  },
};

/** Resolve an executable only. Playwright's non-persistent launch owns the temporary profile. */
export function browserPath(override: string | undefined, managed: string, host = local): string {
  if (override) {
    if (host.executable(override)) return override;
    throw new Error('Browser override is missing or not executable. Check VERIFY_CHROMIUM or CS_CHROMIUM.');
  }
  if (managed && host.executable(managed)) return managed;

  // Derive the registry from Playwright, including PLAYWRIGHT_BROWSERS_PATH and local installations.
  const parts = managed.split(sep);
  const index = parts.findLastIndex(part => /^chromium-\d+$/.test(part));
  if (index >= 0) {
    const cache = dirname(parts.slice(0, index + 1).join(sep));
    const shells = host.entries(cache).filter(name => /^chromium_headless_shell-\d+$/.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    const folders = host.platform === 'darwin' ? ['chrome-headless-shell-mac-' + host.arch]
      : host.platform === 'win32' ? ['chrome-headless-shell-win64']
      : ['chrome-headless-shell-linux64', 'chrome-headless-shell-linux'];
    for (const shell of shells) {
      for (const folder of folders) {
        const path = join(cache, shell, folder, host.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
        if (host.executable(path)) return path;
      }
    }
  }
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (host.platform === 'darwin' && host.executable(chrome)) return chrome;
  throw new Error('No executable Chromium found. Check the Playwright installation or set VERIFY_CHROMIUM or CS_CHROMIUM.');
}
