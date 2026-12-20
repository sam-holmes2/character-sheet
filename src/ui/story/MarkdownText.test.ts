import { describe, expect, it } from 'vitest';
import { parseBlocks } from './MarkdownText';

describe('parseBlocks', () => {
  it('splits headings, quotes, lists and paragraphs', () => {
    expect(parseBlocks('# Title\n## Sub\n> a\n> b\n- x\n- y\n1. one\n\nplain\nmore')).toEqual([
      { kind: 'heading', level: 1, text: 'Title' },
      { kind: 'heading', level: 2, text: 'Sub' },
      { kind: 'quote', lines: ['a', 'b'] },
      { kind: 'list', ordered: false, items: ['x', 'y'] },
      { kind: 'list', ordered: true, items: ['one'] },
      { kind: 'para', lines: ['plain', 'more'] },
    ]);
  });
  it('keeps raw HTML as text', () => {
    expect(parseBlocks('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'para', lines: ['<img src=x onerror=alert(1)>'] }]);
  });
});
