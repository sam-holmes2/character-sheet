import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedbackDraft, sendFeedback, writeFeedback } from './cardFeedback';

function tab() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
    key: (i: number) => [...values.keys()][i] ?? null,
    get length() { return values.size; },
  };
}
const id = 'c_abcd';
const ok = () => Response.json({ ok: true });
afterEach(() => vi.unstubAllGlobals());

describe('question feedback', () => {
  it.each([undefined, 'up', 'down'] as const)('never adds an answer for feedback alone (%s)', async (rating) => {
    const storage = tab();
    const post = vi.fn(async (_url: string, _init: RequestInit) => ok());
    vi.stubGlobal('fetch', post);
    const text = rating ? '' : '  More context please\n  ';
    writeFeedback(id, { text, rating }, storage);
    writeFeedback('c_efgh', { text: 'next' }, storage);
    await sendFeedback(id, undefined, storage);
    const body = JSON.parse(String(post.mock.calls[0][1].body));
    expect(body).toEqual({ action: 'feedback', id, text, ...(rating && { rating }), submissionId: expect.any(String) });
    expect(feedbackDraft(id, storage).text).toBe('');
    expect(feedbackDraft('c_efgh', storage).text).toBe('next');
  });

  it('reuses the exact submission on lost acknowledgement and keeps the answer separate', async () => {
    const storage = tab();
    const post = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', post);
    const answer = { option: 'Other', note: 'my answer' };
    writeFeedback(id, { text: 'my critique' }, storage);
    await expect(sendFeedback(id, answer, storage)).rejects.toThrow();
    expect(feedbackDraft(id, storage)).toEqual({ text: 'my critique' });
    await sendFeedback(id, answer, storage);
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(JSON.parse(post.mock.calls[1][1].body)).toMatchObject({ answer, text: 'my critique' });
    expect(storage.length).toBe(0);
  });

  it('retains refused drafts, gives edits new IDs and never clears later text', async () => {
    const storage = tab();
    const post = vi.fn().mockResolvedValueOnce(Response.json({ ok: false })).mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', post);
    writeFeedback(id, { text: 'original' }, storage);
    await expect(sendFeedback(id, undefined, storage)).rejects.toThrow();
    expect(feedbackDraft(id, storage).text).toBe('original');
    writeFeedback(id, { text: 'changed' }, storage);
    const sent = sendFeedback(id, undefined, storage);
    writeFeedback(id, { text: 'later' }, storage);
    await sent;
    expect(JSON.parse(post.mock.calls[0][1].body).submissionId)
      .not.toBe(JSON.parse(post.mock.calls[1][1].body).submissionId);
    expect(feedbackDraft(id, storage).text).toBe('later');
  });

  it('retains a refused draft and only retries against its original version', async () => {
    const storage = tab();
    const post = vi.fn().mockResolvedValueOnce(Response.json({ ok: false }, { status: 409 })).mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', post);
    const draft = { text: 'Explain this', questionVersion: 'a'.repeat(64) };
    writeFeedback(id, draft, storage);
    await expect(sendFeedback(id, undefined, storage, draft.questionVersion)).rejects.toThrow();
    await expect(sendFeedback(id, undefined, storage, 'b'.repeat(64))).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(1);
    expect(feedbackDraft(id, storage)).toEqual(draft);
    await sendFeedback(id, undefined, storage, draft.questionVersion);
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(storage.length).toBe(0);
  });

  it('rejects an empty draft before sending', async () => {
    const post = vi.fn();
    vi.stubGlobal('fetch', post);
    await expect(sendFeedback(id, undefined, tab())).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
  });
});
