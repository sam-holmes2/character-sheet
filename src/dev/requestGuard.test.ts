import { describe, expect, it } from 'vitest';
import { devRequestAllowed } from './requestGuard';

const ok = { method: 'GET', remote: '127.0.0.1', host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' };

describe('dev endpoint guard', () => {
  it('allows same-origin reads and JSON writes from this machine', () => {
    expect(devRequestAllowed(ok)).toBe(true);
    expect(devRequestAllowed({ ...ok, origin: undefined })).toBe(true);
    expect(devRequestAllowed({ ...ok, method: 'POST', contentType: 'application/json; charset=utf-8' })).toBe(true);
  });

  it('refuses DNS rebinding (foreign Host on a loopback socket)', () => {
    expect(devRequestAllowed({ ...ok, host: 'evil.example:5173' })).toBe(false);
  });

  it('refuses cross-site pages', () => {
    expect(devRequestAllowed({ ...ok, origin: 'https://evil.example' })).toBe(false);
    expect(devRequestAllowed({ ...ok, method: 'POST', origin: 'https://evil.example', contentType: 'application/json' })).toBe(false);
  });

  it('refuses preflight-free writes (text/plain, form posts, no type)', () => {
    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', undefined]) {
      expect(devRequestAllowed({ ...ok, method: 'POST', contentType })).toBe(false);
    }
  });

  it('refuses other machines even with a loopback Host (vite --host)', () => {
    expect(devRequestAllowed({ ...ok, remote: '192.168.1.20' })).toBe(false);
  });
});
