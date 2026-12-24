import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CardSteps } from './CardSteps';

const place = (where: string) => render(<CardSteps steps={[{ title: 'Go', where, expect: 'It opens' }]} />);

it('makes secure links tappable, alone or inside a sentence', () => {
  expect(place('https://example.com/a?b=1')).toContain('href="https://example.com/a?b=1"');
  expect(place('Open https://example.com/keys, then Settings.')).toMatch(/Open <a href="https:\/\/example\.com\/keys"[^>]*>https:\/\/example\.com\/keys<\/a>, then Settings\./);
});

it('leaves everything else as text to read or copy', () => {
  for (const where of ['App > Settings > Keys', 'http://example.com', 'javascript:alert(1)', 'https://you@example.com/x']) expect(place(where)).not.toContain('<a ');
});
