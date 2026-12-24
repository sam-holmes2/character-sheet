import { expect, it } from 'vitest';
import { assertHealthAdviceFresh } from './health-advice';

it('refuses a release when any page of medical advice has not been checked lately', () => {
  const at = (day: string) => Date.parse(`${day}T12:00:00Z`);
  const pages = (...days: string[]) => days.map((checked, i) => ({ page: `https://www.nhs.uk/${i}/`, checked }));
  expect(() => assertHealthAdviceFresh(at('2027-01-10'), pages('2026-12-23', '2027-01-02'))).not.toThrow();
  expect(() => assertHealthAdviceFresh(at('2027-02-10'), pages('2027-02-01', '2026-12-23'))).toThrow(/nhs\.uk\/1/);
  expect(() => assertHealthAdviceFresh(at('2027-01-10'), pages('soon'))).toThrow();
  expect(() => assertHealthAdviceFresh(at('2026-12-01'), pages('2026-12-23'))).toThrow();
});
