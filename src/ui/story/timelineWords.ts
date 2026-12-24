/** Days on the timeline are midnight in Greenwich, so they are read there too. */
export function hoverDateLabel(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "3 years 2 months ago", "5 days ago", "in 4 months" (cs-legacy style). */
export function agoLabel(ms: number, nowMs: number): string {
  const future = ms > nowMs;
  const a = new Date(Math.min(ms, nowMs));
  const b = new Date(Math.max(ms, nowMs));
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  const years = Math.floor(months / 12);
  months %= 12;
  const days = Math.round((b.getTime() - a.getTime()) / 86_400_000);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const body =
    years > 0
      ? `${plural(years, 'year')}${months ? ` ${plural(months, 'month')}` : ''}`
      : months > 0
        ? plural(months, 'month')
        : days === 0
          ? 'today'
          : plural(days, 'day');
  if (body === 'today') return 'today';
  return future ? `in ${body}` : `${body} ago`;
}
