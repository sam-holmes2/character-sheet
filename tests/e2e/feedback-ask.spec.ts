import { expect, test } from './fixtures';
import { card, open, tick } from './feedbackPage';

/** The app as people have it today, with nowhere private to send a note yet. */
test.describe('Asking for feedback, before it can be sent', () => {
  test('invites nobody, and an update is still announced', async ({ page }) => {
    await open(page, { mark: { days: ['2026-06-18', '2026-06-19'], setUpOn: '2026-06-20' } });
    await tick(page);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('feedback-mark'))).toContain('wonMs');
    await expect(card(page)).toBeHidden();
    await expect(page.getByText('Anything confusing?')).toBeHidden();
  });

  test('the form says so first, and asks for nothing it cannot use', async ({ page }) => {
    const sent: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
    await open(page, { mark: { stopped: true } });
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByRole('button', { name: 'Tell the maker what you think' }).click();
    const form = page.getByRole('dialog', { name: 'Alpha feedback' });
    await expect(form.locator('p').first()).toContainText('Sending from here isn’t ready yet');
    await expect(form.locator('input')).toHaveCount(0);
    await expect(form.getByRole('button', { name: 'Send' })).toBeHidden();
    const copy = form.getByRole('button', { name: 'Copy my words' });
    await expect(copy).toBeDisabled();
    await form.getByLabel('Your feedback').fill('I want to kill myself');
    await expect(form.locator('.cs-chat-help')).toBeVisible();
    await form.getByLabel('Your feedback').fill('The Quests screen helps.');
    await expect(form.locator('.cs-chat-help')).toBeHidden();
    await expect(copy).toBeEnabled();
    expect(sent).toEqual([]);
  });
});
