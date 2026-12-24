import postcss from 'postcss';
import { expect, it } from 'vitest';
import { textFloor, withFloor } from './textFloor';

const FLOOR = 'max(var(--cs-text-min, 0px), ';

it('gives every text size the shared smallest size, once', () => {
  expect(withFloor('.78rem')).toBe(`${FLOOR}.78rem)`);
  expect(withFloor('clamp(1rem, 4.3vw, 1.12rem)')).toBe(`${FLOOR}clamp(1rem, 4.3vw, 1.12rem))`);
  expect(withFloor('700 0.8rem/1.2 var(--cs-font-display, serif)')).toBe(`700 ${FLOOR}0.8rem)/1.2 var(--cs-font-display, serif)`);
  for (const kept of ['inherit', '0', '0px', '100%', withFloor('1rem')]) expect(withFloor(kept)).toBe(kept);
});

it('changes text sizes only, and keeps !important', () => {
  const css = 'a{font-size:.7rem!important;width:.7rem}@font-face{font:1rem x}';
  expect(postcss([textFloor()]).process(css, { from: undefined }).css).toBe(`a{font-size:${FLOOR}.7rem)!important;width:.7rem}@font-face{font:1rem x}`);
});
