import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Quest } from '../../domain/types';
import { dayGone, fromDay, getDueCountdown } from './QuestBoard';

const at = (time: string) => new Date(`2026-12-23T${time}:00`);

it('a Quest past its time is said calmly, and only one still to come is urgent', () => {
  expect(getDueCountdown('08:00', at('10:30'), true)).toEqual({ label: 'from earlier', urgent: false, overdue: true });
  expect(getDueCountdown('10:50', at('10:30'), true)).toEqual({ label: 'in 20m', urgent: true });
  expect(getDueCountdown('08:00', at('10:30'), false)).toBeNull();
});

it('a one-off whose day has gone says which day; one that repeats goes by its next time', () => {
  const oneOff = { kind: 'side', dueDate: '2026-12-18' } as const;
  expect(dayGone(oneOff, '2026-12-23')).toBe(true);
  expect(dayGone(oneOff, '2026-12-18')).toBe(false);
  expect(fromDay('2026-12-18')).toEqual({ label: 'from 18 Dec', urgent: false, overdue: true });
  // Making a dated one-off repeat leaves its old day behind.
  expect(dayGone({ ...oneOff, recurrence: { freq: 'daily' }, nextDue: '2026-12-23' } as Quest, '2026-12-23')).toBe(false);
});

it('a time just after midnight counts down the evening before', () => {
  expect(getDueCountdown('00:30', at('23:10'), true, '2026-12-24')).toEqual({ label: 'in 1h 20m', urgent: false });
  expect(getDueCountdown('00:30', at('00:40'), true, '2026-12-23')?.label).toBe('from earlier');
});

it('no style singles out a late Quest', () => {
  const css = readdirSync('src/ui', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'));
  expect(css.filter((f) => readFileSync(`src/ui/${f}`, 'utf8').includes('.is-overdue'))).toEqual([]);
});
