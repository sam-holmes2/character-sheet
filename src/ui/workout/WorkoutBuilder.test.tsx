import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { buildSparing } from '../../domain/exerciseLibrary';
import { WorkoutEditor } from './WorkoutBuilder';

const nothing = () => undefined;

it('names each exercise button for what it does, and says the same words aloud', () => {
  const workout = { id: 'w', updatedAt: '', equipment: ['dumbbells' as const], ...buildSparing(['dumbbells'], [])! };
  const html = render(<WorkoutEditor sore={[]} workout={workout} plan={undefined} isNew onChange={nothing} onSave={nothing} onRemove={nothing} onBack={nothing} />);
  const buttons = [...html.matchAll(/<button[^>]*aria-label="([^"]*)"[^>]*>([^<]*)<\/button>/g)].map(([, spoken, seen]) => ({ spoken: spoken!, seen: seen! })).filter((b) => b.seen !== '✕');
  expect(new Set(buttons.map((b) => b.seen))).toEqual(new Set(['Swap exercise', 'Edit details']));
  for (const { spoken, seen } of buttons) expect(spoken.startsWith(`${seen}: `), spoken).toBe(true);
});
