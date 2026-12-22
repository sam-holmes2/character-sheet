import { expect, test, savedSheetJson } from './fixtures';

test('Check-in stays separate from Compass and saves once per day', async ({ page, isMobile }) => {
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/__cards') && request.method() !== 'GET') writes.push(request.method());
  });
  const open = async () => {
    await page.locator(isMobile ? '.csm-bar button[data-tab="checkin"]' : '.cs-dock-btn:has-text("Check-in")').click();
  };
  await page.goto('/');
  await open();
  const form = page.locator(isMobile ? '.csm-checkin-page' : '.cs-modal-checkin');
  const note = form.getByLabel('Check-in note');
  const save = form.getByRole('button', { name: /Save Check-in/ });
  await expect(form.getByRole('slider')).toHaveCount(4);
  await expect(form.getByRole('textbox')).toHaveCount(1);
  await expect(form.getByText(/Compass|Discuss in Chat|Cards/i)).toHaveCount(0);
  await expect(form.getByLabel('Check-in date')).toBeHidden();
  await note.fill('A clear morning');
  await save.click();
  await expect.poll(() => savedSheetJson(page)).toContain('A clear morning');
  await page.reload();
  await open();
  await expect(note).toHaveValue('A clear morning');
  await form.getByRole('button', { name: 'Date & reminder' }).click();
  const date = form.getByLabel('Check-in date');
  const today = await date.inputValue();
  const previous = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  await date.fill(previous);
  await expect(note).not.toHaveValue('A clear morning');
  await note.fill('A quiet evening');
  await save.click();
  await expect.poll(() => savedSheetJson(page)).toContain('A quiet evening');
  await open();
  await expect(note).toHaveValue('A clear morning');
  await note.fill('A clear morning outside');
  await save.click();
  await expect.poll(() => savedSheetJson(page)).toContain('A clear morning outside');
  const sheet = JSON.parse(await savedSheetJson(page));
  expect(sheet.checkInHistory.find((r: {date: string}) => r.date === previous)?.note).toBe('A quiet evening');
  expect(sheet.xpLog.filter((r: {date: string, sourceType: string}) => r.date === today && r.sourceType === 'checkin')).toHaveLength(1);
  expect(writes).toEqual([]);
});
