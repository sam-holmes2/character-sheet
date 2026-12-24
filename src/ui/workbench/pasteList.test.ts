import { expect, it } from 'vitest';
import { parsePastedOutlineLines } from './InboxBar';

/** A list pasted into the Inbox from a notes app comes in as plain words, without its tick boxes or dashes. */
const words = (pasted: string) => parsePastedOutlineLines(pasted)?.map((line) => line.text);

it.each([
  ['Markdown', '- [ ] Buy milk\n- [ ] Ring gp'],
  ['Markdown with stars', '* [ ] Buy milk\n* [ ] Ring gp'],
  ['boxes with no dash', '[ ] Buy milk\n[ ] Ring gp'],
  ['empty brackets', '- [] Buy milk\n- [] Ring gp'],
  ['box characters', '☐ Buy milk\n☐ Ring gp'],
  ['long dashes', '– Buy milk\n— Ring gp'],
  ['numbered boxes', '1. [ ] Buy milk\n2. [ ] Ring gp'],
])('%s', (_, pasted) => {
  expect(words(pasted)).toEqual(['Buy milk', 'Ring gp']);
});

it('keeps things under the line they belong to', () => {
  expect(parsePastedOutlineLines('- [ ] Shop\n  - [ ] Milk\n  - [ ] Eggs')).toEqual([
    { text: 'Shop', depth: 0 }, { text: 'Milk', depth: 1 }, { text: 'Eggs', depth: 1 },
  ]);
});

it('drops a box with nothing next to it', () => {
  expect(words('- [ ] Buy milk\n- [ ] \n- [ ] Ring gp')).toEqual(['Buy milk', 'Ring gp']);
});

it.each([
  ['ticked lines, so nothing finished comes back as new', '- [x] Post parcel\n- [X] Bins'],
  ['a link', '[Gym](https://example.com)\nRing gp'],
  ['brackets inside a line', 'Read [draft] notes\nRing gp'],
  ['a dash inside a line', 'Mum – ring her\nRing gp'],
  ['minus numbers', '-5 degrees tonight\nRing gp'],
])('leaves alone %s', (_, pasted) => {
  expect(words(pasted)).toEqual(pasted.split('\n').map((line) => line.replace(/^- (?=\[)/, '')));
});

it('leaves one pasted line to the browser', () => {
  expect(parsePastedOutlineLines('[ ] Buy milk')).toBeNull();
});
