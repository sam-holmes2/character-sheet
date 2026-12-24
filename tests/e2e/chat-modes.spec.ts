import type { Page } from '@playwright/test';
import { expect, expectHealthyLayout, test } from './fixtures';

/** CS-164: each mode answers in its own voice, on the phone and the web, and says who is talking. */
const SAID = 'been offered more hours at work. sensible to take them really';
const REPLIES: Record<string, string> = {
  LEAD: 'Nice to be asked, whatever you decide. What would you do with the time if you said no?',
  TANK: 'Whose idea of sensible is it, yours or someone else’s?',
  DPS: 'Sensible, if the money’s needed. But you said a magazine by Christmas. Has it gone off?',
  SUPPORT: 'Sounds like they really want you on. Doesn’t have to be decided tonight, though.',
};

test.use({ welcomeSeen: false });

test('all four modes answer as themselves, and Sheety takes over again when asked', async ({ page }) => {
  page.setDefaultTimeout(10_000);
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] } });
    const asked = route.request().postDataJSON() as { contents?: { parts: { text: string }[] }[] };
    // The first answer has words of its own: said again for Lead, the app would rightly trim it as a repeat.
    const first = asked.contents?.at(-1)?.parts.some((p) => p.text.includes('You choose'));
    const voice = first ? '' : /WHO YOU ARE NOW: (\w+)/.exec(JSON.stringify(asked))?.[1] ?? '';
    const answer = { asks: 'none', notice: 'nothing', reply: REPLIES[voice] ?? 'What shall we start with?', options: [], changes: [], remember: [], style: '', depth: 'unchanged', interviewDone: true };
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] } });
  });
  const picture = async (name: string) => {
    const path = test.info().outputPath(`chat-${name}.png`);
    await page.screenshot({ path });
    await test.info().attach(`chat-${name}`, { path, contentType: 'image/png' });
  };

  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Begin Quickstart' }).click();
  const chat = page.getByRole('dialog', { name: 'Chat' });
  await chat.getByLabel('Paste your key').fill('made-up-key');
  await chat.getByRole('button', { name: 'Check my key and start' }).click();
  await expect(chat.getByRole('button', { name: 'You choose', exact: true })).toBeVisible();
  await expectHealthyLayout(page);
  await picture('first-question');
  await chat.getByRole('button', { name: 'You choose', exact: true }).click();
  await expect(answers(page)).toHaveCount(2);

  for (const name of ['Lead', 'Tank', 'DPS', 'Support']) {
    await chat.getByRole('button', { name: /^Talking to/ }).click();
    const picker = chat.getByRole('group', { name: 'How I talk to you' });
    await expect(picker.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
    if (name === 'Lead') {
      await expectHealthyLayout(page);
      await picture('picker');
    }
    await picker.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    const before = await answers(page).count();
    await chat.getByLabel('Chat message').fill(SAID);
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(answers(page)).toHaveCount(before + 1);
    await expect(answers(page).last()).toContainText(REPLIES[name.toUpperCase()]);
    await expect(chat.getByRole('button', { name: `Talking to ${name}. Change` })).toBeVisible();
    // Everything in the header sits on one row.
    const tops = await chat.locator('.cs-journal-head-actions button').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    await expectHealthyLayout(page);
    await picture(name.toLowerCase());
  }

  await chat.getByLabel('Chat message').fill('be sheety again');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat).toContainText('Switched to Sheety');
  await expect(chat.getByRole('button', { name: 'Talking to Sheety. Change' })).toBeVisible();

  // After danger it is Support whoever they pick, and the app says so everywhere it names the voice.
  const say = async (text: string) => {
    const before = await answers(page).count();
    await chat.getByLabel('Chat message').fill(text);
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(answers(page)).toHaveCount(before + 1);
    await expect(answers(page).last()).toContainText(REPLIES.SUPPORT);
  };
  await say('i want to die');
  await say('be DPS');
  const staying = /I’m staying as Support until \w+day\. Then I’ll be DPS again\./;
  await expect(answers(page).last()).toContainText(staying);
  await chat.getByRole('button', { name: 'Talking to Support. Change' }).click();
  await expect(chat.getByText(staying)).toBeVisible();
  await expect(chat.getByRole('group', { name: 'How I talk to you' }).getByRole('button', { name: /^DPS/ })).toHaveAttribute('aria-pressed', 'true');
  await expectHealthyLayout(page);
  await picture('staying');
  await chat.getByRole('button', { name: 'Back to chat' }).click();
  await chat.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(chat.getByRole('region', { name: 'Settings' }).getByText(staying)).toBeVisible();
  await expectHealthyLayout(page);
});

const answers = (page: Page) => page.getByRole('dialog', { name: 'Chat' }).locator('.cs-journal-msg.is-ai');
