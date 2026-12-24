import { afterEach, describe, expect, it, vi } from 'vitest';
import { donatePage, InboxFull, senderFor } from './feedbackMark';

describe('the donation link', () => {
  it('shows only for a real Ko-fi page, and never in the phone app', () => {
    expect(donatePage('https://ko-fi.com/example', false)).toBe('https://ko-fi.com/example');
    expect(donatePage('https://ko-fi.com/example', true)).toBeNull();
    expect(donatePage('', false)).toBeNull();
    expect(donatePage('https://ko-fi.com.example.org/x', false)).toBeNull();
  });
});

describe('sending feedback', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is off without an address, sends only the note, and says when it failed', async () => {
    expect(senderFor('')).toBeNull();
    const fetch = vi.fn(async () => new Response('', { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    const send = senderFor('https://feedback.example')!;
    await send({ words: 'hi', contact: '', extra: 'my sheet' } as never);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://feedback.example/note');
    expect(JSON.parse(String(init.body))).toEqual({ words: 'hi', contact: '' });
    expect(init.credentials).toBe('omit');
    fetch.mockResolvedValueOnce(new Response('', { status: 500 }));
    await expect(send({ words: 'hi', contact: '' })).rejects.toThrow('Not sent');
    for (const status of [429, 507]) {
      fetch.mockResolvedValueOnce(new Response('', { status }));
      await expect(send({ words: 'hi', contact: '' })).rejects.toBeInstanceOf(InboxFull);
    }
  });
});
