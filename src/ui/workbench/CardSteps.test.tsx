import { renderToStaticMarkup as render } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CardStep } from '../../domain/cardBridge';
import { CardSteps } from './CardSteps';

/**
 * CS-499. Reads the numbered steps the card screen shows, and presses their real Copy buttons.
 * The builder must not edit this file.
 */
type Press = { 'aria-label'?: string; onClick?: () => void };
const seen = vi.hoisted(() => ({ buttons: [] as Press[], copied: [] as string[] }));
const note = vi.hoisted(() => (make: (...args: unknown[]) => unknown) => (type: unknown, props: Press, ...rest: unknown[]) => {
  if (type === 'button') seen.buttons.push(props);
  return make(type, props, ...rest);
});
vi.mock('react/jsx-dev-runtime', async (real) => { const r = await real<{ jsxDEV: never }>(); return { ...r, jsxDEV: note(r.jsxDEV) }; });
vi.mock('react/jsx-runtime', async (real) => { const r = await real<{ jsx: never; jsxs: never }>(); return { ...r, jsx: note(r.jsx), jsxs: note(r.jsxs) }; });

beforeEach(() => {
  seen.buttons = [];
  seen.copied = [];
  vi.stubGlobal('navigator', { clipboard: { writeText: (text: string) => { seen.copied.push(text); return Promise.resolve(); } } });
});

const show = (...steps: CardStep[]) => render(<CardSteps steps={steps} />);
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
/** Presses every Copy button in the order shown, and says what each one copied. */
const pressAll = () => { for (const b of seen.buttons) b.onClick?.(); return seen.copied; };

const site = 'https://example.org/trips/new?from=card';
const menu = 'Phone > Settings > Notifications';

it('shows a web address as a link, with its own Copy', () => {
  const html = show({ title: 'Open the trip page', where: site, expect: 'An empty trip' });
  expect(links(html)).toEqual([site]);
  expect(html).toContain('>' + site + '<');
  expect(pressAll()).toEqual([site]);
});

it('shows a menu path as plain words, with its own Copy', () => {
  const html = show({ title: 'Turn on reminders', where: menu, expect: 'A blue switch' });
  expect(html).toContain('Phone &gt; Settings &gt; Notifications');
  expect(links(html)).toEqual([]);
  expect(pressAll()).toEqual([menu]);
});

it('copies the place and the command separately, each from the right step', () => {
  show({ title: 'Paste this', where: 'Terminal > New Window', command: 'echo one', expect: 'one' }, { title: 'Then look', where: site, expect: 'An empty trip' });
  expect(new Set(pressAll())).toEqual(new Set(['Terminal > New Window', 'echo one', site]));
  expect(seen.copied).toHaveLength(3);
  const names = seen.buttons.map((b) => b['aria-label']);
  expect(new Set(names).size).toBe(3);
  expect(names).toContain('Copy command for step 1');
});

it.each(['javascript:alert(1)', 'http://example.org/', `https://${'sam'}:${'pw'}@example.org/`, 'file:///tmp/a', 'https://'])('never makes a link of %s, but still shows it', (where) => {
  const html = show({ title: 'Look here', where, expect: 'Nothing opens' });
  expect(links(html)).toEqual([]);
  expect(html).toContain(where);
});

it('adds nothing to a step with no place', () => {
  const html = show({ title: 'Paste this', command: 'echo one', expect: 'one' });
  expect(links(html)).toEqual([]);
  expect(pressAll()).toEqual(['echo one']);
});
