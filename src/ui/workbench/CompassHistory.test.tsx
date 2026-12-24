import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CompassHistory, ReceiptView, whatCame, type CompassReceipt } from './CompassHistory';

const sample: CompassReceipt = {
  id: 'example', title: 'Pick a colour?', response: 'pending', relayed: false,
  answer: { option: 'Blue', note: 'Sky' }, notes: [{ note: 'Actually green' }], feedback: [],
  outcomes: [{ previous: true, reported: ['Saved blue'], followups: [] }],
  dreaming: 'pending', tickets: [{ id: 'D-1', stage: 'waiting' }], handoffs: [],
  plannedEdits: [], batches: [{ id: 'paint', status: 'in-queue', operations: 1 }], ownerReferences: [],
};

it('separates past actions, active holds, review and partial matches', () => {
  const compare = vi.fn(() => [{ matches: 1, different: 1, missing: 1, ambiguous: 0, unsupported: 0 }]);
  const html = render(<ReceiptView item={sample} compare={compare} />);
  for (const text of ['Actually green', 'Before your update', 'Saved blue', 'Waiting for action',
    'D-1 · waiting', 'Awaiting review', '1 of 3 targets match', 'confirm delivery']) expect(html).toContain(text);
  expect(compare).toHaveBeenCalledWith('paint');
});

it('says when an answer has only made a plan, and stops once it is built', () => {
  const view = (planned?: string[]) => render(<ReceiptView item={{ ...sample, response: 'recorded', planned }} compare={() => null} />);
  expect(view(['D-1', 'D-2'])).toContain('Planned, not built yet</strong><br/>D-1 · D-2');
  for (const done of [[], undefined]) expect(view(done)).not.toContain('Planned');
});

it('sums up the latest answer in one line, and never credits it with what an older answer did', () => {
  const did = (reported: string[], previous = false, reason?: string) => ({ previous, reported, reason, followups: [] });
  expect(whatCame({ ...sample, outcomes: [did(['Old plan'], true)] })).toBeNull();
  expect(whatCame({ ...sample, outcomes: [did(['First try']), did(['Painted it blue', 'Told the painter'])] })).toBe('Painted it blue (and 1 more)');
  expect(whatCame({ ...sample, outcomes: [did([], false, 'Already blue')] })).toBe('Already blue');
});

it('keeps feedback independent of an answer and escapes free text', () => {
  const html = render(<ReceiptView item={{ ...sample, answer: {}, notes: [], outcomes: [], tickets: [],
    response: 'feedback', dreaming: 'reviewed', feedback: [{ rating: 'down', text: '<i>repeat</i>' }],
    batches: [] }} compare={() => null} />);
  expect(html).toContain('Feedback only');
  expect(html).toContain('Original wording unavailable');
  expect(html).toContain('Thumbs down');
  expect(html).toContain('&lt;i&gt;repeat');
  expect(html).toContain('Reviewed');
  expect(html).not.toContain('Answer');
});

it('leaves missing or conflicting evidence unknown', () => {
  const compare = vi.fn(() => null);
  const html = render(<ReceiptView item={{ ...sample, batches: [{ ...sample.batches[0], status: 'ambiguous' }] }}
    compare={compare} />);
  expect(compare).not.toHaveBeenCalled();
  expect(html).toContain('agreement unknown');
  expect(render(<ReceiptView item={sample} compare={compare} />)).toContain('agreement unknown');
});

it('renders nothing when private access is absent', () => {
  expect(render(<CompassHistory access={null} />)).toBe('');
});

it('keeps each rating with its own wording and recommendation after revisions', () => {
  const html = render(<ReceiptView item={{ ...sample, feedback: [
    { rating: 'down', question: { title: 'First draft?', context: '<img>', recommendation: 1,
      options: [{ label: 'Blue', effect: 'Paint the room' }, { label: 'Green', why: 'Calmer' }] } },
    { rating: 'up', question: { title: 'Second draft?', recommendation: 0,
      options: [{ label: 'Blue', effect: 'Paint one wall' }] } },
  ] }} compare={() => null} />);
  const [, first, second] = html.split('Question feedback');
  expect(first).toContain('Thumbs down');
  expect(first).toContain('First draft?');
  expect(first).toContain('&lt;img&gt;');
  expect(first).toContain('Green</strong> (recommended)');
  expect(first).toContain('Calmer');
  expect(first).toContain('Paint the room');
  expect(second).toContain('Thumbs up');
  expect(second).toContain('Second draft?');
  expect(second).toContain('Blue</strong> (recommended)');
  expect(second).toContain('Paint one wall');
  expect(second).not.toContain('Paint the room');
});

it('shows a mentioned ticket beside its original report without claiming delivery', () => {
  const html = render(<ReceiptView item={{ ...sample, tickets: [], batches: [], outcomes: [
    { ...sample.outcomes[0], mentions: [{ id: 'D-2', stage: 'checked' }] },
    { previous: false, reported: ['New wording'], followups: [] },
  ] }} compare={() => null} />);
  const [before, after] = html.split('Reported outcome');
  expect(before).toContain('Before your update');
  expect(before).toContain('Mentioned in this report · current status only');
  expect(before).toContain('D-2 · checked');
  expect(before).not.toContain('Ticket D-2');
  expect(after).not.toContain('D-2');
  expect(after).toContain('New wording');
});

it('uses separate named dialogs for original wording and references', () => {
  const html = render(<ReceiptView item={{ ...sample, ownerReferences: ['Route guide'],
    feedback: [{ question: { title: 'Which path?', options: [] } }] }} compare={() => null} />);
  expect(html).not.toContain('<details');
  expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(3);
  expect(html.match(/<dialog /g)).toHaveLength(3);
  expect(html).toContain('aria-label="Details"');
  expect(html).toContain('aria-label="At the time · Which path?"');
  expect(html).toContain('aria-label="References"');
  expect(html).toContain('Route guide');
});
