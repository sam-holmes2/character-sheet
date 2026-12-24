/**
 * The chat shows its own help in an emergency, taken from these NHS pages. They change, so a release is refused unless
 * someone has compared each one with src/ui/chat/HealthHelp.tsx and SafeFromHarm.tsx in the last 30 days. To renew: read the page, compare,
 * correct the words if needed, then change its date here.
 */
export const HEALTH_ADVICE: readonly { page: string; checked: string; note?: string }[] = [
  { page: 'https://www.nhs.uk/conditions/anaphylaxis/', checked: '2026-12-23', note: 'NHS review was due 21 June 2026 and had not been done.' },
  { page: 'https://www.nhs.uk/conditions/poisoning/', checked: '2026-12-23' },
  { page: 'https://www.nhs.uk/medicines/paracetamol-for-adults/', checked: '2026-12-23' },
  { page: 'https://www.nhs.uk/medicines/paracetamol-for-children/', checked: '2026-12-23' },
  { page: 'https://www.nhs.uk/conditions/chest-pain/', checked: '2026-12-23', note: 'NHS review was due 8 August 2026 and had not been done.' },
  { page: 'https://www.nhs.uk/conditions/heart-attack/', checked: '2026-12-23' },
  { page: 'https://www.nhs.uk/conditions/head-injury-and-concussion/', checked: '2026-12-23' },
  { page: 'https://www.gov.uk/guidance/domestic-abuse-how-to-get-help', checked: '2026-12-23', note: 'Numbers in SafeFromHarm.tsx.' },
  { page: 'https://www.nspcc.org.uk/about-us/our-services/childline/', checked: '2026-12-23', note: 'Childline and NSPCC numbers. The site refused the reader, so they came from search results of its own pages: open it by hand next time.' },
  { page: 'https://www.thehotline.org/', checked: '2026-12-23' },
  { page: 'https://www.childhelphotline.org/', checked: '2026-12-23' },
];
const DAYS = 30;

export function assertHealthAdviceFresh(nowMs = Date.now(), advice = HEALTH_ADVICE): void {
  const old = advice.filter(({ checked }) => {
    const age = (nowMs - Date.parse(checked)) / 86_400_000;
    return !(age >= 0 && age <= DAYS);
  });
  if (!old.length) return;
  throw new Error(`export-public REFUSED: the medical advice needs checking again. Read each page, compare it with src/ui/chat/HealthHelp.tsx, then change its date in scripts/health-advice.ts:\n${old.map((a) => `${a.page} (last checked ${a.checked})`).join('\n')}`);
}
