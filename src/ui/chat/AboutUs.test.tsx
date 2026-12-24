import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { NEW_COMPANION } from '../../domain/companion';
import { withCoachNote } from '../../domain/personality';
import { AboutUs } from './AboutUs';

it('shows the coaching note under what I know about you, ready to change', () => {
  const html = renderToStaticMarkup(<AboutUs companion={withCoachNote(NEW_COMPANION, 'Be blunt', '2026-12-23T10:00:00.000Z')} onChange={() => undefined} />);
  expect(html.split('What I know about you')[1]).toMatch(/How to coach you[^]*<textarea[^>]*>Be blunt<\/textarea>[^]*Keep this note private/);
});
