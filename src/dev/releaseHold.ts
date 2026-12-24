import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** What must be joined before this version reaches anyone, and the line of code that shows it is in. */
const NEEDED = [
  { file: 'src/adapters/opSync.ts', has: "'../domain/olderSync'", why: 'devices still on v2.0.4 cannot read its newer kinds of change, so they would miss later ones. Join claude/older-sync' },
  { file: 'src/adapters/opSync.ts', has: 'holdsAllSince', why: 'a change made offline and synced late can undo a tick or a newer Check-in score. Join claude/sync-safety' },
  { file: 'src/domain/egress.ts', has: 'mentionsSensitive', why: 'a sensitive Quest in the bin can be sent to an outside server someone set up. Join claude/hidden-names' },
  { file: 'src/domain/egress.ts', has: 'withoutNames', why: 'the name of something sensitive still reaches an outside AI when it is written in an ally or a piece of gear. Join claude/hidden-allies-gear' },
];

/** Why this version must not be released or served as the daily app yet, or null. It sees that each part is there, not that it works. */
export function releaseHold(root = process.cwd()): string | null {
  const missing = NEEDED.filter(({ file, has }) => !existsSync(join(root, file)) || !readFileSync(join(root, file), 'utf8').includes(has));
  return missing.length ? `Not ready to release or to serve as the daily app:\n${missing.map(({ why }) => `- ${why}.`).join('\n')}` : null;
}
