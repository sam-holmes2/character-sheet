import { describe, expect, it, vi } from 'vitest';
import { FakeDriveHttp } from '../dev/fakeDriveHttp';
import { GoogleDriveOpTransport } from './driveOpTransport';
import { NativeDriveSignIn } from './nativeDriveSignIn';

const plugin = (allowed = true) => {
  let n = 0;
  return {
    allowed,
    authorize: vi.fn(async function (this: { allowed: boolean }, { interactive }: { interactive: boolean }) {
      if (!this.allowed && !interactive) throw Object.assign(new Error('Sign in'), { code: 'SIGN_IN_NEEDED' });
      this.allowed = true;
      n += 1;
      return { accessToken: `tok${n}` };
    }),
    clearToken: vi.fn(async () => undefined),
  };
};

describe('NativeDriveSignIn', () => {
  it('asks once, then picks the sign-in back up silently', async () => {
    const p = plugin(false);
    const first = new NativeDriveSignIn(p);
    expect(await first.resume()).toBe(false);
    expect(first.signedIn).toBe(false);
    await expect(first.getToken()).rejects.toThrow('Sign in');
    await first.connect();
    expect(await first.getToken()).toBe('tok1');
    const afterRestart = new NativeDriveSignIn(p);
    expect(await afterRestart.resume()).toBe(true);
    expect(p.authorize).toHaveBeenLastCalledWith({ interactive: false });
  });

  it('refetches an ageing token without a prompt, and signs out when Google withdraws access', async () => {
    const p = plugin();
    let now = 0;
    const s = new NativeDriveSignIn(p, () => now);
    await s.connect();
    now = 6 * 60_000;
    expect(await s.getToken()).toBe('tok2');
    p.allowed = false;
    now = 12 * 60_000;
    await expect(s.getToken()).rejects.toThrow();
    expect(s.signedIn).toBe(false);
  });

  it('stays signed in when the phone starts offline', async () => {
    const p = plugin();
    p.authorize.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'FAILED' }));
    const s = new NativeDriveSignIn(p);
    expect(await s.resume()).toBe(true);
    expect(await s.getToken()).toBe('tok1');
  });

  it('swaps a token Drive refuses and retries once', async () => {
    const p = plugin();
    const http = new FakeDriveHttp();
    const s = new NativeDriveSignIn(p);
    await s.connect();
    const seen: string[] = [];
    const t = new GoogleDriveOpTransport({
      getToken: s.getToken,
      rejectToken: () => s.rejectToken(),
      fetchImpl: async (url, init) => {
        const auth = (init?.headers as Record<string, string>).Authorization;
        seen.push(auth);
        return auth === 'Bearer tok1' ? new Response('', { status: 401 }) : http.fetch(url as string, { ...init, headers: { ...init?.headers, Authorization: 'Bearer tok' } });
      },
    });
    expect(await t.readCheckpoint()).toBeNull();
    expect(seen).toEqual(['Bearer tok1', 'Bearer tok2']);
    expect(p.clearToken).toHaveBeenCalledWith({ token: 'tok1' });
  });
});
