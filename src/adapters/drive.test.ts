import { afterEach, describe, expect, it, vi } from 'vitest';
import { DriveSignedOutError, GoogleDriveSignIn, isDriveAuthError, loadGisScript } from './drive';

class MemorySessionStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('GoogleDriveSignIn', () => {
  it('restores an unexpired web token from sessionStorage on reload and clears it on rejectToken', async () => {
    const storage = new MemorySessionStorage();
    storage.setItem(
      'cs-drive-web-token',
      JSON.stringify({ token: 'tok-fresh', expiresAt: Date.now() + 60_000 }),
    );
    const signIn = new GoogleDriveSignIn(storage);
    expect(signIn.signedIn).toBe(true);
    expect(signIn.getToken()).toBe('tok-fresh');
    await expect(signIn.resume()).resolves.toBe(true);

    await signIn.rejectToken();
    expect(signIn.signedIn).toBe(false);
    expect(() => signIn.getToken()).toThrow(DriveSignedOutError);
    expect(storage.getItem('cs-drive-web-token')).toBeNull();
    await expect(signIn.resume()).resolves.toBe(false);
  });

  it('drops an expired or nearly-expired token from sessionStorage', async () => {
    const storage = new MemorySessionStorage();
    storage.setItem(
      'cs-drive-web-token',
      JSON.stringify({ token: 'tok-stale', expiresAt: Date.now() + 5_000 }),
    );
    const signIn = new GoogleDriveSignIn(storage);
    expect(signIn.signedIn).toBe(false);
    expect(storage.getItem('cs-drive-web-token')).toBeNull();
    await expect(signIn.resume()).resolves.toBe(false);
  });

  it('identifies 401 and sign-in-needed auth failures', () => {
    expect(isDriveAuthError(new DriveSignedOutError())).toBe(true);
    expect(isDriveAuthError({ code: 'SIGN_IN_NEEDED' })).toBe(true);
    expect(isDriveAuthError('Google Drive request failed (401): invalid credentials')).toBe(true);
    expect(isDriveAuthError('Network request failed')).toBe(false);
  });
});

describe("Google's sign-in script", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('loads afresh after a try that failed, or never finished', async () => {
    vi.useFakeTimers();
    type Script = { onload?: () => void; onerror?: () => void; remove: () => void };
    const page: Script[] = [];
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {
      querySelector: () => page[0] ?? null,
      createElement: (): Script => { const s: Script = { remove: () => void page.splice(page.indexOf(s), 1) }; return s; },
      head: { appendChild: (s: Script) => page.push(s) },
    });
    const first = expect(loadGisScript()).rejects.toThrow('Could not load');
    page[0].onerror!();
    await first;
    const second = expect(loadGisScript()).rejects.toThrow('Could not load');
    await vi.advanceTimersByTimeAsync(31_000);
    await second;
    expect(page).toHaveLength(0);
    const third = loadGisScript();
    page[0].onload!();
    await expect(third).resolves.toBeUndefined();
  });
});
