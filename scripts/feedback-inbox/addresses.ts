type Page = { 'Project Name': string; 'Project Domains': string };
const domains = (p: Page) => p['Project Domains'].split(',').map((d) => d.trim()).filter(Boolean);

/** The real addresses of one of the account's own pages, from `wrangler pages project list --json`. Null if there is no such page. */
export function addressesOf(name: string, listed: string): string[] | null {
  const mine = (JSON.parse(listed) as Page[]).find((p) => p['Project Name'] === name);
  return mine ? domains(mine) : null;
}

/** True when this account already serves that address, so it is the maker's own and not, say, one from work. */
export const serves = (address: string, listed: string): boolean => (JSON.parse(listed) as Page[]).some((p) => domains(p).includes(address));

/** Who is signed in, to show before anything is approved, from `wrangler whoami --json`. Null unless it is one account exactly. */
export function onlyAccount(said: string): string | null {
  const { loggedIn, email, accounts = [] } = JSON.parse(said) as { loggedIn?: boolean; email?: string; accounts?: { name: string }[] };
  return loggedIn && accounts.length === 1 ? [email, accounts[0]!.name].filter(Boolean).join(', ') : null;
}
