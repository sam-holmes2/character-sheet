import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { QuestTick } from './QuestTick';

const glyph = (html: string) => html.match(/cs-outcome-glyph" aria-hidden="true">([^<]*)</)?.[1];
const tick = (outcome?: 'on_time' | 'late' | 'missed') =>
  render(<QuestTick title="Call a friend" outcome={outcome} onTick={() => {}} onChoose={() => {}} />);

it('CS-558: a Quest not done shows an empty circle and keeps its name', () => {
  const html = tick();
  expect(glyph(html)).toBe('');
  expect(html).toContain('aria-label="Tick Call a friend"');
  expect(html).not.toContain('o-on_time');
});

it('CS-552: a late Quest still shows a tick, with late said in words', () => {
  const html = tick('late');
  expect(glyph(html)).toBe('✓');
  expect(html).toContain('>late<');
  expect(html).toContain('aria-label="Untick Call a friend, done late"');
  expect(glyph(tick('on_time'))).toBe('✓');
  expect(tick('on_time')).not.toContain('>late<');
});

it("Didn't do keeps its cross", () => {
  expect(glyph(tick('missed'))).toBe('✕');
});
